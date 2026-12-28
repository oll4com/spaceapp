// The CLIs and providers say a spent quota or a missing sign-in only as plain text, so the words are read here.
const QUOTA_NOTICE = /hit your (?:session|usage|weekly) limit|session limit|usage limit|quota|RESOURCE_EXHAUSTED|rate[ -]?limit|too many requests|\b429\b|credit balance|insufficient/i;

export const saysQuotaSpent = (text: string): boolean => QUOTA_NOTICE.test(text);

/** Provider notices (quota, login) arrive as plain text; they are not the model's answer. */
export function providerNoticeKind(text: string): "quota" | "error" | null {
  if (text.includes("{")) return null;
  if (saysQuotaSpent(text)) return "quota";
  if (/log ?in (?:is )?required|not logged in|authentication|unauthori[sz]ed|login required/i.test(text)) return "error";
  return null;
}

// The `quota` group, a lookahead anchored at the start (one scan), is set when quota appears anywhere, so quota wins over a sign-in word in the same output.
const EXIT_FAILURE = /^(?=[\s\S]*?(?<quota>RESOURCE_EXHAUSTED|quota|rate.?limit|\b429\b|no available tokens|insufficient balance))|unauthori[sz]ed|authentication fail|invalid api key/i;

/** What a CLI that exited non-zero did: some print the answer and then fail for terminal reasons, so the answer counts unless the output is a provider failure. */
export function cliExitOutcome(stdout: string, stderr: string): "ANSWER" | "QUOTA" | "FAILED" {
  const failure = EXIT_FAILURE.exec(stdout.trim() ? stdout : stderr);
  return failure ? failure.groups?.quota ? "QUOTA" : "FAILED" : stdout.trim() ? "ANSWER" : "FAILED";
}

/** The CLI container's refusal while another turn installs the CLI: it answers only in words. */
export const saysInstallRunning = (text: string): boolean => /installation is already running/.test(text);
