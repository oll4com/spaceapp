type LineTone = "error" | "success" | "step" | "result" | "input" | undefined;

export function lineTone(line: string): LineTone {
  if (/✗|✘|\b(?:error|failed|exception)\b/i.test(line)) return "error";
  if (/✓|✔|\b(?:passed|succeeded|success)\b/i.test(line)) return "success";
  if (/^\s*[●•⏺]/.test(line)) return "step";
  if (/^\s*[└⎿↳]/.test(line)) return "result";
  if (/^\s*[>❯›$]\s/.test(line)) return "input";
  return undefined;
}
