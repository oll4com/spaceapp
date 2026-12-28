// Operator 2/12 (nous_msg:48a2da9a, nous_msg:4d3d0284): Mail Copilot's SK885776 stock and price question reached Needs you through Nous's card.
import { describe, expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { addsOnlyFiles, handsKind, heldNeedsHands, notHandsRefusal } from "../src/nous/hands-only.js";
import { askRefusal } from "../src/nous/tool-guards.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";
import { NOUS_CLOUD_BROWSER } from "../src/nous/nous-cloud-operator.js";
import { notifyOperatorArgsSchema } from "../src/nous/pane-notices.js";

const owner = "user:operator";
const ctx = { owner, turnId: "nous_turn:hands", callId: "toolu_hands", traceId: "trace:hands" };
const room = { id: "room:lumora0001", name: "Lumora", kind: "WORKSPACE", ownerUserId: owner } as Room;
const pane = { id: "pane:mail0001", roomId: room.id, title: "Mail", paneName: "Mail", mode: "MAIL_COPILOT", isClosed: false } as unknown as Pane;
const SK885776 = { text: "Η Argyro Nathena ζητά ακόμη έναν θερμοστάτη Fan Coil SK885776 (είχε πάρει 4 το 2023): υπάρχει απόθεμα, σε ποια τιμή και με ποιον χρόνο παράδοσης να της απαντήσουμε;",
  question: "Τι απαντάμε στην πελάτισσα για τον SK885776;", ref: "notification:2e8ffac7e7f646e4a09938b7" };
// Φ1.6: an item without the operator's typed hands never reaches a card (the schema refuses it), whatever its words.
const raisable = (items: Array<Record<string, unknown>>) => notifyOperatorArgsSchema.safeParse({ pane: "Mail", title: "Card", items, checked: ["Mail: read"] }).success;

describe("Nous's cards carry only what needs the operator's hands (2/12)", () => {
  it("counts a card freeze or replace in the bank app as hands (18/12)", () => {
    for (const text of ["Πάγωσε ή αντικατέστησε στο Revolut app την κάρτα που διέρρευσε", "Freeze the leaked card", "Μπλόκαρε την κάρτα στο e-banking",
      "Approve the new card in Wise", "Cancel the card in N26"]) expect(handsKind(text), text).not.toBeNull();
    expect(notHandsRefusal([{ text: "Πάγωσε ή αντικατέστησε στο Revolut app την κάρτα που διέρρευσε" }])).toBeNull();
  });
  it("refuses a stock, price or reply question and names what to do instead", () => {
    expect(handsKind(`${SK885776.text}\n${SK885776.question}`)).toBeNull();
    expect(raisable([SK885776])).toBe(false);
    for (const text of ["Which payment terms should we offer the customer?", "Ποια τιμή δίνουμε στον πελάτη για το SK885776;", "Approve the Upwork proposal", "Choose the plan for the shop"]) {
      expect(handsKind(text), text).toBeNull();
    }
  });

  it("lets sign-in, code, CAPTCHA, pairing, Vault, payment, KYC, interview and test items through", () => {
    for (const text of ["Sign in to NBG Business", "Type the 6-digit code from your authenticator", "Solve the CAPTCHA on claude.ai", "Scan the QR on the pairing page",
      "Save the new login in the Vault", "Pay the Hetzner invoice with the saved card", "Complete your KYC with a passport photo and a selfie",
      "Your Crosschq interview is on Friday", "Take the online coding test by Monday", "Σύνδεση στο Gmail με τον κωδικό πρόσβασης", "Turn on both spaceapp-hz switches"]) {
      expect(handsKind(text), text).not.toBeNull();
    }
    expect(notHandsRefusal([{ text: "Type it in", code: true }])).toBeNull();
  });

  it("operator 5/12 (nous_msg:d8ba6f30): creating a token, saving it in the Vault or typing a text and clicking is no hands item; the Vault itself still is", () => {
    // Iris's card 3eb6af4d, released to the operator by Nous at 06:38 UTC because "Vault" read as a Vault change.
    const iris = { text: "Από υπολογιστή: φτιάξε στο dev (Settings > Account > API tokens) token «mcp dev check» με το «Allow sending prompts» ΚΛΕΙΣΤΟ και αποθήκευσέ το στο Vault ως «SpaceApp dev MCP read token».",
      question: "Έφτιαξες το token και το έβαλες στο Vault;", target: "url:http://127.0.0.1:4940", ref: "notification:3eb6af4dd3ff4b388d11185f" };
    expect(raisable([iris])).toBe(false);
    for (const text of ["Create a read-only API token on dev at http://127.0.0.1:4940 (Settings > Account > API tokens, 'Allow sending prompts' OFF) and save it in the Vault as key 'SpaceApp dev MCP read token'",
      "Vault space_vault_key_list: no such key yet", "Type the PR description into the form and press Create pull request"]) expect(handsKind(text), text).toBeNull();
    for (const text of ["Unlock the Vault on this device", "Approve the agent's access to the Vault", "Ξεκλείδωσε το θησαυροφυλάκιο", "Turn on Sync the Vault for vm_lab_i", "Enter the Vault master password"]) {
      expect(handsKind(text), text).toBe(text.includes("password") ? "a sign-in or password" : "a Vault change");
    }
  });

  it("operator nous_msg:9e8947ef: the same open card raised again with only more files passes; a changed ask or no new file does not", () => {
    const item = { text: "Το νέο βιογραφικό v9 είναι έτοιμο.", question: "Εγκρίνεις το βιογραφικό v9 όπως είναι;" };
    const card = { payload: { items: [item], files: [{ artifactId: "artifact:old000001", name: "a.pdf", folder: null, mime: "application/pdf" }] } };
    expect(raisable([item])).toBe(false);
    expect(addsOnlyFiles(card, [{ ...item, files: ["artifact:6jFUdN6Whaxw"] }])).toBe(true);
    expect(addsOnlyFiles(card, [{ ...item, files: ["artifact:old000001"] }])).toBe(false);
    expect(addsOnlyFiles(card, [{ ...item, question: "Στέλνουμε την αίτηση;", files: ["artifact:6jFUdN6Whaxw"] }])).toBe(false);
    expect(addsOnlyFiles(undefined, [{ ...item, files: ["artifact:6jFUdN6Whaxw"] }])).toBe(false);
  });

  it("raises a card as written on the operator's own order", () => {
    expect(notHandsRefusal([{ ...SK885776, hands: "OPERATOR_ORDER" }], ["operator order nous_msg:4d3d0284"])).toBeNull();
    expect(notHandsRefusal([{ ...SK885776, hands: "OPERATOR_ORDER" }], ["Mail: Argyro's order"])).toContain("OPERATOR_ORDER");
  });

  it("raises a box's show-me Teleport card only with the person's order, as the box prompt tells Nous (live box 4/12, nous_msg:079c3d91)", async () => {
    const show = { text: "Το φθηνότερο προϊόν του example.invalid είναι ανοιχτό: πάτα Go για να το δεις ζωντανά", target: "https://example.invalid/diamond-film" };
    expect(raisable([show])).toBe(false);
    expect(NOUS_CLOUD_BROWSER).toContain("\"operator order nous_msg:<id of their message>\"");
    const browser = { id: "pane:brws0001", roomId: room.id, title: "Browser", paneName: "Browser", mode: "BROWSER", isClosed: false } as unknown as Pane;
    const notify = vi.fn(async () => ({ ok: true, display: "Sent the card", result: "ok" }));
    const tools = createNousTools({ rooms: async () => [room], listPanes: async () => [browser], paneNotices: { notify } } as unknown as NousToolDeps);
    const card = { room: "Lumora", pane: "Browser", reason: show.text, target: show.target, hands: "OPERATOR_ORDER" };
    expect(await tools.execute("space_focus_pane", { ...card, checked: ["Andy: the product page is open"] }, ctx)).toMatchObject({ ok: false, refused: true });
    expect((await tools.execute("space_focus_pane", { ...card, checked: ["operator order nous_msg:079c3d91"] }, ctx)).ok).toBe(true);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("frees a held question to Needs you only when it needs the operator's hands", () => {
    expect(heldNeedsHands({ title: "Υπάρχει σε απόθεμα ο SK885776, σε ποια τιμή και με ποιον χρόνο παράδοσης να απαντήσω στην πελάτισσα;", body: null, payload: {} })).toBe(false);
    expect(heldNeedsHands({ title: "Mail Copilot needs you", body: "NBG Business: sign in to confirm the transfer.", payload: {} })).toBe(true);
    expect(heldNeedsHands({ title: "Bob needs you", body: "Type it", payload: { ask: { question: "Type it", code: true } } })).toBe(true);
  });

  it("5/12 reports 72208 and 72243 (operator nous_msg:d8ba6f30): typing a PR and making a token stay Nous's; real sign-ins and Vault asks stay the operator's", () => {
    const pr = { title: "Kate needs you", payload: { ask: { question: "Start now?" } }, body: "Type the unocss PR title and description in your own words, then click 'Create pull request', in pane pane:DW6JmmCcN5lS at https://github.com/unocss/unocss/compare/main...oll4com:unocss:fix/runtime-global-exports"
      + "\n\nChecked first:\n• since the answer: old pane:AQjGInh5cMmf closed; new pane:DW6JmmCcN5lS is signed in as oll4com with the PR form open" };
    const token = { title: "Iris needs you", payload: { ask: { question: "Start now?" } }, body: "Create a read-only API token on dev at http://127.0.0.1:4940 (Settings > Account > API tokens, 'Allow sending prompts' OFF) and save it in the Vault as key 'SpaceApp dev MCP read token'"
      + "\n\nChecked first:\n• Vault space_vault_key_list: no such key yet" };
    expect(heldNeedsHands(pr)).toBe(false);
    expect(heldNeedsHands(token)).toBe(false);
    expect(raisable([{ text: "Φτιάξε στο dev token «mcp dev check» και αποθήκευσέ το στο Vault.", question: "Έφτιαξες το token και το έβαλες στο Vault;" }])).toBe(false);
    expect(handsKind("The pane is signed in as oll4com with the PR form open; type the PR title and description")).toBeNull();
    // The same words as an ask, not a state, still need the operator.
    for (const text of ["Sign in as info@example.invalid on Skroutz Merchants", "Log in to the bank portal", "Add your GitHub password to the Vault", "The pane is signed in as oll4com; now pay the invoice with the company card"])
      expect(handsKind(text), text).not.toBeNull();
  });

  it("refuses the SK885776 card on space_notify_operator and space_focus_pane; a sign-in card goes", async () => {
    const notify = vi.fn(async () => ({ ok: true, display: "Sent the card", result: "ok" }));
    const tools = createNousTools({ rooms: async () => [room], listPanes: async () => [pane], paneNotices: { notify } } as unknown as NousToolDeps);
    expect(await tools.execute("space_notify_operator", { room: "Lumora", pane: "Mail", title: "Mail Copilot question", items: [SK885776], checked: ["Mail: Argyro's order"] }, ctx))
      .toMatchObject({ ok: false, result: expect.stringContaining("hands") });
    expect(await tools.execute("space_focus_pane", { room: "Lumora", pane: "Mail", reason: SK885776.text, question: SK885776.question, checked: ["Mail: Argyro's order"] }, ctx))
      .toMatchObject({ ok: false, result: expect.stringContaining("hands") });
    expect(notify).not.toHaveBeenCalled();
    expect((await tools.execute("space_focus_pane", { hands: "CAPTCHA", room: "Lumora", pane: "Mail", reason: "Solve the CAPTCHA on the shop's supplier page", checked: ["Mail: the supplier page asks"] }, ctx)).ok)
      .toBe(true);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("operator 3/12 (nous_msg:9fd4c3ed): an agent's needs-you that only informs is news, not an ask", () => {
    // Φ6 (24): the asker declares it (asks NEWS); the words decide nothing.
    expect(askRefusal({ asks: ["NEWS"] })).toContain("no question and no act");
    for (const asks of ["ACT", "QUESTION", "SEND_DRAFT", "APP_VERSION"] as const) expect(askRefusal({ asks: [asks] }), asks).toBeNull();
  });
});
