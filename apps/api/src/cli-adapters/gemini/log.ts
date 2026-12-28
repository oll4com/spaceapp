export function mapGeminiModelLabelToId(
  label: string | null | undefined,
  catalog?: Array<{ id: string; displayName: string }>
): string | null {
  if (!label) return null;
  const trimmed = label.trim();
  if (!trimmed) return null;

  if (catalog && catalog.length > 0) {
    const direct = catalog.find(
      (m) =>
        m.id.toLowerCase() === trimmed.toLowerCase() ||
        m.displayName.toLowerCase() === trimmed.toLowerCase()
    );
    if (direct) return direct.id;
  }

  // Common Antigravity / Gemini model mappings
  const lower = trimmed.toLowerCase();
  if (lower.includes("gemini 3.8 flash")) {
    if (lower.includes("high")) return "gemini-3.8-flash-high";
    if (lower.includes("low")) return "gemini-3.8-flash-low";
    return "gemini-3.8-flash-medium";
  }
  if (lower.includes("gemini 3.7 flash")) {
    if (lower.includes("high")) return "gemini-3.7-flash-high";
    if (lower.includes("low")) return "gemini-3.7-flash-low";
    return "gemini-3.7-flash-medium";
  }
  if (lower.includes("gemini 3.6 flash")) {
    if (lower.includes("high")) return "gemini-3.6-flash-high";
    if (lower.includes("low")) return "gemini-3.6-flash-low";
    return "gemini-3.6-flash-medium";
  }
  if (lower.includes("gemini 3.1 pro")) {
    if (lower.includes("low")) return "gemini-3.1-pro-low";
    return "gemini-3.1-pro-high";
  }
  if (lower.includes("claude opus 4.6")) return "claude-opus-4-6-thinking";
  if (lower.includes("claude sonnet 4.6")) return "claude-sonnet-4-6";
  if (lower.includes("gpt-oss 120b")) return "gpt-oss-120b-medium";

  // If already formatted like a model ID (allowing dots and hyphens)
  if (/^[a-z0-9]+([.-][a-z0-9]+)*$/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }

  return trimmed.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export function parseLogEvidence(logContent: string): { email: string | null; modelLabel: string | null } {
  let email: string | null = null;
  let modelLabel: string | null = null;

  if (logContent) {
    const emailMatches = [
      ...logContent.matchAll(
        /(?:email=([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})|authenticated successfully as ([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})|authenticated as ([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}))/g
      )
    ];
    if (emailMatches.length > 0) {
      const last = emailMatches[emailMatches.length - 1]!;
      email = last[1] || last[2] || last[3] || null;
    }

    const modelMatches = [
      ...logContent.matchAll(
        /(?:Propagating selected model override to backend: label="([^"]+)"|Resolving model ([^\n\r]+))/g
      )
    ];
    if (modelMatches.length > 0) {
      const last = modelMatches[modelMatches.length - 1]!;
      modelLabel = (last[1] || last[2] || "").trim() || null;
    }
  }

  return { email, modelLabel };
}
