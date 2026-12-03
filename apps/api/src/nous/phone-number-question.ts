export function asksPhoneNumber(text: string): boolean {
  const words = text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  // Using a handset for a test asks for an action; its stored contact number cannot answer it.
  return /\b(?:phone|mobile|telephone)[\s-]*(?:number\b|no\b\.?|#)/.test(words)
    || /\bnumber\s+(?:for|of)\s+(?:(?:your|the|my|our)\s+)?(?:phone|mobile|telephone)\b/.test(words)
    || /\b(?:what|which)\s+(?:phone|mobile|telephone)\b[^?!.;\n]*\b(?:enter|write|put|provide|form)\b/.test(words)
    || /\bwhat(?:'s| is)\s+(?:your|the|my|our)\s+(?:phone|mobile|telephone)\s*\??$/.test(words)
    || /αριθμ\p{L}*\s+(?:(?:του|της|το|των)\s+)?(?:τηλεφων|κινητ)\p{L}*/u.test(words)
    || /(?:ποιο|τι)\s+τηλεφωνο(?=\s|[?;]|$)/u.test(words);
}
