import { describe, expect, it, vi } from "vitest";
import { NEEDS_YOU_CHECK_AGAIN, NEEDS_YOU_GO_NOW, NEEDS_YOU_LATER_TODAY, nousAnswerIntent, type NousDecision } from "@space/contracts";
import { InMemoryNousRepository } from "@space/db";
import { cardAnswerMatched, cardTextMatched, cardWordsConfirm, decisionPredictedOption, optionPredictionMatched, predictionAccuracy, writtenPredictionMatched, yesNoPredictionMatched } from "../src/nous/predictions.js";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NousLedgerRow } from "@space/db";
import { DECISION_RULES_NOTE, mirrorLedger, syncRailLedger } from "../src/nous/rail-ledger.js";
import { createNousService, type NousServiceDeps } from "../src/nous/service.js";

const owner = "user:operator";
const decision = (extra: Partial<NousDecision>): NousDecision => ({ id: "nous_decision:d1", ownerUserId: owner, category: "DIRECTION", title: "Which way?", body: "", options: [],
  recommendation: null, refs: {}, action: null, status: "OPEN", answer: null, outcome: null, createdAt: "2026-10-28T10:00:00.000Z", answeredAt: null, ...extra });

describe("decision ledger: option predictions and the copilot rails (R11-3)", () => {
  it("reads a prediction that names an option and scores it against the recommended option or the operator's words", () => {
    // 28/10: f229736d «Πρόβλεψη: (α)+(β)+(γ) (80%)» and 47f01ad9 «Πρόβλεψη: επιλογή 1 …» were stored with predicted = null.
    expect(decisionPredictedOption({ recommendation: "All three. Πρόβλεψη: (α)+(β)+(γ) (80%)", body: "" })).toBe("(α)+(β)+(γ)");
    expect(decisionPredictedOption({ recommendation: "Πρόβλεψη: επιλογή 1 …", body: "" })).toBe("επιλογή 1");
    expect(decisionPredictedOption({ recommendation: "Πρόβλεψη: ναι (90%)", body: "" })).toBeNull();
    const asked = { recommendation: "(α)+(β)+(γ): all three." };
    expect(optionPredictionMatched("(α)+(β)+(γ)", asked, "APPROVED", null)).toBe(true);
    expect(optionPredictionMatched("(α)+(β)+(γ)", asked, "ANSWERED", "α, β και γ")).toBe(true);
    expect(optionPredictionMatched("(α)+(β)+(γ)", asked, "ANSWERED", "μόνο (α)")).toBe(false);
    expect(optionPredictionMatched("επιλογή 1", asked, "ANSWERED", "1")).toBe(true);
    expect(optionPredictionMatched("επιλογή 1", asked, "DECLINED", null)).toBe(false);
    // 17/11 Affinera: a written answer leading with yes chose the only option that leads with yes.
    const linkwise = { recommendation: null, options: ["Ναι: φτιάχνουμε /gr και στέλνουμε το κείμενο όπως είναι", "Όχι: μένουμε μόνο αγγλόφωνοι"] };
    const yes = "Ναι οταν μπαίνει κάποιος απο Ελλάδα θα βλέπει τα ελληνικά καταστήματα αυτόματα.";
    expect(optionPredictionMatched(linkwise.options[0]!, linkwise, "ANSWERED", yes)).toBe(true);
    expect(optionPredictionMatched(linkwise.options[1]!, linkwise, "ANSWERED", yes)).toBe(false);
    expect(optionPredictionMatched(linkwise.options[0]!, linkwise, "ANSWERED", "Όχι, άσ' το")).toBe(false);
    // Daily Nous errors 23/11 (833f6705): "send it" with a send setting chose the yes; "send me first" or a no did not.
    const moonstone = { recommendation: null, options: ["Ναι, στείλ' την όπως είναι", "Όχι ακόμα, θέλω αλλαγές"] };
    expect(optionPredictionMatched(moonstone.options[0]!, moonstone, "ANSWERED", "στειλε το εμαιλ με ενεργοποιηση της παρακολουθησης")).toBe(true);
    expect(optionPredictionMatched(moonstone.options[0]!, moonstone, "ANSWERED", "στείλε μου πρώτα το κείμενο")).toBe(false);
    expect(optionPredictionMatched(moonstone.options[0]!, moonstone, "ANSWERED", "Οχι σου ζήτησα μια επιπλέον προσθήκη κανε και αυτήν")).toBe(false);
    expect(yesNoPredictionMatched("APPROVE", "ANSWERED", "send it with tracking on")).toBe(true);
    // b736a99b (18/12): a yes on an ask with options is its recommended option; answering that option matches, another one does not.
    const offload = { recommendation: "Α: ελέγχει και αρχειοθετεί με backup, αναστρέψιμο.\nΠρόβλεψη: ναι (70 %)", options: ["Α: αρχειοθέτηση offload με backup", "Β: επέκταση pool/νέος δίσκος", "Γ: να μείνει όπως είναι"] };
    expect(yesNoPredictionMatched("APPROVE", "ANSWERED", "Α: αρχειοθέτηση offload με backup", offload)).toBe(true);
    expect(yesNoPredictionMatched("APPROVE", "ANSWERED", "Β: επέκταση pool/νέος δίσκος", offload)).toBe(false);
    expect(yesNoPredictionMatched("APPROVE", "ANSWERED", "Α: αρχειοθέτηση offload με backup")).toBe(false);
    // Daily Nous errors 26/11 (61db5eaf): rules for what the send says, in later clauses, are no hold; a "not yet" or a "not" in the sending clause still is.
    const Exampleco = "προχωρησε το αλλ με μεγαλη προσοχη ν αμην φανει πουθενα οτι υπαρχει και αλλη δικη μας εταρεια η contoso !!! προσοχη δεν την αναφέρεις πουθενα !!! τα παντα αφορουν μονο την Exampleco!!! και μονο το nouscloud";
    expect(yesNoPredictionMatched("APPROVE", "ANSWERED", Exampleco)).toBe(true);
    expect(optionPredictionMatched("Ναι, υποβολή του αιτήματος", { recommendation: null, options: ["Ναι, υποβολή του αιτήματος", "Όχι, ακύρωση"] }, "ANSWERED", Exampleco)).toBe(true);
    expect(yesNoPredictionMatched("APPROVE", "ANSWERED", "προχώρα, αλλά όχι ακόμα")).toBe(false);
    expect(yesNoPredictionMatched("APPROVE", "ANSWERED", "στείλε μόνο το πρώτο")).toBe(false);
    expect(yesNoPredictionMatched("APPROVE", "ANSWERED", "send it. Do not cc Anna")).toBe(true);
    // Two options leading with yes: the yes alone does not tell which.
    const twoYes = { recommendation: null, options: ["Ναι, τώρα αμέσως", "Ναι, αλλά αύριο το πρωί"] };
    expect(optionPredictionMatched(twoYes.options[0]!, twoYes, "ANSWERED", "ναι βέβαια")).toBe(false);
    // Daily Nous errors 30/11 (9437fba8): giving what the predicted option's "(γράψε …)" asks for chose it; a no, a question or a change did not.
    const ocpb = { recommendation: null, options: ["ΟΚ και στα δύο (γράψε και τη διεύθυνσή σου)", "Θέλω αλλαγές (γράψε ποιες)"] };
    expect(optionPredictionMatched(ocpb.options[0]!, ocpb, "ANSWERED", "βαλε την διευθυνση του Moonstone δωματιο 614")).toBe(true);
    expect(optionPredictionMatched(ocpb.options[0]!, ocpb, "ANSWERED", "όχι, άλλαξε τη διεύθυνση")).toBe(false);
    expect(optionPredictionMatched(ocpb.options[0]!, ocpb, "ANSWERED", "ποια διεύθυνση;")).toBe(false);
    expect(optionPredictionMatched(ocpb.options[0]!, ocpb, "ANSWERED", "άλλαξε την πρώτη παράγραφο")).toBe(false);
    expect(optionPredictionMatched(ocpb.options[1]!, ocpb, "ANSWERED", "βαλε την διευθυνση του Moonstone δωματιο 614")).toBe(false);
    const scored = predictionAccuracy([
      decision({ recommendation: "Πρόβλεψη: επιλογή 1 (70%)", status: "ANSWERED", answer: "2", answeredAt: "2026-10-28T11:00:00.000Z" }),
      decision({ recommendation: "Πρόβλεψη: (α)+(β)+(γ) (80%)", status: "APPROVED", answer: null, answeredAt: "2026-10-28T11:00:00.000Z" }),
      decision({ recommendation: "Πρόβλεψη: ναι (90%)", status: "APPROVED", answeredAt: "2026-10-28T11:00:00.000Z" })], [], "2026-10-28T00:00:00.000Z");
    expect(scored.decisions).toEqual({ matched: 2, total: 3 });
  });

  it("scores a card by the option the operator chose, a note with it or not, and leaves Space's own answers out (R19-3)", () => {
    // 30/10 scorecard: cards 22 of 40 while the ledger counted "<option>: <note>" answers as matches.
    const card = (text: string, by?: string) => ({ id: `n:${text}`, updatedAt: "2026-10-30T01:00:00.000Z",
      payload: { ask: { question: "When?", options: ["Now, one by one", "Tomorrow"], recommended: "Now, one by one" }, answer: { text, at: "2026-10-30T01:00:00.000Z", ...(by ? { by } : {}) } } });
    const cards = [card("Now, one by one"), card("Now, one by one: start with Upwork"), card("Tomorrow"), card("Tomorrow: after 10"), card("Now, one by one", "TIMING"), card("Now, one by one", "ALWAYS"),
      { id: "n:default", updatedAt: "2026-10-30T01:00:00.000Z", payload: { recommendedDefault: true, ask: { question: "Plan wait?", options: ["Done", "Need help from an agent", "Not now"], recommended: "Need help from an agent" }, answer: { text: "Done", at: "2026-10-30T01:00:00.000Z" } } }];
    expect(cardAnswerMatched(cards[6] as never, "2026-10-30T00:00:00.000Z")).toBeNull();
    expect(predictionAccuracy([], cards as never, "2026-10-30T00:00:00.000Z").cards).toEqual({ matched: 2, total: 4 });
  });

  it("R21-pred-1: words that say yes or done confirm an affirmative recommended option, never a fail or later one", () => {
    // Ledger 166 and 168 (31/10): both confirmed the recommended option in words and were scored MISS.
    expect(cardWordsConfirm("Card added", "ειναι ετοιμο εβαλα καρτα -- προχωρησε την χρεωση", nousAnswerIntent("ειναι ετοιμο εβαλα καρτα -- προχωρησε την χρεωση"))).toBe(true);
    expect(cardWordsConfirm("Installed, download works", "ναι δουλεψε μια χαρα", nousAnswerIntent("ναι δουλεψε μια χαρα"))).toBe(true);
    expect(cardWordsConfirm("Still fails", "ναι", "APPROVE")).toBe(false);
    expect(cardWordsConfirm("Need links/steps", "done", null)).toBe(false);
    expect(cardWordsConfirm("Card added", "έβαλες κάρτα;", null)).toBe(false);
    expect(cardWordsConfirm("Card added", "βάλε agent να το κάνει", null)).toBe(false);
  });

  it("R38: one matcher reads typed values and confirming words as the option, and every real miss of 26/10-2/11 stays a miss", () => {
    // space_nous_progress 2/11: cards 31 of 61. Findings ~/agent-workspace/active/20261102-card-prediction/findings.md (rows by R24-2 number).
    const hit: Array<[string[], string, string]> = [
      [["I'll type my Greek address", "Jakarta", "Skip"], "I'll type my Greek address", "Example St 1, Patra, 26000"], // 12
      [["I'll type it", "Fill it myself", "Skip"], "I'll type it", "10260"], // 17
      [["Saved", "Could not"], "Saved", "εβαλα τροποι πληρωμης δεν ξερω τι αλλο θελειες"], // 44: "I put the payment methods" (R21-pred-1's «έβαλα»)
      [["Card added", "Skip"], "Card added", "ειναι ετοιμο εβαλα καρτα -- προχωρησε την χρεωση"] // 51
    ];
    const miss: Array<[string[], string, string]> = [
      [["Yes, I made it", "No: delete it and change the Robot password"], "No: delete it and change the Robot password", "Yes, I made it"], // 3
      [["I try once, then chat", "Drop AWS"], "I try once, then chat", "το δοκιμασα αλλα το ίδιο προβλημα ειχα!!"], // 6 (meaning only)
      [["Now", "Later today", "Drop"], "Later today", "δημιουργησα τον λογαριασμο για το twitch"], // 7
      [["I pay it now", "Wait for Hetzner's answer (by 3/11)"], "I pay it now", "Wait for Hetzner's answer (by 3/11)"], // 11
      [["Silence both", "Fix Indonesia router, public-host stays off", "Keep both"], "Silence both", "Fix Indonesia router, public-host stays off"], // 13
      [["Yes, submit", "No, skip"], "No, skip", "Yes, submit"], // 15
      [["Yes to both", "Unlisted + Q21", "Changes first"], "Yes to both", "ζητηζ να μπει ηχος και να ολοκληρωθει το βιντεο"], // 19
      [["Today", "Tomorrow", "Skip"], "Today", "σημερα δωσε μου focus στην σελιδα"], // 25 (meaning only)
      [["Yes", "Only this one", "No"], "No", "Δώσε μου focus ώστε να γράφω το όνομα μου"], // 26 (meaning only)
      [["Yes", "Still off"], "Yes", "Δεν καταλαβαίνω την ερώτηση σου!!"], // 33
      [["Yes, order", "No"], "Yes, order", "I am not in greece I can't add more disks"], // 37
      [["Done", "Not now"], "Done", "δωσε μου λινκσ και οδηγιες ωστε να προχωρησω τωρα την διαδικασία!!"], // 45
      [["Installed", "Download failed"], "Installed", "Download failed"], // 46
      [["Done", "Google error"], "Done", "ειναι περασμενη κανονικα η καρτα της εταρειας απλα δεν εχω χρηματα μεσα"], // 50
      [["Done", "Later", "Skip"], "Done", "Βάλε agent να το κανει"], // 54
      [["Done", "Failed", "Need links/steps"], "Done", "Need links/steps"], // 56
      [["Updated the card", "Let lapse", "Need links/steps", "Failed"], "Failed", "Updated the card"], // 57
      [["Done", "Failed", "Need links/steps"], "Done", "ανοιξε το broswer μπες στην σελιδα να κανω τα υπολοιπα!!"], // 58
      [["Yes, enabled", "Not yet"], "Yes, enabled", "123456"] // 1/11 Twitch 2FA: a code typed on a yes/no card (R27-3 asks codes since)
    ];
    for (const [options, recommended, text] of hit) expect(cardTextMatched({ options, recommended }, text), text).toBe(true);
    for (const [options, recommended, text] of miss) expect(cardTextMatched({ options, recommended }, text), text).toBe(false);
    // Daily Nous errors 18/12 (af7ea56c): a negative recommended option said back in the operator's words is that option; the other one is not.
    const sms = ["Έχω τον κωδικό", "Δεν μπορώ να πάρω SMS"];
    expect(cardTextMatched({ options: sms, recommended: sms[1] }, "λογω διακοπως και των 2 αριθμων δεν μπορώ να λαβω κανενα sms")).toBe(true);
    expect(cardTextMatched({ options: sms, recommended: sms[1] }, "δεν μπορώ να πάρω sms;")).toBe(false);
    expect(cardTextMatched({ options: sms, recommended: sms[0] }, "δεν έχω τον κωδικό")).toBe(false);
    // An "I'll type it" card answered with another option, a refusal or a question is no typed value.
    expect(cardTextMatched({ options: ["I'll type it", "Skip"], recommended: "I'll type it" }, "Skip")).toBe(false);
    expect(cardTextMatched({ options: ["I'll type it", "Skip"], recommended: "I'll type it" }, "όχι")).toBe(false);
    expect(cardTextMatched({ options: ["I'll type it", "Skip"], recommended: "I'll type it" }, "which address?")).toBe(false);
    // R74 (4/11 UNICEF): a yes to the card's only yes option is that option, though the option says "no" later; with two yes options it stays a miss.
    expect(cardTextMatched({ options: ["Ναι, όλα Όχι", "Κάποιο Ναι"], recommended: "Ναι, όλα Όχι" }, "ναι σε ολα απλα να υπαρχουν διαφορετικα needs you για καθε δουλεια!!")).toBe(true);
    expect(cardTextMatched({ options: ["Yes, all No", "Yes, but one Yes"], recommended: "Yes, all No" }, "yes")).toBe(false);
    expect(cardTextMatched({ options: ["Ναι, όλα Όχι", "Κάποιο Ναι"], recommended: "Ναι, όλα Όχι" }, "όχι")).toBe(false);
  });

  it("R60: Greek done words and an «I send it» option read as the option; the other misses of 2/11-3/11 stay misses", () => {
    // Nous's export 4/11 (~/agent-workspace/nous/decisions/cards-answered-20261104.jsonl), rows by id; the IBAN is a placeholder.
    const hit: Array<[string[], string, string]> = [
      [["Go now", "Αργότερα"], "Go now", "στο προσθεσα"], // f2340534
      [["Το ανεβάζω στα Agent Files", "Το ανεβάζω ο ίδιος στο PayPal"], "Το ανεβάζω στα Agent Files", "μολις ανεβασα ενα pdf στο agent files δες αν σου κανει"], // fc21ec2a
      [["Ναι, το αλλάζω τώρα", "Όχι ακόμα"], "Ναι, το αλλάζω τώρα", "τον αλλαξα για δες τωρα"], // a6d96ad1
      [["Στέλνω ελληνικό IBAN + ΑΦΜ", "Revolut (+ ΑΦΜ)"], "Στέλνω ελληνικό IBAN + ΑΦΜ", "ΑΦΜ 000000000 IBAN GR00 0000 0000 0000 0000 0000 000"] // 0c53714e
    ];
    const miss: Array<[string[], string, string]> = [
      [["Πάω τώρα", "Αργότερα σήμερα", "Αφήνουμε το Reddit"], "Πάω τώρα", "το εβαλα στο vault Που υπηρχε ηδη το προηγούμενο δεν ξερω γιατι το αλλαξες!!"], // efdd23bf
      [["Πάω τώρα", "Failed", "Need links/steps"], "Πάω τώρα", "σου κανα συνδεση κανονικα δες το"], // 044f8e64 (meaning only: «σου έκανα» is also "I asked you")
      [["Θα το κάνω", "Δεν χρειάζεται, αρχειοθέτησέ το"], "Θα το κάνω", "ναοιξε μου broswer κανε Login πηγαινε στο σημειο"], // 7ae63dfa
      [["Το πλήρωσα", "Αργότερα σήμερα", "Απέτυχε η πληρωμή"], "Το πλήρωσα", "δεν θα πληρησω τωα εχουμε περιθώριο"], // d19d463b
      [["Ναι, αλλάζω τον κωδικό", "Όχι"], "Ναι, αλλάζω τον κωδικό", "άλλαξα γνώμη, άσ' το"], // "I changed my mind" is no act done
      [["Στέλνω ελληνικό IBAN + ΑΦΜ", "Revolut (+ ΑΦΜ)"], "Στέλνω ελληνικό IBAN + ΑΦΜ", "Revolut (+ ΑΦΜ)"]
    ];
    for (const [options, recommended, text] of hit) expect(cardTextMatched({ options, recommended }, text), text).toBe(true);
    for (const [options, recommended, text] of miss) expect(cardTextMatched({ options, recommended }, text), text).toBe(false);
  });

  it("2026-11-16 REVIEW: free text that opens the page, says done or says go on reads as Go now; a refusal or a question stays a miss", () => {
    const ask = { options: ["Go now", "Later today", "Failed"], recommended: "Go now" };
    for (const text of ["ανοιξε σελιδα και δωσε μου focus", "εχω ολοκληρωση την διαδικασία!!", "συνεχισε", "Ολοκληρώθηκε"]) expect(cardTextMatched(ask, text), text).toBe(true);
    for (const text of ["δεν ολοκληρώθηκε", "όχι, άλλο", "συνέχισες;", "Later today", "σου κανα συνδεση κανονικα δες το"]) expect(cardTextMatched(ask, text), text).toBe(false);
    // 21/11 REVIEW: arriving or finishing in other words is the same answer.
    for (const text of ["μπήκα", "έχω μπει", "δείξε μου τη σελίδα", "πάμε", "ξεκίνα", "το έλυσα", "signed in", "logged in"]) expect(cardTextMatched(ask, text), text).toBe(true);
    for (const text of ["δεν μπήκα", "μπήκες;", "not ready"]) expect(cardTextMatched(ask, text), text).toBe(false);
    // Goal 7365014c (ledger 3/12, 6/12): the expired hand-off card's own first answer (NeedsYouCard "Go and ask for it again") is the visit.
    expect(cardTextMatched(ask, "I am here now: offer the browser handoff again.")).toBe(true);
    for (const text of ["I am not here", "are you here?"]) expect(cardTextMatched(ask, text), text).toBe(false);
    // 23/11 (ledger 13:04 BKK "Start now?"): «έχω κάνει» is finishing; not done or a question stays a miss.
    expect(cardTextMatched(ask, "τα εχω κανει ολα!!")).toBe(true);
    for (const text of ["δεν τα έχω κάνει", "τα έχεις κάνει;"]) expect(cardTextMatched(ask, text), text).toBe(false);
    // Nous errors 24/11 (ledger 23/11): the step reported done; an imperative to the agent or a negation stays a miss.
    for (const text of ["περασα το νεο κλειδη στο vault με label claude admin key", "οι διακοπτες ειναι ολοι ενεργοποιημενοι!!!", "τους άναψα", "enabled both"]) expect(cardTextMatched(ask, text), text).toBe(true);
    for (const text of ["πέρασε το κλειδί εσύ", "ενεργοποίησε τους διακόπτες", "δεν είναι ενεργοποιημένοι"]) expect(cardTextMatched(ask, text), text).toBe(false);
    // 2026-11-25 REVIEW (ledger 24/11: "Start now?" answered «ελενξε το ξανα»): recheck / check-again answers match Go-now cards; negations and questions stay misses.
    const goNowAsk = { recommended: NEEDS_YOU_GO_NOW, options: [NEEDS_YOU_GO_NOW, "Failed", "Need links/steps"] };
    for (const text of ["ελενξε το ξανα", "έλεγξέ το ξανά", "ελεγξε το", "check again", "recheck"]) expect(cardTextMatched(goNowAsk, text), text).toBe(true);
    for (const text of ["δεν το έλεγξα", "έλεγξες;", "check again?", "not checked"]) expect(cardTextMatched(goNowAsk, text), text).toBe(false);
    for (const text of ["έλεγξα", "ελενξε το ξανα", "rechecked"]) expect(cardWordsConfirm("Done", text, null), text).toBe(true);
    // A "Check again" card (unverified Start now?): the recheck or already-done words are that option; a negation, a question or Go now are misses.
    const checkAsk = { recommended: NEEDS_YOU_CHECK_AGAIN, options: [NEEDS_YOU_GO_NOW, NEEDS_YOU_CHECK_AGAIN, NEEDS_YOU_LATER_TODAY] };
    for (const text of ["ελενξε το ξανα", "έλεγξέ το ξανά", "το έχω κάνει ήδη", "already done", NEEDS_YOU_CHECK_AGAIN]) expect(cardTextMatched(checkAsk, text), text).toBe(true);
    for (const text of ["δεν το έλεγξα", "έλεγξες;", "παμε", NEEDS_YOU_GO_NOW]) expect(cardTextMatched(checkAsk, text), text).toBe(false);
    // Only a Go now card: the same words on another recommended option are not read as it.
    expect(cardTextMatched({ options: ["Θα το κάνω", "Όχι"], recommended: "Θα το κάνω" }, "συνεχισε")).toBe(false);
  });

  it("Goal 7365014c ledger 1608: «τον εφτιαξα» after typos confirms a done option; a negation or a question stays a miss", () => {
    const ask = { options: ["Έγινε", "Αργότερα"], recommended: "Έγινε" };
    for (const text of ["ειναι εοτιμο ςο λογαριασμος τον εφτιαξα", "Τον έφτιαξα", "οκ το εφτιαξα, δες"]) expect(cardTextMatched(ask, text), text).toBe(true);
    for (const text of ["δεν τον εφτιαξα ακομα", "τον εφτιαξα?", "Αργότερα", "εφτιαξα καφε"]) expect(cardTextMatched(ask, text), text).toBe(false);
  });

  it("R38: a Go now visit is scored once its card stops waiting, by the answer it ended with", () => {
    const card = (status: string, text: string) => ({ id: `n:${status}:${text}`, status, updatedAt: "2026-11-02T01:00:00.000Z",
      payload: { ask: { question: "Sign in to NVIDIA", options: ["Go now", "Failed", "Need links/steps"], recommended: "Go now" }, answer: { text, at: "2026-11-02T01:00:00.000Z" } } });
    const since = "2026-11-02T00:00:00.000Z";
    expect(cardAnswerMatched(card("READ", "Go now") as never, since)).toBeNull();
    expect(cardAnswerMatched(card("RESOLVED", "Go now") as never, since)).toBe(true);
    expect(cardAnswerMatched(card("ACKED", "Failed") as never, since)).toBe(false);
    expect(cardAnswerMatched(card("ACKED", "Need links/steps") as never, since)).toBe(false);
    // Daily Nous errors 1/12 (31d13a2a): the page watch's "Answered in the page" is the operator acting there, so Go now matched.
    const inPage = card("ACKED", 'Answered in the page: https://www.fiverr.com/verification/user ("It needs a human touch")');
    expect(cardAnswerMatched(inPage as never, since)).toBe(false);
    (inPage.payload.answer as Record<string, unknown>).routed = "PAGE";
    expect(cardAnswerMatched(inPage as never, since)).toBe(true);
  });

  it("writes an option prediction and its match into the ledger when the operator answers", async () => {
    const repository = new InMemoryNousRepository();
    const service = createNousService({ repository, runner: async () => ({ text: "ok", isError: false }), world: async () => ({ text: "world", overview: {} }),
      settings: async () => ({ enabled: false, maxTurnsPerHour: 20 }), notifications: { raise: vi.fn(async () => null), resolve: vi.fn(async () => 0) }, executeAction: vi.fn() } as unknown as NousServiceDeps);
    const asked = await service.ask({ ownerUserId: owner, category: "DIRECTION", title: "Which plan?", body: "(α) fast (β) safe (γ) both", options: ["(α)", "(β)", "(γ)"],
      recommendation: "Both. Πρόβλεψη: (γ) (75%)", refs: {}, action: null }, { checked: ["The plan map"] });
    await service.answer(owner, asked.id, { answer: "ANSWER", text: "γ" });
    expect((await repository.listLedger(owner, "2000-01-01T00:00:00.000Z"))[0]).toMatchObject({ source: "NOUS_DECISION", predicted: "(γ)", match: true });
    await service.idle(owner);
  });

  it("goal 7365014c step 2: scores a predicted written answer by its yes or no and its words, and counts it in the accuracy", () => {
    // 6/11 measurement: 26 of 42 misses were written answers ("yes, but sooner").
    const predicted = "ναι, αλλά όλα μέσα σε μία εβδομάδα";
    expect(writtenPredictionMatched(predicted, "ANSWERED", "ναι αλλά όλα σε μία εβδομάδα")).toBe(true);
    expect(writtenPredictionMatched(predicted, "ANSWERED", "όχι, άσ' το")).toBe(false);
    expect(writtenPredictionMatched(predicted, "DECLINED", "μία εβδομάδα")).toBe(false);
    expect(writtenPredictionMatched(predicted, "APPROVED", null)).toBe(false);
    expect(writtenPredictionMatched(predicted, "ANSWERED", "ναι αλλά σε δύο μήνες")).toBe(false);
    expect(writtenPredictionMatched("no, wait until Monday", "ANSWERED", "no, wait for monday")).toBe(true);
    const written = { recommendation: null, refs: { prediction: { answer: predicted, confidence: 70, written: true as const } } };
    expect(optionPredictionMatched(predicted, written, "ANSWERED", "ναι, σε μια εβδομαδα ολα")).toBe(true);
    // Without the flag the option matcher is unchanged.
    expect(optionPredictionMatched(predicted, { recommendation: null }, "ANSWERED", "ναι, σε μια εβδομαδα ολα")).toBe(false);
    const at = "2026-11-06T11:00:00.000Z";
    expect(predictionAccuracy([decision({ ...written, status: "ANSWERED", answer: "ναι αλλά όλα σε μία εβδομάδα", answeredAt: at }),
      decision({ ...written, id: "nous_decision:d2", status: "ANSWERED", answer: "όχι", answeredAt: at })], [], "2026-11-06T00:00:00.000Z").decisions).toEqual({ matched: 1, total: 2 });
  });

  it("14/11: a yes or no prediction matches a written answer that leads with the same yes or no (13-14/11 ledger phrasings)", () => {
    for (const answer of ["Ναι, 12:15 στο PC μου", "Ναι, έχω ταϊλανδέζικο δίπλωμα/ID", "Yes, send as written", "οκ, το βλέπω αύριο", "ok, after lunch"]) {
      expect(yesNoPredictionMatched("APPROVE", "ANSWERED", answer)).toBe(true);
      expect(yesNoPredictionMatched("DECLINE", "ANSWERED", answer)).toBe(false);
    }
    const no = "Όχι τώρα: το GitHub μένει, συνεχίζω με Stripe";
    expect(yesNoPredictionMatched("DECLINE", "ANSWERED", no)).toBe(true);
    expect(yesNoPredictionMatched("APPROVE", "ANSWERED", no)).toBe(false);
    // No leading yes or no: scored as before, a miss either way.
    for (const answer of ["Δεν απέκλεισα τίποτα!!", "θελω με χρονικα σημεια μεσα στο chat"]) {
      expect(yesNoPredictionMatched("APPROVE", "ANSWERED", answer)).toBe(false);
      expect(yesNoPredictionMatched("DECLINE", "ANSWERED", answer)).toBe(false);
    }
    // Nous errors 24/11: words that ask back answer nothing yet and are not scored; a yes or no with them still is.
    for (const answer of ["θελω να μου εξηγησεις ναλτυικα τι εχει συμβει γιατι δεν εχφω καταλαβει!!!", "τι θα στείλεις ακριβώς;", "explain first"]) expect(yesNoPredictionMatched("APPROVE", "ANSWERED", answer), answer).toBeNull();
    expect(yesNoPredictionMatched("APPROVE", "ANSWERED", "ναι, κατάλαβα, στείλ' το")).toBe(true);
    // Daily Nous errors 4/12: sent to check or report first, forbidding nothing, is not scored either; with a «μην»/«δεν» it still is.
    expect(yesNoPredictionMatched("APPROVE", "ANSWERED", "Θελω να μου αναφέρει σε ρνα MD file όλες τις αλλαγές προσθήκες που έκανες")).toBeNull();
    expect(yesNoPredictionMatched("APPROVE", "ANSWERED", "δεν ειναι σωστο το εμαιλ … μην στειλεις το εμαιλ -- θελω να μου αναφερεις τι αλλαξες")).toBe(false);
    const lumora = { recommendation: null, options: ["Το δεύτερο δέμα είναι δωρεάν αντικατάσταση, καμία χρέωση", "Επιστροφή χρημάτων", "Θα γράψω εγώ την απάντηση"] };
    expect(optionPredictionMatched(lumora.options[0]!, lumora, "ANSWERED", "ελενξε αν η πελατισα εχει κανει λαθος πραγγελια παο την δικη την πλευα ή οχι και ενημερωσε με !!")).toBeNull();
    expect(optionPredictionMatched(lumora.options[0]!, lumora, "ANSWERED", "Επιστροφή χρημάτων")).toBe(false);
    expect(predictionAccuracy([decision({ refs: { prediction: { answer: "yes", confidence: 80 } }, status: "ANSWERED", answer: "εξήγησέ μου πρώτα", answeredAt: "2026-11-24T06:43:00.000Z" } as Partial<NousDecision>)], [], "2026-11-24T00:00:00.000Z").decisions).toEqual({ matched: 0, total: 0 });
    expect(yesNoPredictionMatched("APPROVE", "APPROVED", null)).toBe(true);
    expect(yesNoPredictionMatched("APPROVE", "DECLINED", "ναι αλλά όχι έτσι")).toBe(false);
    const at = "2026-11-14T01:00:00.000Z";
    const yes = { refs: { prediction: { answer: "yes", confidence: 85 } } };
    expect(predictionAccuracy([decision({ ...yes, status: "ANSWERED", answer: "Ναι, ξεκίνα το τώρα", answeredAt: at }),
      decision({ ...yes, id: "nous_decision:d2", status: "ANSWERED", answer: "Δεν απέκλεισα τίποτα!!", answeredAt: at })], [], "2026-11-14T00:00:00.000Z").decisions)
      .toEqual({ matched: 1, total: 2 });
  });

  it("goal 7365014c step 2: the server marks couldHaveDecided on a send May send covers, never on another decision", async () => {
    // 6/11 measurement: couldHaveDecided read 0 because only the operator's feedback button set it.
    const repository = new InMemoryNousRepository();
    let maySend = false;
    const service = createNousService({ repository, runner: async () => ({ text: "ok", isError: false }), world: async () => ({ text: "world", overview: {} }),
      settings: async () => ({ enabled: false, maxTurnsPerHour: 20, maySend }), notifications: { raise: vi.fn(async () => null), resolve: vi.fn(async () => 0) },
      executeAction: vi.fn(async () => "sent") } as unknown as NousServiceDeps);
    const send = await service.ask({ ownerUserId: owner, category: "EXTERNAL", title: "Send the reply", body: "To Anna", options: [], recommendation: "Prediction: yes (90 %)",
      refs: { sendKind: "mail-reply" }, action: { type: "SPACE_CONTROL", roomId: "room:r1", actions: [{ kind: "pane", operation: "prompt", text: "send it", target: { paneIds: ["pane:p1"] } }] } });
    const other = await service.ask({ ownerUserId: owner, category: "DIRECTION", title: "Which way?", body: "", options: [], recommendation: "Prediction: yes (90 %)", refs: {}, action: null });
    expect([send.status, other.status]).toEqual(["OPEN", "OPEN"]);
    maySend = true;
    expect((await service.answer(owner, send.id, { answer: "APPROVE" })).couldHaveDecided).toBe(true);
    expect((await service.answer(owner, other.id, { answer: "ANSWER", text: "left" })).couldHaveDecided).toBe(false);
    // 13/11 (Kevin's mail, the wrong meeting time): a declined send needed the ask.
    const wrong = await service.ask({ ownerUserId: owner, category: "EXTERNAL", title: "Send the correction to Kevin", body: "Mon 17:00", options: [],
      recommendation: "Prediction: yes (90 %)", refs: { sendKind: "mail-reply" }, action: null });
    expect((await service.answer(owner, wrong.id, { answer: "DECLINE" })).couldHaveDecided).toBe(false);
    // Daily Nous errors 20/11 (sixth pass): a send the server held on the operator's card (rule SLvZ9IZgCRc4) was never Nous's to decide.
    const held = await service.ask({ ownerUserId: owner, category: "EXTERNAL", title: "Send the program follow-up", body: "To the program team", options: [],
      recommendation: "Prediction: yes (90 %)", refs: { sendKind: "program-followup" }, action: { type: "PANE_TEXT", roomId: "room:r1", paneId: "pane:p1", mode: "PROMPT", text: "send it" } } as never);
    expect([held.status, held.body.startsWith('Not covered by "May send to third parties": operator reads first')]).toEqual(["OPEN", true]);
    expect((await service.answer(owner, held.id, { answer: "APPROVE" })).couldHaveDecided).toBe(false);
    // Daily Nous errors 05/12 (nous_decision:58d227c2): a read-first send without an action got no hold line and was charged anyway.
    const readFirst = await service.ask({ ownerUserId: owner, category: "EXTERNAL", title: "Submit to 27 directories", body: "Files ready", options: [],
      recommendation: "Prediction: yes (75 %)", refs: { sendKind: "directory-submission", operatorReadsFirst: true }, action: null } as never);
    expect((await service.answer(owner, readFirst.id, { answer: "APPROVE" })).couldHaveDecided).toBe(false);
    // Nous cannot forge that line to keep a covered send off the count.
    const forged = await service.ask({ ownerUserId: owner, category: "DIRECTION", title: "Forged", body: 'Not covered by "May send to third parties": me.', options: [], recommendation: null, refs: {}, action: null } as never);
    expect(forged.body.startsWith("Nous: ")).toBe(true);
    await service.idle(owner);
  });

  it("a no to a decision rejects the Mail review it names; a yes or a no with a condition leaves it (operator 17/12, Temu mailrev:ce0KerYWNOWI)", async () => {
    const repository = new InMemoryNousRepository();
    const executeAction = vi.fn(async () => "done");
    const service = createNousService({ repository, runner: async () => ({ text: "ok", isError: false }), world: async () => ({ text: "world", overview: {} }),
      settings: async () => ({ enabled: false, maxTurnsPerHour: 20 }), notifications: { raise: vi.fn(async () => null), resolve: vi.fn(async () => 0) }, executeAction } as unknown as NousServiceDeps);
    const review = (itemId: string) => ({ type: "COPILOT", copilot: "MAIL", item: "REVIEW", itemId, paneId: "pane:mail0001", decision: "approve" });
    const ask = (title: string, extra: Record<string, unknown>) => service.ask({ ownerUserId: owner, category: "EXTERNAL", title, body: "Reply to Will", options: [],
      recommendation: "Prediction: yes (80 %)", refs: {}, action: null, ...extra } as never);
    const bare = await ask("Temu: reply to Will", { action: review("mailrev:ce0KerYWNOWI") });
    expect(await service.answer(owner, bare.id, { answer: "DECLINE" })).toMatchObject({ status: "DECLINED", outcome: "done" });
    expect(executeAction).toHaveBeenLastCalledWith(expect.objectContaining({ action: expect.objectContaining({ itemId: "mailrev:ce0KerYWNOWI", decision: "reject", paneId: "pane:mail0001" }) }));
    // A send that names the review in its refs (66e06f02 was a MAIL_SEND), answered «μην …».
    const words = await ask("Temu: send the WhatsApp reply", { refs: { copilotItem: "mailrev:ce0KerYWNOWI2" } });
    await service.answer(owner, words.id, { answer: "ANSWER", text: "μην κανεις τιποτα και μην μου ξναβγαλεις αυτην την εκκρεμοτητα!!" });
    expect(executeAction).toHaveBeenLastCalledWith(expect.objectContaining({ action: expect.objectContaining({ itemId: "mailrev:ce0KerYWNOWI2", decision: "reject", paneId: null }) }));
    expect(executeAction).toHaveBeenCalledTimes(2);
    const condition = await ask("Temu: reply to Will again", { action: review("mailrev:other00001") });
    await service.answer(owner, condition.id, { answer: "DECLINE", text: "No: change the tone first" });
    expect(executeAction).toHaveBeenCalledTimes(2);
    await service.idle(owner);
  });

  it("appends the operator's rail answers to the ledger once each", async () => {
    // 28/10: the ledger held 43 rows while the day's answers were 48 (the rails' own answers never reached it).
    const repository = new InMemoryNousRepository();
    const answers = vi.fn(async () => [
      { source: "Mail Copilot", id: "mailevt:review0001", type: "REVIEW_DECIDED", decision: "approve", title: "You approved the reply; it was sent", at: "2026-10-28T10:00:00.000Z" },
      { source: "Job Copilot", id: "jobevt:answer0001", type: "ANSWERED", decision: "answered", title: "You answered: 10260", at: "2026-10-28T10:05:00.000Z" }]);
    const now = Date.parse("2026-10-28T12:00:00.000Z");
    expect(await syncRailLedger(owner, answers, repository, now)).toBe(2);
    expect(await syncRailLedger(owner, answers, repository, now + 600_000)).toBe(0);
    expect((await repository.listLedger(owner, "2000-01-01T00:00:00.000Z")).map(({ source, kind, answer, ref, match }) => [source, kind, answer, ref, match])).toEqual(expect.arrayContaining([
      ["RAIL:Mail Copilot", "REVIEW_DECIDED", "approve", "Mail Copilot:mailevt:review0001", null], ["RAIL:Job Copilot", "ANSWERED", "answered", "Job Copilot:jobevt:answer0001", null]]));
    expect(answers).toHaveBeenLastCalledWith(owner, new Date(now + 600_000 - 24 * 3_600_000).toISOString());
  });
});

describe("Daily Nous errors 4/12: a one-time code typed as the answer of a card that asks for it", () => {
  it("scores the code as the affirmative option done, only on a code ask", () => {
    // 270d9406 (29/11): the AWS MFA card «Το έκανα» was answered with the 6 digits and scored MISS.
    const options = ["Το έκανα", "Not now", "Κάν' το εσύ", "Απέτυχε"];
    const aws = { question: "The AWS sign-in page asks for the MFA code from your phone's authenticator app. Open the page and type it?", options, recommended: "Το έκανα" };
    expect(cardTextMatched(aws, "731905")).toBe(true);
    expect(cardTextMatched({ ...aws, recommended: "Not now" }, "731905")).toBe(false);
    // Digits on a card that asks for no code (an amount, a year) stay a miss.
    expect(cardTextMatched({ ...aws, question: "Which amount do we claim?" }, "2400")).toBe(false);
  });
});

describe("plan clipboard:USQ6ktIIN_1D: a prediction on every rail answer, and the ledger file and decision-rules note written by Space", () => {
  it("predicts a rail answer from the rail and kind's earlier answers (5 or more, 80 %), never a question's bare \"answered\"", async () => {
    const repository = new InMemoryNousRepository();
    for (const n of [1, 2, 3, 4, 5]) await repository.appendLedger({ ownerUserId: owner, source: "RAIL:Marketing Copilot", kind: "POST_DECIDED", title: `Post ${n}`, predicted: null, answer: "approve", match: null, ref: `Marketing Copilot:mktevt:p${n}` });
    const answers = vi.fn(async () => [
      { source: "Marketing Copilot", id: "mktevt:p6", type: "POST_DECIDED", decision: "approve", title: "Post 6", at: "2026-11-03T10:00:00.000Z" },
      { source: "Marketing Copilot", id: "mktevt:p7", type: "POST_DECIDED", decision: "reject", title: "Post 7", at: "2026-11-03T10:01:00.000Z" },
      { source: "Mail Copilot", id: "mailevt:r1", type: "REVIEW_DECIDED", decision: "approve", title: "Reply", at: "2026-11-03T10:02:00.000Z" },
      { source: "Job Copilot", id: "jobevt:q1", type: "ANSWERED", decision: "answered", title: "You answered: 10260", at: "2026-11-03T10:03:00.000Z" }]);
    expect(await syncRailLedger(owner, answers, repository)).toBe(4);
    const rows = await repository.listLedger(owner, "2000-01-01T00:00:00.000Z");
    expect(Object.fromEntries(rows.filter((row) => !/Marketing Copilot:mktevt:p[1-5]$/.test(row.ref ?? "")).map((row) => [row.ref, [row.predicted, row.match]]))).toEqual({
      "Marketing Copilot:mktevt:p6": ["approve", true], "Marketing Copilot:mktevt:p7": ["approve", false],
      "Mail Copilot:mailevt:r1": [null, null], "Job Copilot:jobevt:q1": [null, null] });
  });

  it("appends each new ledger row to the file with its rule, and keeps the note's Space part to the kinds whose last answers agree", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nous-ledger-"));
    const file = join(dir, "decisions", "ledger.md");
    const rows: NousLedgerRow[] = [];
    const notes = new Map<string, string>([[DECISION_RULES_NOTE, "Nous's own rule: company facts come from memory."]]);
    const repo = {
      listLedger: async () => [...rows].reverse(),
      listNotes: async () => [...notes].map(([key, text]) => ({ key, text, updatedAt: "2026-11-03T00:00:00.000Z" })),
      setNote: vi.fn(async (_owner: string, key: string, text: string | null) => { if (text === null) notes.delete(key); else notes.set(key, text); })
    };
    const row = (at: string, extra: Partial<NousLedgerRow>): NousLedgerRow => ({ ownerUserId: owner, source: "NOUS_DECISION", kind: "EXTERNAL", title: "Send the offer",
      predicted: "APPROVE", answer: "APPROVED", match: true, ref: `nous_decision:${at}`, at, ...extra });
    const mirror = (now: string) => mirrorLedger(owner, repo, { file, timeZone: "Asia$1Jakarta", now: Date.parse(now) });
    rows.push(row("2026-11-03T09:00:00.000Z", {}));
    // The first run only marks where it starts: the rows before it are Nous's own lines.
    expect(await mirror("2026-11-03T09:30:00.000Z")).toBe(0);
    writeFileSync(file, "# Ledger\n3/11: 8 answers, 4 HIT.\n");
    rows.push(row("2026-11-03T10:00:00.000Z", { title: "Pay | renew" }), row("2026-11-03T10:00:00.000Z", { source: "ALLOWANCE", answer: "APPROVED: allowance maySend", predicted: null, match: null, ref: "nous_decision:allow" }),
      row("2026-11-03T10:05:00.000Z", { source: "NEEDS_YOU:NOUS", kind: "NOUS:QUESTION", title: "Ready now?", predicted: "Go now", answer: "Later today", match: false, ref: "notification:c1" }));
    expect(await mirror("2026-11-03T10:10:00.000Z")).toBe(3);
    const lines = readFileSync(file, "utf8").split("\n");
    expect(lines.slice(2, 5)).toEqual(["", "| When | Source kind | Title | Prediction | Answer | Match | Rule |", "|---|---|---|---|---|---|---|"]);
    expect(lines).toContain("| 2026-11-03 17:00 | NOUS_DECISION EXTERNAL | Pay \\| renew (nous_decision:2026-11-03T10:00:00.000Z) | APPROVE | APPROVED | HIT | rule: APPROVED (2 in a row) |");
    expect(lines).toContain("| 2026-11-03 17:00 | ALLOWANCE EXTERNAL | Send the offer (nous_decision:allow) | — | APPROVED: allowance maySend | — | — |");
    expect(lines).toContain("| 2026-11-03 17:05 | NEEDS_YOU:NOUS NOUS:QUESTION | Ready now? (notification:c1) | Go now | Later today | MISS | — |");
    expect(notes.get(DECISION_RULES_NOTE)).toBe("Nous's own rule: company facts come from memory.\n\nLearned from the operator's answers (Space rewrites this part from the decision ledger; "
      + "a kind leaves it when an answer differs):\n- NOUS_DECISION EXTERNAL: APPROVED (last 2 answers alike, latest 2026-11-03 17:00)\n(end of Space's part)");
    // Nothing new: no line, no note write. A different answer ends the rule; Nous's text after Space's part stays.
    repo.setNote.mockClear();
    expect(await mirror("2026-11-03T10:20:00.000Z")).toBe(0);
    expect(repo.setNote).not.toHaveBeenCalled();
    notes.set(DECISION_RULES_NOTE, `${notes.get(DECISION_RULES_NOTE)}\n\nNous added this later.`);
    rows.push(row("2026-11-03T11:00:00.000Z", { answer: "DECLINED: not this one", match: false }));
    expect(await mirror("2026-11-03T11:10:00.000Z")).toBe(1);
    expect(notes.get(DECISION_RULES_NOTE)).toBe("Nous's own rule: company facts come from memory.\n\nNous added this later.");
    expect(readFileSync(file, "utf8").trimEnd().split("\n").at(-1)).toBe("| 2026-11-03 18:00 | NOUS_DECISION EXTERNAL | Send the offer (nous_decision:2026-11-03T11:00:00.000Z) | APPROVE | DECLINED: not this one | MISS | — |");
    // Operator 12/12 (plan clipboard:wPbwNNNHg2q7 stage 4): a question back on a card is ASKS_BACK per source, never a HIT or a MISS, and two alike teach no rule.
    const asksBack = (minute: number, ref: string) => row(`2026-11-03T12:0${minute}:00.000Z`, { source: "ASKS_BACK:AGENT", kind: "AGENT:NEEDS_YOU", title: "Which colour?", predicted: "red", answer: "I need more information", match: null, ref });
    rows.push(asksBack(0, "notification:c2"), asksBack(1, "notification:c3"), row("2026-11-03T12:02:00.000Z", { source: "ASKS_BACK:MAIL_COPILOT", kind: "MAIL_COPILOT:QUESTION", title: "Reply to the bank?", predicted: null, answer: "What do you mean", match: null, ref: "notification:c4" }));
    expect(await mirror("2026-11-03T12:10:00.000Z")).toBe(3);
    expect(readFileSync(file, "utf8")).toContain("| 2026-11-03 19:01 | ASKS_BACK:AGENT AGENT:NEEDS_YOU | Which colour? (notification:c3) | red | I need more information | ASKS_BACK | — |");
    expect(notes.get(DECISION_RULES_NOTE)).not.toContain("ASKS_BACK");
    const { ledgerLines } = await import("../src/nous/daily-review.js");
    expect(ledgerLines(rows)).toEqual(["- 4 answers, 2 of 4 with a prediction went as predicted",
      '- Miss [NEEDS_YOU:NOUS] "Ready now?": predicted Go now, answered "Later today"', '- Miss [NOUS_DECISION] "Send the offer": predicted APPROVE, answered "DECLINED: not this one"',
      "- Asked back on a card that was not clear (ASKS_BACK, each a correction for its author): AGENT 2, MAIL_COPILOT 1"]);
  });
});
