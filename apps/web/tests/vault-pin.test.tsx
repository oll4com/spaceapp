import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { generateVaultTransportKey, openWithVaultPrivateKey, vaultBase64url, vaultPinRequestTargets, VAULT_PIN_GRANT_HEADER } from "@space/contracts";
import { api, setPinPrompt } from "../src/live-api.js";
import { pinDialog } from "../src/runtime/SpaceRuntime.js";
import { grantWithPin } from "../src/features/vault/pin-dialog.js";
import { ProtectionPin } from "../src/features/vault/ProtectionPin.js";

vi.mock("../src/api.js", async () => ({ api: (await import("../src/live-api.js")).api }));

// The protection PIN in the browser: a held request opens the dialog and goes again with the grant; the PIN leaves only sealed.
const PIN = "482915", vaultId = "vault:AAAAAAAAAAAAAAAAAAAAAA", scope = { ownerUserId: "user:alice", vaultId, keyVersion: 1 };
const state = { ownerUserId: "user:alice", enrolled: true, brokerAvailable: true, agentAccess: false, delegatedItems: 0, vault: { vaultId, epoch: 1, delegationGeneration: 0, hasRecovery: true } };
const broker = await generateVaultTransportKey();
let status: Record<string, unknown>;
let calls: Array<{ url: string; method: string; headers: Record<string, string>; body: Record<string, unknown> | undefined }>;
const answer = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { "content-type": "application/json" } });
const refusal = (code: string, httpStatus: number, details?: unknown) => answer({ error: { code, message: code, requestId: "r", details } }, httpStatus);
const opened = async (sealed: unknown) => JSON.parse(new TextDecoder().decode(await openWithVaultPrivateKey(broker.privateKey, broker.publicKey, sealed as never, scope)));

beforeEach(() => {
  setPinPrompt(grantWithPin);
  calls = [];
  status = { challenge: "c".repeat(43), mode: "ON", state: "SET", wrongTries: 0, lockedUntil: null, resetAt: null };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const headers = init.headers as Record<string, string> ?? {}, body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ url, method: init.method ?? "GET", headers, body });
    if (url === "/api/auth/csrf") return answer({ csrfToken: "token" });
    if (url === "/api/space-vault/state") return answer(state);
    if (url === "/api/space-vault/broker") return answer({ publicKey: vaultBase64url.encode(broker.publicKey), keyVersion: 1 });
    if (url === "/api/space-vault/pin/challenge") return answer(status);
    if (url === "/api/space-vault/pin/verify" || url === "/api/space-vault/pin/mode") {
      const payload = await opened(body!.sealedPin);
      if (payload.pin === PIN) return answer(url.endsWith("mode") ? { mode: payload.targets[0] } : { grant: { claims: payload } });
      status = { ...status, wrongTries: 1 };
      return refusal("PIN_WRONG", 409);
    }
    if (url === "/api/space-vault/items/delete") return headers[VAULT_PIN_GRANT_HEADER] ? answer({ deleted: 2 }) : refusal("PIN_REQUIRED", 428, { action: "vault.items-delete" });
    if (url.startsWith("/api/nous/decisions/")) return headers[VAULT_PIN_GRANT_HEADER] ? answer({ decision: {} })
      : refusal("PIN_REQUIRED", 428, { action: "host.shell", target: "something harmless", targets: ["vm_lab_j", "zfs list"] });
    return answer({});
  }));
});
afterEach(() => { vi.unstubAllGlobals(); });
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

it("asks for the PIN when a request is held, says a wrong one, and repeats the same request with the grant", async () => {
  const held = { ids: ["a", "b"], epoch: 1, operatorSignature: "s" };
  const result = api.vaultDeleteItems(held);
  await screen.findByText("Delete logins from the Vault");
  expect(pinDialog.open).not.toBeNull();
  expect(screen.getByText("×2")).toBeTruthy();
  type("Protection PIN", "111222");
  fireEvent.click(screen.getByRole("button", { name: "Allow", hidden: true }));
  expect(await screen.findByText("The PIN is not correct.")).toBeTruthy();
  expect(await screen.findByText(/Wrong tries: 1/)).toBeTruthy();
  type("Protection PIN", PIN);
  fireEvent.click(screen.getByRole("button", { name: "Allow", hidden: true }));
  expect(await result).toEqual({ deleted: 2 });
  await waitFor(() => expect(document.querySelector("dialog")).toBeNull());
  expect(pinDialog.open).toBeNull();
  const repeated = calls.filter(({ url }) => url === "/api/space-vault/items/delete")[1]!;
  expect(repeated.body).toEqual(held);
  const { claims } = JSON.parse(new TextDecoder().decode(vaultBase64url.decode(repeated.headers[VAULT_PIN_GRANT_HEADER]!)));
  expect(claims).toMatchObject({ action: "vault.items-delete", targets: await vaultPinRequestTargets("POST", "/api/space-vault/items/delete", held) });
  expect(JSON.stringify(calls.map(({ url, body }) => ({ url, body })))).not.toContain(PIN);
});

it("leaves the refusal when the person cancels", async () => {
  const result = api.vaultDeleteItems({ ids: ["a"], epoch: 1, operatorSignature: "s" }).catch((error: unknown) => error);
  fireEvent.click(await screen.findByRole("button", { name: "Cancel", hidden: true }));
  expect(await result).toMatchObject({ code: "PIN_REQUIRED", status: 428 });
  expect(calls.some(({ url }) => url.endsWith("/pin/verify"))).toBe(false);
});

it("reads nothing until its card opens, and changes the mode with the PIN", async () => {
  status = { ...status, mode: "SHADOW" };
  const { container } = render(<ProtectionPin vaultState={state as never} />);
  expect(calls).toEqual([]);
  const card = container.querySelector("details")!;
  card.open = true;
  fireEvent(card, new Event("toggle"));
  fireEvent.click(await screen.findByRole("button", { name: "On" }));
  await screen.findByText("Change when the PIN is asked");
  type("Protection PIN", PIN);
  fireEvent.click(screen.getByRole("button", { name: "Allow", hidden: true }));
  await waitFor(() => expect(calls.some(({ url }) => url === "/api/space-vault/pin/mode")).toBe(true));
  expect(await opened(calls.find(({ url }) => url === "/api/space-vault/pin/mode")!.body!.sealedPin)).toMatchObject({ action: "pin.mode", targets: ["ON"] });
  // The two new PINs must match, and the current one is asked for.
  type("Current PIN", PIN); type("New PIN", "730264"); type("New PIN again", "730265");
  fireEvent.submit(screen.getByRole("form", { name: "Change the PIN" }));
  expect(await screen.findByText("The two PINs differ.")).toBeTruthy();
  expect(calls.some(({ url }) => url === "/api/space-vault/pin/set")).toBe(false);
});

it("locked, only resets: no mode, no change", async () => {
  const { container } = render(<ProtectionPin vaultState={state as never} locked />);
  const card = container.querySelector("details")!;
  card.open = true;
  fireEvent(card, new Event("toggle"));
  expect(await screen.findByRole("button", { name: "I forgot it: reset the PIN" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Record only" })).toBeNull();
  expect(screen.queryByLabelText("New PIN")).toBeNull();
});

it("shows a root command's named targets and seals exactly those, whatever else the server says", async () => {
  const result = api.answerNousDecision("nous_decision:abcdef123456", { answer: "APPROVE" });
  await screen.findByText("Run this command as root on the server");
  expect(document.querySelector(".vault-pin-target")?.textContent).toBe("vm_lab_j\nzfs list");
  type("Protection PIN", PIN);
  fireEvent.click(screen.getByRole("button", { name: "Allow", hidden: true }));
  await result;
  const { claims } = JSON.parse(new TextDecoder().decode(vaultBase64url.decode(calls.at(-1)!.headers[VAULT_PIN_GRANT_HEADER]!)));
  expect(claims).toMatchObject({ action: "host.shell", targets: ["vm_lab_j", "zfs list"] });
});
