import { normalizeJobApplyKey, type JobApplicationFieldInput } from "@space/contracts";
import { z } from "zod";
import type { TextRead } from "../text-classifier.js";

const PERSONAL_QUESTION = "The text is a numbered list of form field labels from job applications, in any language. Give the numbers of the fields whose value identifies or reaches the person, or is a secret or a file: their name, email, phone, "
  + "address, the city or postal code they live in, birth date, identity or social security number, passport number, password, one-time or verification code, CAPTCHA, résumé, CV, cover letter or another upload. "
  + "A question about skills, experience, motivation, salary, notice period, work permit, commuting to an office, preferences, public profiles or how they heard of the job is not one.";

/** The fields whose answers refresh the answer bank: real answers to non-personal questions. Labels the model did not read stay out. */
export async function answerBankFields(read: TextRead | undefined, fields: JobApplicationFieldInput[]): Promise<Array<JobApplicationFieldInput & { value: string }>> {
  const asked = fields.filter((field): field is JobApplicationFieldInput & { value: string } => Boolean(field.value?.trim()) && field.fieldType !== "file" && normalizeJobApplyKey(field.label).length >= 4);
  if (!asked.length) return [];
  const answer = await read?.({ name: "personal_fields", question: PERSONAL_QUESTION, text: asked.map((field, index) => `${index + 1}. ${field.label}`).join("\n"), parse: z.object({ personal: z.array(z.number().int()) }),
    schema: { type: "object", additionalProperties: false, required: ["personal"], properties: { personal: { type: "array", items: { type: "integer" } } } } }).catch(() => null);
  return answer ? asked.filter((_, index) => !answer.personal.includes(index + 1)) : [];
}
