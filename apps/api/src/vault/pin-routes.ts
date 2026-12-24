import type { FastifyInstance, FastifyRequest } from "fastify";
import { vaultTransportEnvelopeSchema, type NotificationRaiseInput } from "@space/contracts";
import type { SpaceStore } from "@space/runtime";
import { z } from "zod";
import { sendApiError } from "../http-errors.js";
import type { PairingMailResult } from "../mobile/pairing-mail.js";
import { recordAudit } from "../request-audit.js";
import { parseBody } from "../route-parsing.js";
import { GitControlError } from "../source-control/errors.js";
import { STEP_UP_ROUTES } from "../step-up.js";
import { VaultBrokerRefusedError, VaultBrokerUnavailableError } from "./broker-client.js";
import type { VaultModule } from "./wiring.js";

// The protection PIN's routes (docs/agents/protection-pin.md): only a signed-in person reaches them, never an agent, broker or proof
// session. The API relays sealed PINs and signatures; the broker decides. A reset and repeated wrong PINs reach the owner at once.

const signature = z.string().length(86);
const setSchema = z.object({ sealedPin: vaultTransportEnvelopeSchema, operatorSignature: signature.optional() }).strict();
const sealedSchema = z.object({ sealedPin: vaultTransportEnvelopeSchema }).strict();
const resetSchema = z.object({ challenge: z.string().max(64), cancel: z.boolean(), operatorSignature: signature.optional() }).strict();
const WRONG_TRIES_NOTICE = 3;

export function registerVaultPinRoutes(app: FastifyInstance, deps: {
  store: Pick<SpaceStore, "upsertUser" | "recordAuditEvent">;
  routeOptions: Record<string, unknown>;
  assertPerson(request: FastifyRequest): void;
  stepUp: { fresh(request: FastifyRequest): boolean };
  vault: () => Pick<VaultModule, "repository" | "broker">;
  notifications?: { raise(input: NotificationRaiseInput): Promise<unknown> };
  mail(input: { owner: string; to: string; subject: string; text: string }): Promise<PairingMailResult>;
}): void {
  const context = async (request: FastifyRequest) => {
    if (!request.user) throw new GitControlError("UNAUTHENTICATED", "Sign in to use the protection PIN.", 401);
    // The phone's gate marks a person only on the routes it lists: a challenge and verify, never set, mode or reset.
    if (!request.mobileDevice?.person) deps.assertPerson(request);
    const { repository, broker } = deps.vault();
    if (!repository) throw new GitControlError("VAULT_STORAGE_UNAVAILABLE", "The Vault needs the Space database.", 503);
    const user = await deps.store.upsertUser(request.user);
    const vault = await repository.getVault(user.id);
    if (!vault) throw new GitControlError("VAULT_NOT_ENROLLED", "Set up the Vault first.", 404);
    const scope = { ownerUserId: user.id, vaultId: vault.vaultId };
    const operator = (operatorSignature?: string) =>
      (operatorSignature ? { operator: { operatorSignature, unlockPublicKey: vault.unlockPublicKey, serverShareEnvelope: vault.serverShareEnvelope } } : {});
    const pin: NonNullable<typeof broker.pin> = async (op, input) => {
      if (!broker.pin) throw new VaultBrokerUnavailableError();
      try { return await broker.pin(op, input); } catch (error) {
        // The reason is a fixed code (PIN_WRONG, PIN_LOCKED, ...) the dialog explains; it carries no value.
        if (error instanceof VaultBrokerRefusedError) throw new GitControlError(error.reason, "The protection PIN was refused.", 409);
        throw error;
      }
    };
    const notice = async (kind: string, title: string, body: string, at: string) => {
      const targetId = vault.vaultId;
      await deps.notifications?.raise({ ownerUserId: user.id, roomId: null, paneId: null, source: "SYSTEM", kind, severity: "URGENT", title, body,
        link: { surface: "vault" }, dedupeKey: `vault:${kind}:${at}`, payload: {}, telegram: null }).catch((error: unknown) => app.log.error({ err: error }, "Protection PIN notice failed."));
      // The mail may take seconds: the answer never waits for it.
      void deps.mail({ owner: user.id, to: user.email, subject: title, text: body })
        .then((metadata) => recordAudit(deps.store, request, { action: "vault.pin.mailed", targetType: "vault", targetId, metadata: { kind, ...metadata } })).catch(() => undefined);
    };
    return { scope, operator, pin, notice };
  };
  type Context = Awaited<ReturnType<typeof context>>;
  const reportWrongTries = async ({ scope, pin, notice }: Context, error: unknown) => {
    if (!(error instanceof GitControlError) || error.code !== "PIN_WRONG") return;
    const { wrongTries, lockedUntil } = await pin("challenge", scope);
    if (wrongTries >= WRONG_TRIES_NOTICE) {
      await notice("VAULT_PIN_WRONG", `Protection PIN: ${wrongTries} wrong tries`,
        `Someone signed in as you typed a wrong protection PIN ${wrongTries} times.${lockedUntil ? ` The PIN waits until ${lockedUntil}.` : ""} If it was not you, sign out your other devices in Settings > Account > Devices.`,
        new Date().toISOString().slice(0, 10));
    }
  };

  app.post("/api/space-vault/pin/challenge", deps.routeOptions, async (request) => {
    const { scope, pin } = await context(request);
    // The phone seals to this owner and Vault too, and reads no other Vault route.
    return { ...await pin("challenge", scope), ...scope };
  });

  app.post("/api/space-vault/pin/set", deps.routeOptions, async (request) => {
    const { operatorSignature, ...body } = parseBody(setSchema, request.body);
    const current = await context(request);
    try { await current.pin("set", { ...current.scope, ...body, ...current.operator(operatorSignature) }); } catch (error) { await reportWrongTries(current, error); throw error; }
    await recordAudit(deps.store, request, { action: "vault.pin.set", targetType: "vault", targetId: current.scope.vaultId });
    return { set: true };
  });

  app.post("/api/space-vault/pin/mode", deps.routeOptions, async (request) => {
    const body = parseBody(sealedSchema, request.body);
    const current = await context(request);
    const answer = await current.pin("mode", { ...current.scope, ...body }).catch(async (error) => { await reportWrongTries(current, error); throw error; });
    await recordAudit(deps.store, request, { action: "vault.pin.mode", targetType: "vault", targetId: current.scope.vaultId, metadata: answer });
    return answer;
  });

  // The grant goes back to the browser, which repeats the held request with it (protected-actions.ts spends it).
  app.post("/api/space-vault/pin/verify", deps.routeOptions, async (request) => {
    const body = parseBody(sealedSchema, request.body);
    const current = await context(request);
    return current.pin("verify", { ...current.scope, ...body }).catch(async (error) => { await reportWrongTries(current, error); throw error; });
  });

  app.post("/api/space-vault/pin/reset", deps.routeOptions, async (request, reply) => {
    const { operatorSignature, ...body } = parseBody(resetSchema, request.body);
    const { scope, operator, pin, notice } = await context(request);
    if (!body.cancel && !deps.stepUp.fresh(request)) {
      return sendApiError(reply, 401, "STEP_UP_REQUIRED", "Confirm it is you with Google or a link by mail, then reset the PIN within 5 minutes.", STEP_UP_ROUTES);
    }
    const { resetAt, started } = await pin("reset", { ...scope, ...body, ...operator(operatorSignature) });
    await recordAudit(deps.store, request, { action: body.cancel ? "vault.pin.reset_cancelled" : "vault.pin.reset", targetType: "vault", targetId: scope.vaultId, metadata: { resetAt, started } });
    if (started && resetAt) {
      await notice("VAULT_PIN_RESET", "Protection PIN reset requested",
        `The protection PIN can be replaced without the old one from ${resetAt}. If you did not ask for it, open the Vault and cancel the reset, or type your current PIN there.`, resetAt);
    }
    return { resetAt };
  });
}
