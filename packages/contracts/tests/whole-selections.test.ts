import { describe, expect, it } from "vitest";
import {
  gatewayRequestLogFilterSchema, gitOperationSchema, inboxDoneAllInputSchema, jobApplyMailCheckResultSchema, jobApplyQueueAddSchema, mailCopilotPaneSettingsSchema, monitoringActionBeginSchema, securityActionBeginSchema
} from "../src/index";

const many = <T>(count: number, item: (index: number) => T) => Array.from({ length: count }, (_, index) => item(index));

// Plan clipboard:xCBrZwhCTzmC step 7: a button or a copilot sends everything it has; a count here refused the whole request.
describe("requests that carry a whole selection", () => {
  it("takes every changed file, posting, finding, alert and model", () => {
    expect(gitOperationSchema.parse({ bindingId: "b", expectedVersion: "v", paths: many(201, (i) => `src/${i}.ts`) }).paths).toHaveLength(201);
    expect(jobApplyQueueAddSchema.parse({ urls: many(200, (i) => `https://jobs.example/${i}`) }).urls).toHaveLength(200);
    const action = { kind: "SERVICE_RESTART", summary: "restart", commands: "systemctl restart x" };
    expect(securityActionBeginSchema.parse({ ...action, hostId: null, findingIds: many(51, (i) => `secfind:finding${i}`) }).findingIds).toHaveLength(51);
    expect(monitoringActionBeginSchema.parse({ ...action, target: "pve", alertIds: many(21, (i) => `monalert:alert${i}`) }).alertIds).toHaveLength(21);
    expect(gatewayRequestLogFilterSchema.parse({ models: many(254, (i) => `model-${i}`) }).models).toHaveLength(254);
    expect(inboxDoneAllInputSchema.parse({ ids: many(501, (i) => `inbox:${i}`) }).ids).toHaveLength(501);
  });

  it("takes every connected Google account", () => {
    const accounts = many(21, (i) => `someone${i}@example.invalid`);
    expect(mailCopilotPaneSettingsSchema.parse({ accounts, notifications: { mutedAccounts: accounts } }).notifications.mutedAccounts).toHaveLength(21);
    expect(jobApplyMailCheckResultSchema.parse({ checked: 0, confirmed: 0, unconfirmed: 0, unchecked: 0, accounts, accountErrors: [] }).accounts).toHaveLength(21);
  });
});
