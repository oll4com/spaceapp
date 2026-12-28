import { describe, expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { InMemoryPaneReportsRepository } from "@space/db";
import { accountHold, botCheckHold, cardEntryStepsHold, documentAskMissing, failedRepeatHold, vpnRouteHold, physicalAskHold, vaultReadBackHold, workingSigninHold, type AccountEvidence } from "../src/nous/tools.js";
import { markSignin } from "../src/signin-readback.js";
import { createNousMailContext } from "../src/nous/mail-context.js";
import { createPaneReports } from "../src/pane-reports.js";

// Plan clipboard:1NF6u6gcCwtj step 23 (goal ee5a573e): lablab 6/11, the operator ticked a bot check five times while lablab rejected the
// address and no account existed. A sign-in, bot-check or handoff card waits until mail, a sign-in record or a Vault login shows the account.
const owner = "user:operator";
const lablab = { text: "NEEDS_HANDS\nlablab needs you\nTick the Cloudflare check on the sign-in page", target: "url:https://lablab.build/login" };
const none: AccountEvidence = { mail: async () => false, signins: { list: async () => [] }, vaultLogins: async () => 0 };

describe("accountHold", () => {
  it("refuses the lablab card when nothing shows an account, and tells the agent to check or create it first", async () => {
    const refused = await accountHold(none, owner, lablab);
    expect(refused).toMatch(/^Not raised: nothing shows an account at lablab\.build: no mail with that domain/);
    expect(refused).toMatch(/Check that the account exists, or create it first/);
    expect(refused).toMatch(/Nothing raised\.$/);
    // The site from the card's text when its target is no page.
    expect(await accountHold(none, owner, { text: "Sign in to lablab.build: solve the CAPTCHA", target: "tab:page:1" })).toMatch(/at lablab\.build:/);
  });

  it("passes when mail, a sign-in that worked, a Vault login or `checked` shows the account, or it cannot be told", async () => {
    const record = (successCount: number) => ({ list: async () => [{ site: "lablab.build", successCount }] as never });
    expect(await accountHold({ ...none, mail: async () => true }, owner, lablab)).toBeNull();
    // Live box 4/12 (nous_msg:079c3d91): a show-me Teleport card on the operator's order.
    const show = { text: "Η σελίδα του lablab.build είναι ανοιχτή (δεν χρειάστηκε σύνδεση): πάτα Go για να τη δεις ζωντανά" };
    expect(await accountHold(none, owner, show)).toMatch(/^Not raised/);
    expect(await accountHold(none, owner, { ...show, checked: ["operator order nous_msg:079c3d91"] })).toBeNull();
    expect(await accountHold({ ...none, signins: record(1) }, owner, lablab)).toBeNull();
    expect(await accountHold({ ...none, signins: record(0) }, owner, lablab)).toMatch(/^Not raised/);
    expect(await accountHold({ ...none, vaultLogins: async () => 1 }, owner, lablab)).toBeNull();
    expect(await accountHold({ ...none, mail: async () => null }, owner, lablab)).toBeNull();
    expect(await accountHold({ ...none, mail: async () => { throw new Error("down"); } }, owner, lablab)).toBeNull();
    expect(await accountHold({ ...none, vaultLogins: undefined }, owner, lablab)).toBeNull();
    expect(await accountHold(none, owner, { ...lablab, checked: ["account exists: created 6/11 with the task's address"] })).toBeNull();
  });

  it("passes a bot check on an applicant tracking system's guest apply page, which needs no account, and a `checked` guest form (7/11 Lever)", async () => {
    const lever = { text: "NEEDS_HANDS\nEva needs you\nTick the hCaptcha on the Harborly application: every field is filled", target: "url:https://jobs.lever.co/harborly/4f1c2a9e-1111-2222-3333-444455556666/apply" };
    expect(await accountHold(none, owner, lever)).toBeNull();
    // The page as a link in the card's text when the target is a tab.
    expect(await accountHold(none, owner, { ...lever, target: "tab:page:3", text: `${lever.text}\nPage: ${lever.target.slice(4)}` })).toBeNull();
    for (const url of ["https://boards.greenhouse.io/acme/jobs/123", "https://job-boards.greenhouse.io/acme/jobs/123", "https://jobs.ashbyhq.com/acme/9f/application",
      "https://apply.workable.com/acme/j/ABC123/apply/", "https://acme.bamboohr.com/careers/42", "https://careers-acme.icims.com/jobs/77/engineer/job",
      "https://acme.wd5.myworkdayjobs.com/en-US/External/job/Remote/Engineer_R1/apply"]) {
      expect(await accountHold(none, owner, { ...lever, target: `url:${url}` })).toBeNull();
    }
    // Not an apply page, or no bot check: the account check stays.
    expect(await accountHold(none, owner, { ...lever, target: "url:https://jobs.lever.co/harborly" })).toMatch(/^Not raised: nothing shows an account at lever\.co/);
    expect(await accountHold(none, owner, { ...lever, text: "Sign in to Lever to see your applications" })).toMatch(/^Not raised/);
    expect(await accountHold(none, owner, { ...lever, target: "url:https://jobs.lever.co.evil-ats.com/x/apply" })).toMatch(/^Not raised/);
    // The escape: `checked` names the guest form.
    expect(await accountHold(none, owner, { ...lablab, checked: ["guest form: https://lablab.build/apply"] })).toBeNull();
  });

  it("leaves code cards (mailCodeHold reads those), cards about no sign-in and cards naming no site alone", async () => {
    expect(await accountHold(none, owner, { ...lablab, text: "Sign in to lablab.build: the 6-digit code went to your phone" })).toBeNull();
    expect(await accountHold(none, owner, { ...lablab, text: "Review the design in the open page" })).toBeNull();
    expect(await accountHold(none, owner, { text: "Sign in to the bank app on your phone", target: null })).toBeNull();
  });
});

// 7/11 REVIEW item 1: the operator answered «fill everything, give focus only for the CAPTCHA» on UpCloud, YZi, lablab, Oracle and Vonage cards.
describe("botCheckHold", () => {
  it("refuses a bot-check card until its text or `checked` says every field is filled", () => {
    const oracle = "Oracle Free Tier: πάτα «I am human» στο hCaptcha (και λύσε την εικόνα αν βγει). Τίποτε άλλο· η Kate συνεχίζει μόνη της.";
    expect(botCheckHold({ text: oracle })).toMatch(/^Not raised: a bot check comes last\. Fill every field of the page yourself first/);
    expect(botCheckHold({ text: "Fill in the form and solve the CAPTCHA" })).toMatch(/^Not raised/);
    expect(botCheckHold({ text: "Συμπληρώστε τη φόρμα και λύστε το CAPTCHA" })).toMatch(/^Not raised/);
    expect(botCheckHold({ text: oracle, evidence: ["FORM_FILLED"] })).toBeNull();
    expect(botCheckHold({ text: "Tick Turnstile", evidence: ["FORM_FILLED"] })).toBeNull();
    expect(botCheckHold({ text: "Λύσε το παζλ", evidence: ["FORM_FILLED"] })).toBeNull();
    expect(botCheckHold({ text: "Approve the reply to Acme" })).toBeNull();
  });

  it("raises a show-me Teleport card on the operator's order even when it says no CAPTCHA came up (live box 4/12, nous_msg:079c3d91)", () => {
    const show = "Η σελίδα του φθηνότερου προϊόντος example.invalid είναι ανοιχτή (δεν χρειάστηκε captcha ή σύνδεση): πάτα Go για να τη δεις ζωντανά";
    expect(botCheckHold({ text: show, checked: ["Bob: the product page is open"] })).toMatch(/^Not raised/);
    expect(botCheckHold({ text: show, checked: ["operator order nous_msg:079c3d91"] })).toBeNull();
  });
});

// 12/11 REVIEW: the operator has only a PC and a phone («Αντίγραφο ARK του Vault σε USB» answered against the recommendation).
describe("cardEntryStepsHold", () => {
  it("refuses a card entry asked as steps, in the ask or the agent's report file; passes the bare ask and other cards (13/11 Cartesia card)", () => {
    const jack = "Cartesia Scale: enter the card ($0.00 today) on Stripe Checkout";
    expect(cardEntryStepsHold({ text: `${jack}. Steps: 1. Open that pane and tab. 2. Enter the card number. 4. Press "Pay and subscribe".` })).toMatch(/^Not raised: a card entry is never a list of steps/);
    expect(cardEntryStepsHold({ text: jack, report: "If the tab has expired, open the subscription page in a new tab, then press Pay" })).toMatch(/^Not raised/);
    expect(cardEntryStepsHold({ text: `${jack}: enter it yourself after your interviews` })).toMatch(/^Not raised/);
    expect(cardEntryStepsHold({ text: "Cartesia Scale: card entry at the card field, when do you want the focus?" })).toBeNull();
    expect(cardEntryStepsHold({ text: "Approve the 3-D Secure prompt", report: "1. Open the bank app 2. Tap Approve" })).toBeNull();
    expect(cardEntryStepsHold({ text: "Upwork Google 2FA: 1. Open the prompt on your phone 2. Tap Yes" })).toBeNull();
  });
});

describe("physicalAskHold", () => {
  it("refuses a card asking for USB, physical media or a server's screen unless the operator ordered it", () => {
    expect(physicalAskHold({ text: "Αντίγραφο ARK του Vault σε USB" })).toMatch(/^Not raised: the operator has only a PC and a phone/);
    expect(physicalAskHold({ text: "Plug a USB stick into public-host's host" })).toMatch(/^Not raised/);
    expect(physicalAskHold({ text: "Log in on the server's local console and run fsck" })).toMatch(/^Not raised/);
    expect(physicalAskHold({ text: "Αντίγραφο ARK σε USB", checked: ["operator order nous_msg:05e5af9f81ec45caa1f50f1b"] })).toBeNull();
    expect(physicalAskHold({ text: "CVE-2026-1234 in the Linux USB subsystem: approve the kernel update" })).toBeNull();
    expect(physicalAskHold({ text: "Open the Google Cloud console and approve the quota" })).toBeNull();
  });
});

// 15/11 REVIEW: an AADE/bank document card answered «download it yourself / search mail»; the Aliyun slider answered "Failed" twice from the phone.
// Cards go through focusNeedHold (focus-need.test.ts); Nous's decisions through space_ask_operator with the same rule.
describe("documentAskMissing", () => {
  const aade = "Κατέβασε το εκκαθαριστικό 2025 από το myAADE και στείλ' το";
  it("names the sources checked lacks until it holds a mail search and the portal's try; the operator's order overrides", () => {
    expect(documentAskMissing(aade)).toMatch(/Name a mail search \(MAIL\) and a try at the portal/);
    expect(documentAskMissing(aade, [], ["MAIL"])).toMatch(/Name a try at the portal/);
    expect(documentAskMissing(aade, [], ["MAIL", "PORTAL"])).toBeNull();
    expect(documentAskMissing(aade, ["operator order nous_msg:abcdef12"])).toBeNull();
    expect(documentAskMissing("Sign the lease contract in DocuSign")).toBeNull();
    // DEV3D-035: a confirmation (επιβεβαίωση) is no document; a βεβαίωση still is.
    expect(documentAskMissing("Χρειάζεται η επιβεβαίωσή σου για το deploy στο dev.")).toBeNull();
    expect(documentAskMissing("Κατέβασε τη βεβαίωση αποδοχών 2025.")).toMatch(/Name a mail search/);
  });
});
describe("phoneSliderHold", () => {
  const card = { text: "CAPTCHA\nQwen sign-in\nDrag the slider on the Aliyun sign-in page" };
  const failed = async () => [{ title: "Aliyun slider on the Qwen sign-in", answer: "Failed", at: "2026-11-14T09:12:00.000Z" }];
  it("holds a slider card the operator answered Failed on, until checked says they are at a computer", async () => {
    expect(await failedRepeatHold(card, failed)).toMatch(/^Not raised: the operator answered "Failed" to "Aliyun slider on the Qwen sign-in" at 2026-11-14 09:12 UTC/);
    expect(await failedRepeatHold({ ...card, evidence: ["AT_COMPUTER"] }, failed)).toBeNull();
    expect(await failedRepeatHold(card, async () => [{ title: "Aliyun slider on the Qwen sign-in", answer: "Go now", at: "2026-11-14T09:12:00.000Z" }])).toBeNull();
    expect(await failedRepeatHold({ text: "CAPTCHA\nDeepInfra\nDrag the slider" }, failed)).toBeNull();
    expect(await failedRepeatHold({ text: "Tick the Cloudflare check" }, failed)).toBeNull();
  });
  it("2026-11-15 REVIEW 5(a): holds after a Failed from a phone, not after one at a desktop", async () => {
    const from = (form: string) => async () => [{ title: "Aliyun slider on the Qwen sign-in", answer: "Failed", at: "2026-11-14T09:12:00.000Z", form }];
    expect(await failedRepeatHold(card, from("PHONE"))).toMatch(/09:12 UTC from a phone.*AT_COMPUTER/);
    expect(await failedRepeatHold({ ...card, evidence: ["AT_COMPUTER"] }, from("PHONE"))).toBeNull();
    // Φ6 (24): one that failed at a desktop fails the same way there; only what changed passes it.
    expect(await failedRepeatHold({ ...card, evidence: ["AT_COMPUTER"] }, from("DESKTOP"))).toMatch(/evidence CHANGED/);
    expect(await failedRepeatHold({ ...card, evidence: ["CHANGED"] }, from("DESKTOP"))).toBeNull();
  });
});

describe("failedRepeatHold", () => {
  it("correction 16/11 a178018e: holds a card on a subject the operator answered Failed, until checked names what changed", async () => {
    const card = { text: "NEEDS_YOU\nAWS EXAMPLECO billing card\nAWS waits at Billing Information (3 of 5): enter the card and approve 3-D Secure" };
    const failed = async () => [{ title: "AWS EXAMPLECO billing: enter the card", answer: "Failed", at: "2026-11-15T10:20:00.000Z" }];
    expect(await failedRepeatHold(card, failed)).toMatch(/^Not raised: the operator answered "Failed" to "AWS EXAMPLECO billing: enter the card" at 2026-11-15 10:20 UTC/);
    expect(await failedRepeatHold({ ...card, evidence: ["CHANGED"] }, failed)).toBeNull();
    expect(await failedRepeatHold(card, async () => [{ title: "AWS EXAMPLECO billing: enter the card", answer: "Απέτυχε", at: "2026-11-15T10:20:00.000Z" }])).toMatch(/^Not raised/);
    expect(await failedRepeatHold(card, async () => [{ title: "AWS EXAMPLECO billing: enter the card", answer: "Done", at: "2026-11-15T10:20:00.000Z" }])).toBeNull();
    expect(await failedRepeatHold({ text: "NEEDS_YOU\nCartesia sign-in\nEnter the one-time code" }, failed)).toBeNull();
  });
});

// nous_msg:fcea1c9e1c704703949edd86 (7/11 Oracle): a sign-in card for a login the Vault holds waits until it was filled and read back.
describe("vaultReadBackHold", () => {
  const oracle = { text: "Oracle sign-in: Invalid username or password, please sign in for Kate", target: "url:https://signon.oracle.com/signin" };
  const evidence = (logins: number | null) => ({ signins: { list: async () => [] }, vaultLogins: async () => logins });
  it("refuses until the stored login was tried and read back, then passes", async () => {
    const who = "user:readback-card";
    expect(await vaultReadBackHold(evidence(1), who, oracle)).toMatch(/^Not raised: The Vault holds the login for oracle\.com .*space_vault_request_fill/);
    markSignin(who, "https://signon.oracle.com/", "tried");
    expect(await vaultReadBackHold(evidence(1), who, oracle)).toMatch(/was filled, but the page after it was never read: call space_browser_page_readout/);
    markSignin(who, "https://signon.oracle.com/", "read", Date.now() + 1);
    expect(await vaultReadBackHold(evidence(1), who, oracle)).toBeNull();
  });
  it("passes with no Vault login or no Vault access, and for what stays the operator's: CAPTCHA, phone push, card", async () => {
    expect(await vaultReadBackHold(evidence(0), owner, oracle)).toBeNull();
    expect(await vaultReadBackHold(evidence(null), owner, oracle)).toBeNull();
    for (const text of ["Oracle sign-in: solve the hCaptcha", "Oracle sign-in: approve the push on your phone", "Oracle login: enter the card details"])
      expect(await vaultReadBackHold(evidence(1), owner, { ...oracle, text }), text).toBeNull();
    expect(await vaultReadBackHold(evidence(1), owner, { ...oracle, text: "Review the Oracle invoice" })).toBeNull();
  });
  // notification:97bab974 (Apify 8/12): a "was this sign-in you?" alert asks no sign-in; an ask to sign in stays held.
  it("passes a new-sign-in security alert, English or Greek, and still holds a sign-in ask", async () => {
    const apify = (text: string) => vaultReadBackHold(evidence(1), "user:alert-card", { text, target: "url:https://console.apify.com/" });
    expect(await apify("Apify: new sign-in from an IP in Indonesia. Was it you?\nOptions: Yes, it was me / Not me: secure the account")).toBeNull();
    expect(await apify("Apify: νέα σύνδεση από Ινδονησία. Ήσουν εσύ;\nΕπιλογές: Ναι / Όχι")).toBeNull();
    expect(await apify("Please sign in to apify.com")).toMatch(/^Not raised: The Vault holds the login for apify\.com/);
    expect(await apify("Sign in to apify.com now?\nOptions: Yes / No")).toMatch(/^Not raised:/);
    expect(await apify("New sign-in from Indonesia. Was it you? Sign in to apify.com and check")).toMatch(/^Not raised:/);
  });
  // 10/12 12:18 UTC (Mail Copilot, Cleo/Cody): a Cloudflare login alert was refused 5 times as "Vault login not tried"; only the operator knows if a login was theirs.
  it("passes the other ways a security alert asks whether a login was the operator's", async () => {
    const shop = (text: string) => vaultReadBackHold(evidence(1), "user:alert-card", { text, target: null });
    for (const text of ["NEEDS_HANDS\nCloudflare security alert\nWas the 19:07 Jakarta login to shop.gr yours?",
      "NEEDS_HANDS\nCloudflare reports a login from a new IP on shop.gr.",
      "NEEDS_HANDS\nCloudflare\nΗ σύνδεση στο Cloudflare (shop.gr) από Τζακάρτα στις 12:07 UTC ήταν δική σου;"])
      expect(await shop(text), text).toBeNull();
    expect(await shop("NEEDS_HANDS\nCloudflare security alert on shop.gr. Please sign in to confirm")).toMatch(/^Not raised: The Vault holds the login for shop\.gr/);
  });
});

describe("mail context site()", () => {
  it("says whether the connected mailboxes hold mail with a site's domain, null when that cannot be told", async () => {
    const page = (threads: number, errors = 0) => ({ threads: Array.from({ length: threads }, () => ({ account: "a@gmail.com", subject: "Welcome", receivedAt: "2026-11-06" })), errors: Array(errors).fill("x"), nextPageToken: null });
    const threads = vi.fn(async (_owner: string, query: { q: string }) => page(query.q.includes("lablab.build") ? 1 : 0, query.q.includes("broken.example") ? 1 : 0) as never);
    const mail = createNousMailContext({ threads, accounts: async () => ["a@gmail.com", "me@shop.example"] });
    expect(await mail.site(owner, "lablab.build")).toBe(true);
    expect(await mail.site(owner, "vultr.com")).toBe(false);
    expect(await mail.site(owner, "broken.example")).toBeNull();
    expect(await mail.site(owner, "gmail.com")).toBeNull();
    expect(await mail.site(owner, "shop.example")).toBeNull();
  });
});

describe("pane reports", () => {
  const room = { id: "room:bruno", ownerUserId: owner } as Room;
  const pane = { id: "pane:andy", roomId: room.id, title: "Andy" } as Pane;
  it("hands an agent's `checked` to the sign-in check, keeps it on the card, and skips the check for a needs-you that clears the ask", async () => {
    const signinCard = vi.fn(async () => null);
    const raise = vi.fn(async (input: unknown) => input as never);
    const reports = createPaneReports({ repository: new InMemoryPaneReportsRepository(), now: () => Date.parse("2026-11-07T00:00:00Z"), lastAnswer: async () => null,
      screen: async () => null, notifications: { raise, resolve: vi.fn(async () => 1) }, signinCard,
      store: { getRoom: async () => room, getPane: async () => pane } as never });
    await reports.report(room, pane, { status: "needs-you", summary: "Sign in to lablab.build", about: "lablab.build: the synthetic hackathon account", why: "Only the operator can do this synthetic step himself", checked: ["account exists: signed up 6/11"], target: "url:https://lablab.build/sign-in" });
    expect(signinCard).toHaveBeenCalledWith(expect.objectContaining({ payload: { checked: ["account exists: signed up 6/11"] } }));
    // The card keeps the list structured too, like Nous's cards.
    expect(raise.mock.calls[0]![0]).toMatchObject({ kind: "NEEDS_YOU", payload: { checked: ["account exists: signed up 6/11"] } });
    await reports.report(room, pane, { status: "needs-you", summary: "Signed in to lablab.build myself", needs: "none" });
    expect(signinCard).toHaveBeenCalledTimes(1);
  });
});

// nous_msg:fe72e061203043b6af2039e9 (Upwork 7/11: Google sign-in fine, a reset asked for an optional address change).
describe("workingSigninHold", () => {
  const upwork = { text: "NEEDS_HANDS\nUpwork needs you\nApprove the password reset link for upwork.com", target: "url:https://www.upwork.com/ab/account-security/reset-password" };
  const records = (method: string, lastSuccessAt: string | null) => ({ list: async () => [{ site: "upwork.com", accountLabel: "main", method, lastSuccessAt }] }) as never;
  it("refuses a reset card while the stored sign-in works, passes with no record or the operator's order", async () => {
    expect(await workingSigninHold(records("GOOGLE", null), owner, upwork)).toMatch(/^Not raised: upwork\.com: Stored sign-in works \(SUCCESS not recorded, method GOOGLE\)\. Sign in with it; a reset needs the operator's explicit order\. Nothing raised\.$/);
    expect(await workingSigninHold(records("VAULT_LOGIN", new Date(Date.now() - 86_400_000).toISOString()), owner, upwork)).toMatch(/method VAULT_LOGIN/);
    expect(await workingSigninHold({ list: async () => [] }, owner, upwork)).toBeNull();
    expect(await workingSigninHold(records("GOOGLE", null), owner, { ...upwork, checked: ["operator order nous_msg:fe72e061203043b6af2039e9"] })).toBeNull();
    // A support message about the password is refused the same way; a sign-in card without a reset is not this guard's.
    expect(await workingSigninHold(records("GOOGLE", null), owner, { text: "Send a support message about my password to upwork.com" })).toMatch(/^Not raised: upwork\.com/);
    expect(await workingSigninHold(records("GOOGLE", null), owner, { text: "Sign in to upwork.com", target: "url:https://www.upwork.com/login" })).toBeNull();
  });
  it("passes a one-time code card that mentions the filled password; a reset at the same site is still refused (13/11 AWS)", async () => {
    const aws = { list: async () => [{ site: "amazon.com", accountLabel: "main", method: "VAULT_LOGIN", lastSuccessAt: new Date().toISOString() }] } as never;
    const target = "url:https://signin.aws.amazon.com/signin";
    const checked = ["Stored sign-in tried: Vault login filled, password filled, AWS asks the root account's authenticator code"];
    expect(await workingSigninHold(aws, owner, { text: "NEEDS_HANDS\nAWS needs you\n• Type the code: password filled from the Vault", target, checked, code: true })).toBeNull();
    // Without the flag the words alone pass too (space_ask_operator carries no `code`).
    expect(await workingSigninHold(aws, owner, { text: "NEEDS_HANDS\nAWS needs you\n• Password filled; type the authenticator code", target, checked })).toBeNull();
    expect(await workingSigninHold(aws, owner, { text: "NEEDS_HANDS\nAWS needs you\n• Reset the password for the AWS root account", target, checked, code: true })).toMatch(/^Not raised: amazon\.com: Stored sign-in works/);
  });
  it("passes a code item when the stored MFA is the operator's authenticator and the Vault holds no seed; a plain sign-in item is still refused (13/11 AWS root)", async () => {
    const aws = { list: async () => [{ site: "amazon.com", accountLabel: "main", method: "VAULT_LOGIN", lastSuccessAt: "2026-11-12T10:00:00.000Z",
      mfa: "Root has an authenticator MFA device on the operator's phone; no TOTP seed on file." }] } as never;
    // The card as pane-notices builds it: `triedStored` and `ruleDiffers` go under "Checked first:", whose words ("reset") RESET_ASK read.
    const notes = "\n\nChecked first:\n• Stored sign-in tried: VAULT_LOGIN filled and accepted, AWS shows the MFA step\n• Differs from what Space holds: a one-time code, not a sign-in or a reset";
    const card = (item: string, code?: boolean) => ({ text: `NEEDS_HANDS\nAWS needs you\n• ${item}${notes}`, target: "url:https://signin.aws.amazon.com/mfa", ...(code ? { code } : {}) });
    const noSeed = async () => false;
    const now = Date.parse("2026-11-13T12:00:00.000Z");
    vi.useFakeTimers({ now, toFake: ["Date"] });
    try {
      expect(await workingSigninHold(aws, owner, card("Type the AWS root authenticator code", true), noSeed)).toBeNull();
      expect(await workingSigninHold(aws, owner, card("Sign me in to amazon.com"), noSeed))
        .toBe("Not raised: amazon.com: Stored sign-in works (SUCCESS 2026-11-12, method VAULT_LOGIN). Sign in with it; a reset needs the operator's explicit order. Nothing raised.");
      // A seed in the Vault is the agent's to fill (space_vault_totp_fill), and a reader that cannot tell lets the code through.
      expect(await workingSigninHold(aws, owner, card("Type the AWS root authenticator code", true), async () => true)).toMatch(/^Not raised: amazon\.com/);
      expect(await workingSigninHold(aws, owner, card("Type the AWS root authenticator code", true), async () => null)).toBeNull();
    } finally { vi.useRealTimers(); }
  });
});

// 6/12 stripe.com: a reset for the "lab" account was refused with the "main" account's SUCCESS.
describe("workingSigninHold with two accounts at a site", () => {
  const stripe = { list: async () => [
    { site: "stripe.com", accountLabel: "main", method: "VAULT_LOGIN", lastSuccessAt: new Date(Date.now() - 86_400_000).toISOString(), siteAccountEmail: "main@example.com" },
    { site: "stripe.com", accountLabel: "lab", method: "VAULT_LOGIN", lastSuccessAt: null, lastFailureAt: new Date().toISOString(), vaultHandle: "vault_item:LabItem123" }] } as never;
  const card = (text: string) => ({ text: `Reset the password for stripe.com: ${text}`, target: "url:https://dashboard.stripe.com/reset" });
  it("passes a reset for the failed account it names and refuses one for the working account", async () => {
    expect(await workingSigninHold(stripe, owner, card("the lab account"))).toBeNull();
    expect(await workingSigninHold(stripe, owner, card("Vault item LabItem123"))).toBeNull();
    expect(await workingSigninHold(stripe, owner, card("the main account"))).toMatch(/^Not raised: stripe\.com: Stored sign-in works/);
    expect(await workingSigninHold(stripe, owner, card("account main@example.com"))).toMatch(/^Not raised: stripe\.com: Stored sign-in works/);
  });
  it("with no account named, refuses only when every account works", async () => {
    expect(await workingSigninHold(stripe, owner, card("login rejected"))).toBeNull();
    const both = { list: async () => (await (stripe as { list(): Promise<object[]> }).list()).map((record) => ({ ...record, lastSuccessAt: new Date().toISOString(), lastFailureAt: null })) } as never;
    expect(await workingSigninHold(both, owner, card("login rejected"))).toMatch(/^Not raised: stripe\.com: Stored sign-in works/);
    expect(await workingSigninHold(both, owner, card("the lab account"))).toMatch(/^Not raised: stripe\.com \(lab\): Stored sign-in works/);
  });
});

describe("vpnRouteHold", () => {
  it("correction 16/11 e2389602: a card handing over a site that blocked this server waits until a CLI VPN route was tried", () => {
    expect(vpnRouteHold({ evidence: ["MAIL", "SITE_BLOCKED"] })).toMatch(/^Not raised: the site blocked this server, and no CLI VPN route was tried/);
    expect(vpnRouteHold({ evidence: ["SITE_BLOCKED", "VPN_TRIED"] })).toBeNull();
    // DEV3D-017: a card that declares no site block is raised, whatever its words.
    expect(vpnRouteHold({ evidence: ["MAIL"] })).toBeNull();
    expect(vpnRouteHold({})).toBeNull();
  });
});
