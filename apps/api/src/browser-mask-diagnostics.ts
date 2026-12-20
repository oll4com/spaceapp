export type BrowserMaskFailureCode = "ISOLATED_WORLD_FAILED" | "MASK_EVALUATION_FAILED" | "MASK_SCRIPT_EXCEPTION" | "MASK_REJECTED" | "MASK_UNCONFIRMED";

export interface BrowserMaskEvaluation {
  result?: { value?: unknown };
  exceptionDetails?: unknown;
}

export class BrowserMaskCheckError extends Error {
  constructor(readonly code: BrowserMaskFailureCode) { super(code); }
}

// CDP exception text and result values can contain page secrets; only fixed codes leave the mask check.
export function assertBrowserMaskApplied(evaluation: BrowserMaskEvaluation | null | undefined): void {
  if (evaluation?.exceptionDetails != null) throw new BrowserMaskCheckError("MASK_SCRIPT_EXCEPTION");
  if (evaluation?.result?.value === true) return;
  throw new BrowserMaskCheckError(evaluation?.result?.value === false ? "MASK_REJECTED" : "MASK_UNCONFIRMED");
}
