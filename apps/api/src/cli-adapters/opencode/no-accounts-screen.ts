const NO_ACCOUNTS_LINE = /^Error:\s*(?:No accounts are available in Space Gateway\.?|no_accounts)$/i;

// A quoted error in the task or an earlier answer must not disable a healthy composer.
export function openCodeNoAccountsScreen(text: string): boolean {
  const lines = text.split("\n").map(line => line.trim().replace(/^[┃│▣■□]\s*/, "")).filter(Boolean);
  const error = lines.findLastIndex(line => NO_ACCOUNTS_LINE.test(line));
  if (error < 0) return false;
  return lines.slice(error + 1).every(line => /^(?:(?:Build|Plan)\s+·|shift\+tab\s+agents|ctrl\+p\s+commands|[›>]$|Ask anything$)/i.test(line));
}
