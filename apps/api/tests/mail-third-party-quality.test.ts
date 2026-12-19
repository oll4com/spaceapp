import { describe, expect, it } from "vitest";
import { externalRecipients, thirdPartyMailIssue } from "../src/mail-copilot/third-party-quality.js";

const greek = "Καλησπέρα σας, σας στέλνουμε τα στοιχεία της συνδρομής μας όπως ζητήσατε.";
const english = "Hello, please find the details of our subscription as you requested.";
const mail = (to: string, subject: string, text: string) => ({ account: "ops@company.test", to: [to], subject, text });

describe("third-party mail quality (operator 18/12)", () => {
  it("counts only recipients outside the sending account", () => {
    expect(externalRecipients("ops@company.test", ["Team <team@company.test>", "support@microsoft.test"])).toEqual(["support@microsoft.test"]);
    expect(externalRecipients("me@gmail.com", ["friend@gmail.com", "me@gmail.com"])).toEqual(["friend@gmail.com"]);
  });

  it("refuses test or probe text to an external recipient, not to our own addresses", () => {
    expect(thirdPartyMailIssue(mail("support@microsoft.test", "probe", english))).toMatch(/test or probe/);
    expect(thirdPartyMailIssue(mail("support@microsoft.test", "Subscription", "This is a test message, please ignore."))).toMatch(/test or probe/);
    expect(thirdPartyMailIssue(mail("support@microsoft.test", "Θέμα", "Αυτό είναι ένα τεστ."))).toMatch(/test or probe/);
    expect(thirdPartyMailIssue(mail("team@company.test", "probe", "test"))).toBeNull();
    // A real mail that names tests is no probe.
    expect(thirdPartyMailIssue(mail("support@microsoft.test", "Test results for our quota request", english))).toBeNull();
  });

  it("refuses a reply in a language other than the thread's", () => {
    expect(thirdPartyMailIssue(mail("someone@example.test", "Re: quota", greek), english)).toMatch(/written in Greek/);
    expect(thirdPartyMailIssue(mail("someone@example.test", "Re: παραγγελία", english), greek)).toMatch(/answer in Greek/);
    expect(thirdPartyMailIssue(mail("someone@example.test", "Re: quota", english), english)).toBeNull();
    expect(thirdPartyMailIssue(mail("someone@example.test", "Re: παραγγελία", greek), greek)).toBeNull();
    // A mail too short to tell answers no language question, and the domain rule does not judge a reply.
    expect(thirdPartyMailIssue(mail("someone@example.test", "Re: παραγγελία", greek), "Πότε έρχεται;")).toBeNull();
  });

  it("refuses a new Greek mail to a non-Greek company domain unless the language check is off", () => {
    expect(thirdPartyMailIssue(mail("support@microsoft.test", "Συνδρομή", greek))).toMatch(/non-Greek company domain/);
    expect(thirdPartyMailIssue(mail("support@microsoft.test", "Συνδρομή", greek), null, false)).toBeNull();
    expect(thirdPartyMailIssue(mail("info@shop.gr", "Συνδρομή", greek))).toBeNull();
    expect(thirdPartyMailIssue(mail("someone@gmail.com", "Συνδρομή", greek))).toBeNull();
    expect(thirdPartyMailIssue(mail("support@microsoft.test", "Subscription", english))).toBeNull();
  });
});
