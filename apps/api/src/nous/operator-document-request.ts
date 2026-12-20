import { z } from "zod";
import type { needsYouDataOwnerSchema } from "@space/contracts";

export const operatorDocumentRequestSchema = z.object({
  availability: z.enum(["OPERATOR_ONLY", "AVAILABLE_TO_SPACE", "UNKNOWN"])
}).strict();

export interface OperatorDocumentItem {
  dataOwner?: z.infer<typeof needsYouDataOwnerSchema> | undefined;
  documentRequest?: z.infer<typeof operatorDocumentRequestSchema> | undefined;
}

// Ownership alone says nothing about whether Space can retrieve the document.
export const documentNeedsOperator = (item: OperatorDocumentItem): boolean =>
  item.dataOwner === "PERSONAL" && item.documentRequest?.availability === "OPERATOR_ONLY";
