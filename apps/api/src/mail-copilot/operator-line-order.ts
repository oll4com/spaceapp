/** The words that name a recipient in the operator's line: the address, its domain, and the domain's name when it reads as one (civo.com → civo). */
export function recipientNames(address: string): string[] {
  const domain = address.toLowerCase().split("@")[1] ?? "";
  const labels = domain.split(".");
  const name = labels.length >= 2 ? labels[labels.length - 2]! : "";
  // A short label (co.uk, gr.com) names nothing on its own.
  return [address.toLowerCase(), domain, ...(name.length >= 4 ? [name] : [])].filter(Boolean);
}

/**
 * Operator 1/12 (CLI pane: «στειλε εμαιλσ την civo», then «γιατι να υπαρχει δευτερη εγγριση σε κατι που εγω σου ζητησα»): a mail a CLI pane
 * hands over goes out without a second approval when `lines` (operatorLinesSince: what the operator in person typed into that pane, within
 * OPERATOR_ORDER_MS and while they prompted it last) name every recipient. Anything else (a mail read in the inbox, a Nous prompt, an unnamed recipient) stays a review.
 */
export function operatorLineOrders(lines: string[], recipients: string[]): boolean {
  const said = lines.join("\n");
  if (recipients.length > 0 && lines.some(grantsPaneMail)) return true;
  const names = (word: string) => new RegExp(`(?<![\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(said);
  return Boolean(said) && recipients.length > 0 && recipients.every((address) => recipientNames(address).some(names));
}

/**
 * Operator 2/12 (CLI pane on plan clipboard:j-i8JuW2HMoy: «εγκριση για τα εμαιλ που στελνεις εσυ … αυτου του πλανου»): a line approving
 * mail in general approves every mail that pane hands over, any recipient, for the same OPERATOR_ORDER_MS window; a line that also stops sending does not.
 */
const MAIL_WORD = /e-?mail|εμαιλ|ιμεηλ|ημειλ|μ[εέ]ιλ|\bmails?\b/u;
const APPROVE_WORD = /εγκρισ|εγκρίσ|[εέ]γκρισ|[εέ]γγρισ|εγριση|εγκριν|εγκρίν|approv/u;
const STOP_WORD = /μη[νv]? (?:τα |το )?στ[εέ]λν|μη[νv]? (?:τα |το )?στε[ιί]λ|σταμ[αά]τ|don'?t send|do not send|stop send|no more mail/u;
export const grantsPaneMail = (line: string): boolean => {
  const said = line.toLowerCase();
  return MAIL_WORD.test(said) && APPROVE_WORD.test(said) && !STOP_WORD.test(said);
};

/**
 * Operator 17/12 («δεν θελω εγκρισεις στα εμαιλ, μονο αν εχω ζητησει για κατι συγκεκριμενο και αυτο προσωρινα»): a mail a CLI pane hands over
 * goes out at once unless one of the operator's fresh lines in that pane (same OPERATOR_ORDER_MS window) stops sending or asks to see it first.
 */
const HOLD_WORD = /πριν (?:το |τα )?(?:στειλ|στε[ιί]λ|φυγ)|να (?:το |τα )?δω|δε[ιί]ξ[εέ]? μου|θελω να (?:το |τα )?εγκρ[ιί]ν|θ[εέ]λω να (?:το |τα )?[εέ]γγρ[ιί]ν|before (?:you )?send|let me (?:see|review|approve)|review (?:it )?first|show me first/u;
export const holdsPaneMail = (lines: string[]): boolean => lines.some((line) => STOP_WORD.test(line.toLowerCase()) || HOLD_WORD.test(line.toLowerCase()));
