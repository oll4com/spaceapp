import { DESIGN_VARIANT_LABELS, type DesignRequest } from "@space/contracts";

/** What a request for more than one variant asks of the designer (stage 7); empty for one design. */
export function variantsNote(request: Pick<DesignRequest, "variants" | "chooser" | "question" | "answer">): string {
  const count = request.variants ?? 1;
  if (count < 2) return "";
  const chosen = request.chooser === "OPERATOR" && request.question && request.answer
    ? "When the answer names a variant, that is the operator's choice: make only that one in every format and deliver it. Otherwise: " : "";
  const labels = DESIGN_VARIANT_LABELS.slice(0, count).join(", ");
  return `${chosen}Make ${count} different directions in the first format only (another template, layout or colour combination of the kit, never one idea ${count} times), labelled ${labels}, on one shared picture unless the brief asks for different pictures. `
    + (request.chooser === "OPERATOR"
      ? "Then space_design_ask which one to finish, with options \"Variant A (artifact:<its artifactId>)\" and so on; the operator picks on a card and the request comes back here with the answer. "
      : "Then deliver them all: the requester chooses. ");
}
