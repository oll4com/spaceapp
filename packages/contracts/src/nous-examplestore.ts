import { z } from "zod";

export const UBX_GOAL_ID = "nous_goal:5b24ec0c03434f178ffb98ce";
export const UBX_PLAN_IDS = ["clipboard:g8S69Tp0HRwg", "clipboard:hwwjS72BEePh"] as const;
export const UBX_MONTHLY_TARGET_EUR = 100_000;
export const UBX_REFRESH_MS = 30_000;

const cell = z.union([z.string(), z.number().finite(), z.null()]);
export const exampleStoreSourceSchema = z.object({
  id: z.string().min(1), label: z.string().min(1),
  state: z.enum(["OK", "STALE", "UNREAD", "ERROR"]),
  observedAt: z.string().datetime({ offset: true }).nullable(),
  detail: z.string().nullable(),
  metrics: z.array(z.object({
    id: z.string().min(1), label: z.string().min(1), value: z.number().finite().nullable(),
    unit: z.enum(["COUNT", "EUR", "PERCENT"])
  }).strict()),
  tables: z.array(z.object({
    id: z.string().min(1), label: z.string().min(1),
    columns: z.array(z.object({ id: z.string().min(1), label: z.string().min(1) }).strict()),
    rows: z.array(z.object({ id: z.string().min(1), cells: z.record(z.string(), cell) }).strict())
  }).strict())
}).strict();

export const exampleStoreSnapshotSchema = z.object({
  schemaVersion: z.literal(1),
  generatedAt: z.string().datetime({ offset: true }),
  sources: z.array(exampleStoreSourceSchema)
}).strict();

export const exampleStoreReportSchema = exampleStoreSnapshotSchema.extend({
  refreshMs: z.literal(UBX_REFRESH_MS),
  goalId: z.literal(UBX_GOAL_ID),
  monthlyTargetEur: z.literal(UBX_MONTHLY_TARGET_EUR)
}).strict();

export type ExampleStoreSource = z.infer<typeof exampleStoreSourceSchema>;
export type ExampleStoreSnapshot = z.infer<typeof exampleStoreSnapshotSchema>;
export type ExampleStoreReport = z.infer<typeof exampleStoreReportSchema>;
