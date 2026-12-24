import type { SiteSignin } from "./site-signins.js";
import { dotIdSchema } from "./dots.js";
import { gatewaySharedCreditSchema } from "./gateway.js";
import { DOT_SCHEDULE_GRACE_MS, dotScheduleRecurrenceSchema, isValidTimeZone, nextDotScheduleRun } from "./dot-schedules.js";
import { agentRunLedgerSchema, agentRunEvaluationSchema, agentRunMeasuredUsageSchema, agentRunCostSchema } from "./agent-run-ledger.js";
import { autoRouteShadowSchema } from "./auto-routing.js";
import { taskAcceptanceSchema } from "./task-acceptance.js";
import { cliEgressRouteIds, cliVpnProfileIds } from "./cli-egress-catalog.js";
import { cliAdapterContractSchema } from "./cli-adapter.js";
import { z } from "zod";
import { planParkedSchema, planWaitsOnSchema } from "./plan-map.js";
import { roomMiniRouteSchema } from "./pane-catalog.js";
import { nousSettingsSchema } from "./nous.js";
import { brokerScopeSchema } from "./broker-scopes.js";
import { patchSchema } from "./partial-update.js";
import { historySettingsSchema } from "./history-period.js";
import { paneHibernateSettingsSchema } from "./pane-hibernate.js";
import { browserIdleSettingsSchema } from "./browser-idle.js";
import { agentLanguageSchema, uiLanguageSchema } from "./ui-language.js";
import { MAX_BROWSER_PANES_PER_ROOM, MAX_PANES_PER_ROOM, MAX_TABS_PER_BROWSER, MAX_ROOM_LIMIT, MAX_ROOMS } from "./room-names.js";
import { taskMetadataSchema } from "./task-metadata.js";
import { t3CodePaneMetadataSchema } from "./t3code.js";
import { jobApplyPaneMetadataSchema, jobCopilotAccountProfileIdSchema } from "./job-apply.js";
import { copilotLaunchSettingsSchema } from "./copilot.js";
import { mailCopilotPaneMetadataSchema } from "./mail-copilot.js";
import { marketingCopilotPaneMetadataSchema } from "./marketing-copilot.js";
import { freelanceCopilotPaneMetadataSchema, freelanceEgressRouteSchema } from "./freelance-copilot.js";
import { designColorPresetSchema, designPaneMetadataSchema } from "./design.js";
import { appStudioPaneMetadataSchema } from "./app-studio.js";
import { securityCopilotPaneMetadataSchema } from "./security-copilot.js";
import { monitoringCopilotPaneMetadataSchema } from "./monitoring-copilot.js";
import { engineerCopilotPaneMetadataSchema } from "./engineer-copilot.js";
import { videoPaneMetadataSchema } from "./video.js";
import { notificationSettingsSchema } from "./notifications.js";
import { appointmentHoursOf, appointmentHoursSchema, type AppointmentHours } from "./appointment-content.js";
import { traceparentSchema } from "./observability.js";
import { demoProjectIdSchema, demoVariantIdSchema } from "./demo-projects.js";
import { atLeastOneField, atLeastOneOf } from "./update-rules.js";
import { taskWorkflowSchema } from "./task-workflow.js";
import { noRepeatedValues } from "./array-rules.js";
import { toolIdMatchesAction } from "./tool-id-rules.js";
import { boundedJsonRecord, jsonFitsWithin } from "./record-rules.js";
import { noopExactlyWhenEmpty } from "./status-rules.js";
import { fieldOnlyWhen } from "./field-rules.js";
import { httpLinksOpenInNewTab, webUrlWithoutCredentials } from "./link-rules.js";
import { operatorRunNeedsActor } from "./run-rules.js";
import { deletionCountsAddUp } from "./deletion-rules.js";
import { nonBlankText } from "./text-rules.js";
import { planOnlyFields } from "./clipboard-rules.js";
import { maximizedAndMinimized } from "./pane-rules.js";

export const isoDateTimeSchema = z.string().datetime({ offset: true });
export const idSchema = z.string().min(8).max(128).regex(/^[a-zA-Z0-9._:-]+$/);
export const requestIdSchema = z.string().min(8).max(128);
export const codexThreadIdSchema = z.string().trim().uuid();

export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    details: z.unknown().optional(),
    requestId: requestIdSchema
  })
});

export const telegramConnectionStatusSchema = z.enum([
  "DISCONNECTED",
  "PAIRING",
  "CONNECTED",
  "DISABLED",
  "ERROR"
]);

export const telegramIntegrationStatusSchema = z
  .object({
    connectionStatus: telegramConnectionStatusSchema,
    isEnabled: z.boolean(),
    botUsername: z.string().min(1).max(64).regex(/^[A-Za-z0-9_]+$/).nullable(),
    chatDisplayName: z.string().min(1).max(160).nullable(),
    pairingId: idSchema.nullable(),
    pairingExpiresAt: isoDateTimeSchema.nullable(),
    pairedAt: isoDateTimeSchema.nullable(),
    enabledAt: isoDateTimeSchema.nullable(),
    disabledAt: isoDateTimeSchema.nullable(),
    lastTestedAt: isoDateTimeSchema.nullable(),
    lastDeliveredAt: isoDateTimeSchema.nullable(),
    errorCode: z.string().min(1).max(80).regex(/^[A-Z0-9_]+$/).nullable(),
    errorAt: isoDateTimeSchema.nullable(),
    updatedAt: isoDateTimeSchema
  })
  .strict();

export const createTelegramPairingInputSchema = z
  .object({
    botToken: z
      .string()
      .trim()
      .min(20)
      .max(256)
      .regex(/^\d{6,16}:[A-Za-z0-9_-]{20,240}$/)
  })
  .strict();

export const telegramPairingResponseSchema = z
  .object({
    integration: telegramIntegrationStatusSchema,
    pairing: z
      .object({
        id: idSchema,
        pairingUrl: z
          .string()
          .url()
          .regex(/^https:\/\/t\.me\/[A-Za-z0-9_]+\?start=[A-Za-z0-9_-]{1,64}$/),
        expiresAt: isoDateTimeSchema,
        statusCode: z.enum(["PAIRING_PENDING", "PAIRING_CONFIRMED"])
      })
      .strict()
  })
  .strict();

export const updateTelegramIntegrationInputSchema = z
  .object({
    isEnabled: z.boolean()
  })
  .strict();

export const paginationRequestSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  sortBy: z.string().min(1).max(64).optional(),
  sortOrder: z.enum(["asc", "desc"]).default("desc")
});

export const paginationSchema = z.object({
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1).max(100),
  totalItems: z.number().int().min(0),
  totalPages: z.number().int().min(0)
});

export const paginated = <T extends z.ZodType>(item: T) =>
  z.object({
    data: z.array(item),
    pagination: paginationSchema
  });

export const integrationStatusSchema = z.enum(["VERIFIED", "DISABLED", "ERROR"]);
export const paneModeSchema = z.enum(["CHAT", "CODE", "BROWSER", "REVIEW", "SWARM", "DESIGN", "TERMINAL", "YOUTUBE", "VNC", "HARNESS", "LIVE", "FILES", "DEMOS", "DATABASES", "T3CODE", "JOB_APPLY", "MAIL_COPILOT", "MARKETING_COPILOT", "FREELANCE_COPILOT", "APP_STUDIO", "VIDEO", "SECURITY_COPILOT", "MONITORING_COPILOT", "APPOINTMENTS", "ENGINEER_COPILOT"]);
export const paneStatusSchema = z.enum(["IDLE", "QUEUED", "RUNNING", "BLOCKED", "ERROR", "COMPLETE", "CLOSED"]);
export const paneTitleSourceSchema = z.enum(["auto", "manual", "ai"]);
export const paneCategoryColors = ["red", "orange", "yellow", "green", "cyan", "blue", "purple", "pink"] as const;
export const paneCategoryColorSchema = z.enum(paneCategoryColors).nullable();
export type PaneCategoryColor = z.infer<typeof paneCategoryColorSchema>;
export const paneColumnSpanSchema = z.number().int().min(1).max(4);
export const paneSplitSchema = z.object({
  parentId: idSchema.nullable(),
  direction: z.enum(["horizontal", "vertical"]).nullable(),
  size: z.number().min(5).max(95).nullable()
});
export const reasoningEffortSchema = z.enum(["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra", "persistent"]);
export const cliModelIdentifierSchema = z.string().trim().min(1).max(160).regex(/^[A-Za-z0-9@~][A-Za-z0-9._:/@+~-]*$/);
export const cliReasoningEffortSchema = z.string().trim().min(1).max(80).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
const agentModelConfigIdSchema = z.string().trim().min(1).max(260);
export const workflowStatusSchema = z.enum(["PENDING", "RUNNING", "PAUSED", "CANCELLED", "FAILED", "COMPLETED"]);
export const turnStatusSchema = z.enum(["QUEUED", "RUNNING", "BLOCKED", "FAILED", "COMPLETED", "CANCELLED"]);
export const artifactKindSchema = z.enum([
  "IMAGE",
  "SCREENSHOT",
  "DOM_SNAPSHOT",
  "CONSOLE_LOG",
  "NETWORK_LOG",
  "TRACE",
  "VIDEO", "AUDIO",
  "PATCH",
  "TRANSCRIPT",
  "EXPORT",
  "MCP_RESULT"
]);
export const eventTypeSchema = z.enum([
  "PLAN_EXECUTION_UPDATED",
  "ROOM_CREATED",
  "ROOM_DELETED",
  "PANE_CREATED",
  "PANE_UPDATED",
  "PANE_CLOSED",
  "TURN_STARTED",
  "TURN_DELTA",
  "TURN_COMPLETED",
  "TURN_FAILED",
  "APPROVAL_REQUESTED",
  "BROWSER_HANDOFF_REQUESTED",
  "ARTIFACT_CREATED",
  "CAPABILITY_STATUS_CHANGED",
  "MEMORY_SAVED",
  "SKILL_PROPOSED",
  "IMPORT_CANDIDATE_CREATED",
  "IMPORT_CANDIDATE_DECIDED",
  "SWARM_TASK_CREATED",
  "SWARM_TASK_UPDATED",
  "SWARM_LOCK_CLAIMED",
  "SWARM_LOCK_RELEASED",
  "SWARM_MESSAGE_POSTED",
  "SWARM_RECONCILED",
  "REVIEW_CHECK_RECORDED",
  "REVIEW_DIFF_RECORDED",
  "REVIEW_DECISION_CREATED",
  "ROOM_AGENT_UPDATED",
  "ROOM_WATCHDOG_ALERT",
  "JOB_APPLY_UPDATED",
  "MAIL_COPILOT_UPDATED",
  "MARKETING_COPILOT_UPDATED",
  "FREELANCE_COPILOT_UPDATED",
  "DESIGN_UPDATED",
  "APP_STUDIO_UPDATED",
  "VIDEO_UPDATED",
  "SECURITY_COPILOT_UPDATED",
  "MONITORING_COPILOT_UPDATED",
  "NOTIFICATION_CREATED",
  "NOTIFICATION_UPDATED",
  "NOUS_PANE_BOARD_UPDATED",
  // The Nous conversation or its status changed (operator 23/12): `{ownerUserId}` only, never stored; the stream is shared, so the draft's text never travels here.
  "NOUS_UPDATED",
  // The visit bar's test message (operator 13/12): `{ownerUserId, notificationId}` only, never stored or replayed.
  "NOUS_FOCUS_PREVIEW",
  // «Εισερχόμενα» v2: ids only ({threadId, ownerUserId}); the stream is shared, so clients read the Thread and the badge from /api/inbox.
  "INBOX_UPDATED",
  // A CLI pane's turn activity or model settings status changed (operator 18/12): `{paneId}` only, never stored; the pane re-reads its status.
  "CLI_PANE_STATUS_CHANGED",
  // A Space control command waits for the focused browser of this room (18/12): `{roomId}` only, never stored; that browser asks for it now.
  "CONTROL_CLIENT_COMMAND",
  // ADMIN switched Debug (CHECK3 18/12): no payload, never stored; every browser re-reads /api/app-diagnostics now.
  "APP_DIAGNOSTICS_CHANGED"
]);

export const roomKindSchema = z.enum(["WORKSPACE", "AGENT_PROOF", "CLI_RECOVERY"]);

export const roomSharePermissionSchema = z.enum(["VIEW", "COLLABORATE"]);

export const roomSchema = z.object({
  id: idSchema,
  name: z.string().min(1).max(120),
  description: z.string().max(1000).nullable(),
  projectPath: z.string().max(500).nullable().optional(),
  kind: roomKindSchema.default("WORKSPACE"),
  order: z.number().int().min(0).default(0),
  paneLayoutColumns: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).nullable().default(null),
  paneLayoutHeight: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).default(1),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  archivedAt: isoDateTimeSchema.nullable(),
  paneCap: z.number().int().min(1).max(16),
  traceId: requestIdSchema,
  ownerUserId: idSchema.nullable().optional(),
  /** The operator keeps Nous out of this room: Nous neither reads nor acts in it. */
  nousExcluded: z.boolean().optional(),
  /** The operator keeps this room for copilots: Nous opens no other pane in it. */
  copilotsOnly: z.boolean().optional(),
  /** Only on a room shared with the caller (MU-007: the web hides write controls of a VIEW share). */
  sharePermission: roomSharePermissionSchema.optional()
});

export const createRoomInputSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(1000).optional(),
  projectPath: z.string().trim().max(500).nullable().optional(),
  initialPaneCount: z.number().int().min(0).max(16).default(4),
  reason: z.string().trim().max(500).optional()
});

export const proofRoomPaneCountSchema = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(4)
]);

export const cliToggleRuntimeIds = [
  "cli:codex",
  "cli:claude",
  "cli:gemini",
  "cli:opencode",
  "cli:qwen",
  "cli:kimi",
  "cli:grok",
  "cli:deepseek",
  "cli:cursor",
  "cli:copilot",
  "cli:hermes",
  "cli:omp",
  "cli:qoder",
  "cli:muse",
  "cli:droid"
] as const;

export const cliToggleRuntimeIdSchema = z.enum(cliToggleRuntimeIds);

// CLI runtimes offered as native-chat providers (model picker). Codex uses its measured
// app-server route and OpenCode its own HTTP route (its launcher lists no models).
export const cliChatTurnDefaultRuntimeIds = [
  "cli:claude",
  "cli:gemini",
  "cli:qwen",
  "cli:kimi",
  "cli:grok",
  "cli:deepseek",
  "cli:cursor",
  "cli:copilot",
  "cli:hermes"
] as const;

// Fixed dev diagnostic fixtures; no caller-controlled pane modes or launch arguments.
export const warmMixedProofManifests = Object.freeze({
  WARM_MIXED_C: Object.freeze(["TERMINAL", "TERMINAL", "TERMINAL", "TERMINAL"] as const),
  WARM_MIXED_B: Object.freeze(["TERMINAL", "TERMINAL", "TERMINAL", "TERMINAL", "BROWSER"] as const),
  WARM_MIXED_P: Object.freeze(["TERMINAL", "TERMINAL", "TERMINAL", "TERMINAL", "MARKETING_COPILOT"] as const),
  WARM_MIXED_M: Object.freeze(["TERMINAL", "TERMINAL", "TERMINAL", "TERMINAL", "BROWSER", "MARKETING_COPILOT"] as const)
});
export type WarmMixedProofProfile = keyof typeof warmMixedProofManifests;
export const isWarmMixedProofProfile = (value: unknown): value is WarmMixedProofProfile =>
  typeof value === "string" && Object.hasOwn(warmMixedProofManifests, value);

export const proofRoomProfileSchema = z.enum(["STANDARD", "ACTIVE_AGENT_STRESS", "CLI_INPUT", "CLI_RENDER", "CLI_RENDER_AI", "WARM_CAPACITY", "WARM_MIXED_C", "WARM_MIXED_B", "WARM_MIXED_P", "WARM_MIXED_M"]);
export const cliRenderProofRuntimeSchema = z.enum(["CODEX", "GEMINI", "OPENCODE", "ALL"]);

export const createProofRoomInputSchema = z
  .object({
    profile: proofRoomProfileSchema.optional(),
    paneCount: z.number().int().min(0).max(16).default(1),
    runtimeId: cliToggleRuntimeIdSchema.optional(),
    renderRuntime: cliRenderProofRuntimeSchema.optional(),
    roomLabel: z.string().trim().min(1).max(80).optional()
  })
  .strict()
  .superRefine((input, context) => {
    if (isWarmMixedProofProfile(input.profile)) {
      if (input.paneCount !== warmMixedProofManifests[input.profile].length || input.runtimeId !== undefined || input.renderRuntime !== undefined || input.roomLabel !== undefined) {
        context.addIssue({code:"custom",message:"Mixed proof requires the exact fixed manifest without overrides."});
      }
      return;
    }
    if (input.profile === "WARM_CAPACITY") {
      if (input.paneCount !== 16 || input.runtimeId !== undefined || input.renderRuntime !== undefined) {
        context.addIssue({code:"custom",message:"Warm capacity requires exactly sixteen fixed synthetic Codex terminals."});
      }
      return;
    }
    if (input.profile === "CLI_RENDER") {
      if (input.paneCount !== (input.renderRuntime === "ALL" ? 3 : 1) || input.runtimeId !== undefined) {
        context.addIssue({code:"custom",message:"CLI render proof pane count must match its fixed runtime selection."});
      }
      return;
    }
    if (input.profile === "CLI_RENDER_AI") {
      if (input.paneCount !== 1 || input.runtimeId !== undefined || (input.renderRuntime !== undefined && input.renderRuntime !== "CODEX")) {
        context.addIssue({code:"custom",message:"CLI render AI proof requires one fixed Codex pane."});
      }
      return;
    }
    if (input.profile === "ACTIVE_AGENT_STRESS") {
      if (input.paneCount < 1 || input.paneCount > 6) {
        context.addIssue({
          code: "custom",
          path: ["paneCount"],
          message: "Active-agent stress proof rooms support 1 through 6 panes."
        });
      }
      return;
    }
    if (input.profile === "CLI_INPUT") {
      if (input.paneCount !== 1) {
        context.addIssue({
          code: "custom",
          path: ["paneCount"],
          message: "CLI input proof rooms require exactly one pane."
        });
      }
      if (!input.runtimeId) {
        context.addIssue({
          code: "custom",
          path: ["runtimeId"],
          message: "CLI input proof rooms require an allowlisted runtime."
        });
      }
      return;
    }
    if (input.runtimeId !== undefined || input.renderRuntime !== undefined) {
      context.addIssue({
        code: "custom",
        path: input.runtimeId !== undefined ? ["runtimeId"] : ["renderRuntime"],
        message: "Proof room runtime selection is invalid for this profile."
      });
    }
    if (![0, 1, 2, 4].includes(input.paneCount)) {
      context.addIssue({
        code: "custom",
        path: ["paneCount"],
        message: "Standard proof rooms support 0, 1, 2, or 4 panes."
      });
    }
  });

export const activeAgentTurnsInputSchema = z
  .object({
    paneIds: z
      .array(idSchema)
      .min(1)
      .max(6)
      .refine(...noRepeatedValues("Pane ids must be unique.")),
    cycle: z.number().int().min(0).max(3)
  })
  .strict();

export const activeAgentTurnsResponseSchema = z
  .object({
    roomId: idSchema,
    paneIds: z.array(idSchema).min(1).max(6),
    cycle: z.number().int().min(0).max(3),
    acceptedCount: z.number().int().min(1).max(6)
  })
  .strict();

export const proofRoomCliIdentitySchema = z
  .object({
    sessionId: idSchema,
    pid: z.number().int().positive(),
    generationId: z.string().uuid(),
    sampledAt: isoDateTimeSchema
  })
  .strict();

export const roomCliActivitySchema = z
  .object({
    roomId: idSchema,
    runningCliCount: z.number().int().min(0),
    paneCount: z.number().int().min(0).optional(),
    runtimeIds: z.array(z.string().trim().min(1).max(160)).optional(),
    /** Distinct modes of the room's open panes, for the Rooms dock's pane-type icons. */
    paneModes: z.array(paneModeSchema).optional()
  })
  .strict();

export const roomCliActivityResponseSchema = z
  .object({
    data: z.array(roomCliActivitySchema),
    sampledAt: isoDateTimeSchema
  })
  .strict();

export const updateRoomInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).optional(),
  projectPath: z.string().trim().max(500).nullable().optional(),
  nousExcluded: z.boolean().optional(),
  copilotsOnly: z.boolean().optional()
});

export const updatePaneLayoutInputSchema = z
  .object({
    paneLayoutColumns: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).nullable().optional(),
    paneLayoutHeight: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional()
  })
  .strict();

export const reorderRoomsInputSchema = z.object({
  roomIds: z
    .array(idSchema)
    .min(1)
    .max(500)
    .refine(...noRepeatedValues("Room ids must be unique."))
});

export const reorderPanesInputSchema = z.object({
  paneIds: z
    .array(idSchema)
    .min(1)
    .max(500)
    .refine(...noRepeatedValues("Pane ids must be unique."))
});

export const vncTargetSchema = z
  .object({
    presetId: z.string().trim().max(80).nullable().default(null),
    host: z.string().trim().min(1).max(253),
    port: z.number().int().min(1).max(65535),
    password: z.string().max(255).nullable().default(null)
  })
  .strict();
export type VncTarget = z.infer<typeof vncTargetSchema>;

export const vncPresetSchema = z
  .object({
    id: z.string().trim().min(1).max(80),
    name: z.string().trim().min(1).max(120),
    host: z.string().trim().min(1).max(253),
    port: z.number().int().min(1).max(65535)
  })
  .strict();
export type VncPreset = z.infer<typeof vncPresetSchema>;

export const vncPresetListResponseSchema = z
  .object({
    presets: z.array(vncPresetSchema)
  })
  .strict();
export type VncPresetListResponse = z.infer<typeof vncPresetListResponseSchema>;

export const paneSchema = z.object({
  id: idSchema,
  roomId: idSchema,
  title: z.string().min(1).max(120),
  titleSource: paneTitleSourceSchema.default("auto"),
  taskMetadata: taskMetadataSchema.nullable().optional(),
  t3CodeMetadata: t3CodePaneMetadataSchema.nullable().optional(),
  jobApplyMetadata: jobApplyPaneMetadataSchema.nullable().optional(),
  mailCopilotMetadata: mailCopilotPaneMetadataSchema.nullable().optional(),
  marketingCopilotMetadata: marketingCopilotPaneMetadataSchema.nullable().optional(),
  freelanceCopilotMetadata: freelanceCopilotPaneMetadataSchema.nullable().optional(),
  designMetadata: designPaneMetadataSchema.nullable().optional(),
  appStudioMetadata: appStudioPaneMetadataSchema.nullable().optional(),
  videoMetadata: videoPaneMetadataSchema.nullable().optional(),
  securityCopilotMetadata: securityCopilotPaneMetadataSchema.nullable().optional(),
  monitoringCopilotMetadata: monitoringCopilotPaneMetadataSchema.nullable().optional(),
  engineerCopilotMetadata: engineerCopilotPaneMetadataSchema.nullable().optional(),
  paneName: z.string().min(1).max(60).nullable().optional(),
  mode: paneModeSchema,
  status: paneStatusSchema,
  providerId: z.string().max(120).nullable(),
  modelId: z.string().max(160).nullable(),
  terminalRuntimeId: z.string().max(160).nullable().optional(),
  reasoningEffort: reasoningEffortSchema.default("medium"),
  cwd: z.string().max(500).nullable(),
  order: z.number().int().min(0),
  columnSpan: paneColumnSpanSchema,
  isMaximized: z.boolean(),
  isMinimized: z.boolean(),
  isClosed: z.boolean(),
  split: paneSplitSchema,
  categoryColor: paneCategoryColorSchema.default(null),
  vncTarget: vncTargetSchema.nullable().default(null),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema
});

export const proofRoomSchema = z
  .object({
    profile: proofRoomProfileSchema.optional(),
    runtimeId: cliToggleRuntimeIdSchema.optional(),
    renderRuntime: cliRenderProofRuntimeSchema.optional(),
    room: roomSchema,
    panes: z.array(paneSchema).max(16),
    sessionIds: z.array(idSchema).max(16)
  })
  .strict()
  .superRefine((value, context) => {
    if (value.room.kind !== "AGENT_PROOF") {
      context.addIssue({ code: "custom", path: ["room", "kind"], message: "Proof rooms must use AGENT_PROOF kind." });
    }
    if (isWarmMixedProofProfile(value.profile)) {
      const modes = warmMixedProofManifests[value.profile];
      const terminals = modes.filter(mode => mode !== "BROWSER").length;
      if (value.panes.length !== modes.length || value.sessionIds.length !== terminals || new Set(value.sessionIds).size !== terminals || value.runtimeId !== undefined || value.renderRuntime !== undefined || new Set(value.panes.map(pane => pane.id)).size !== modes.length || value.panes.some((pane,index) =>
        pane.roomId !== value.room.id || pane.mode !== modes[index] || pane.isClosed || pane.isMinimized ||
        pane.title !== `Mixed ${value.profile!.slice(-1)} ${index + 1}` ||
        pane.terminalRuntimeId !== (modes[index] === "BROWSER" ? null : "cli:codex") ||
        pane.cwd !== (modes[index] === "BROWSER" ? null : "/tmp"))) {
        context.addIssue({code:"custom",message:"Mixed proof pane/session manifest changed."});
      }
      return;
    }
    if (value.profile === "WARM_CAPACITY" && (value.panes.length !== 16 || value.sessionIds.length !== 16)) {
      context.addIssue({code:"custom",message:"Warm capacity requires sixteen owned panes and sessions."});
    }
    if (value.profile === "ACTIVE_AGENT_STRESS" && (value.panes.length < 1 || value.panes.length > 6)) {
      context.addIssue({ code: "custom", path: ["panes"], message: "Active-agent stress proof rooms support 1 through 6 panes." });
    } else if (value.profile === "CLI_INPUT" && value.panes.length !== 1) {
      context.addIssue({ code: "custom", path: ["panes"], message: "CLI input proof rooms require exactly one pane." });
    } else if (value.profile === "CLI_RENDER" && value.panes.length !== (value.renderRuntime === "ALL" ? 3 : 1)) {
      context.addIssue({ code: "custom", path: ["panes"], message: "CLI render proof pane count must match its runtime selection." });
    } else if (value.profile !== "ACTIVE_AGENT_STRESS" && value.profile !== "CLI_RENDER" && value.profile !== "WARM_CAPACITY" && ![0, 1, 2, 4].includes(value.panes.length)) {
      context.addIssue({ code: "custom", path: ["panes"], message: "Proof rooms support 0, 1, 2, or 4 panes." });
    }
    if (value.profile === "CLI_INPUT" && !value.runtimeId) {
      context.addIssue({ code: "custom", path: ["runtimeId"], message: "CLI input proof rooms require an allowlisted runtime." });
    } else if (value.profile !== "CLI_INPUT" && value.runtimeId !== undefined) {
      context.addIssue({ code: "custom", path: ["runtimeId"], message: "Proof room runtime is valid only for the CLI input profile." });
    }
    if (value.profile === "CLI_RENDER" && !value.renderRuntime) {
      context.addIssue({ code: "custom", path: ["renderRuntime"], message: "CLI render proof requires a fixed runtime selection." });
    } else if (value.profile !== "CLI_RENDER" && value.renderRuntime !== undefined) {
      context.addIssue({ code: "custom", path: ["renderRuntime"], message: "Render runtime is valid only for the CLI render profile." });
    }
    const renderRuntimeIds = value.renderRuntime === "ALL"
      ? ["cli:codex", "cli:gemini", "cli:opencode"]
      : value.renderRuntime
        ? [`cli:${value.renderRuntime.toLowerCase()}`]
        : [];
    const paneIds = new Set<string>();
    for (const [index, pane] of value.panes.entries()) {
      const expectedRuntimeId = value.profile === "CLI_INPUT" ? value.runtimeId : value.profile === "CLI_RENDER" ? renderRuntimeIds[index] : "cli:codex";
      if (pane.roomId !== value.room.id || pane.mode !== "TERMINAL" || pane.terminalRuntimeId !== expectedRuntimeId) {
        context.addIssue({ code: "custom", path: ["panes"], message: "Proof room panes must be independent terminals with the profile runtime." });
        break;
      }
      if (paneIds.has(pane.id)) {
        context.addIssue({ code: "custom", path: ["panes"], message: "Proof room pane ids must be unique." });
        break;
      }
      paneIds.add(pane.id);
    }
  });

export const createPaneInputSchema = z
  .object({
    roomId: idSchema,
    title: z.string().trim().min(1).max(120),
    paneName: z.string().trim().min(1).max(60).nullable().optional(),
    mode: paneModeSchema.default("CHAT"),
    providerId: z.string().trim().max(120).nullable().optional(),
    modelId: z.string().trim().max(160).nullable().optional(),
    terminalRuntimeId: z.string().trim().min(1).max(160).nullable().optional(),
    cwd: z.string().trim().max(500).nullable().optional(),
    vncTarget: vncTargetSchema.nullable().optional(),
    split: paneSplitSchema.optional(),
    categoryColor: paneCategoryColorSchema.optional()
  })
  .superRefine((input, context) => {
    // Copilot panes (Job, Mail, Marketing, Freelance), Design, App Studio and Video panes run their agent in a CLI session, so they carry a runtime too.
    if (input.terminalRuntimeId && !(input.mode === "CHAT" && input.terminalRuntimeId === "cli:codex") && input.mode !== "TERMINAL" && input.mode !== "JOB_APPLY" && input.mode !== "MAIL_COPILOT" && input.mode !== "MARKETING_COPILOT" && input.mode !== "FREELANCE_COPILOT" && input.mode !== "DESIGN" && input.mode !== "APP_STUDIO" && input.mode !== "VIDEO" && input.mode !== "SECURITY_COPILOT" && input.mode !== "MONITORING_COPILOT" && input.mode !== "ENGINEER_COPILOT") {
      context.addIssue({
        code: "custom",
        path: ["terminalRuntimeId"],
        message: "Terminal runtime selection requires TERMINAL, JOB_APPLY, MAIL_COPILOT, MARKETING_COPILOT, FREELANCE_COPILOT, DESIGN, APP_STUDIO, VIDEO, SECURITY_COPILOT, MONITORING_COPILOT or ENGINEER_COPILOT mode (or cli:codex on a CHAT pane: Codex light pane)."
      });
    }
    if (input.vncTarget && input.mode !== "VNC") {
      context.addIssue({
        code: "custom",
        path: ["vncTarget"],
        message: "VNC target configuration requires VNC mode."
      });
    }
  });

export const roomPaneBatchItemSchema = z.discriminatedUnion("mode", [
  z
    .object({
      mode: z.literal("TERMINAL"),
      terminalRuntimeId: z.string().trim().min(1).max(160),
      useWorktree: z.boolean().optional(),
      worktreeBranch: z.string().trim().max(160).optional()
    })
    .strict(),
  z
    .object({
      mode: z.literal("CHAT"),
      terminalRuntimeId: z.literal("cli:codex").optional() // Codex light pane
    })
    .strict(),
  z
    .object({
      mode: z.literal("VNC"),
      vncTarget: vncTargetSchema.optional()
    })
    .strict(),
  z.object({ mode: z.literal("BROWSER") }).strict(),
  z.object({ mode: z.literal("YOUTUBE") }).strict(),
  z
    .object({
      mode: z.literal("HARNESS")
    })
    .strict(),
  z.object({ mode: z.literal("LIVE") }).strict(),
  z.object({ mode: z.literal("FILES") }).strict(),
  z.object({ mode: z.literal("DATABASES") }).strict(),
  z.object({ mode: z.literal("APPOINTMENTS") }).strict(),
  z
    .object({
      mode: z.literal("DEMOS"),
      demoProjectId: demoProjectIdSchema.optional(),
      demoVariantId: demoVariantIdSchema.optional()
    })
    .strict(),
  z
    .object({
      mode: z.literal("T3CODE"),
      runtimeId: z.string().trim().max(160).optional(),
      sessionId: z.string().trim().max(160).optional(),
      useWorktree: z.boolean().optional()
    })
    .strict(),
  z
    .object({
      mode: z.literal("JOB_APPLY"),
      terminalRuntimeId: z.string().trim().min(1).max(160).optional(),
      /** The account that runtime's CLI starts on; kept in the pane's Job Copilot metadata. */
      accountProfileId: jobCopilotAccountProfileIdSchema.optional()
    })
    .strict(),
  z
    .object({
      mode: z.literal("MAIL_COPILOT"),
      terminalRuntimeId: z.string().trim().min(1).max(160).optional(),
      /** The account that runtime's CLI starts on; kept in the pane's Mail Copilot metadata. */
      accountProfileId: jobCopilotAccountProfileIdSchema.optional()
    })
    .strict(),
  z
    .object({
      mode: z.literal("MARKETING_COPILOT"),
      terminalRuntimeId: z.string().trim().min(1).max(160).optional(),
      /** The account that runtime's CLI starts on; the pane's CLI session keeps it. */
      accountProfileId: jobCopilotAccountProfileIdSchema.optional()
    })
    .strict(),
  z
    .object({
      mode: z.literal("FREELANCE_COPILOT"),
      terminalRuntimeId: z.string().trim().min(1).max(160).optional(),
      /** The account that runtime's CLI starts on; the pane's CLI session keeps it. */
      accountProfileId: jobCopilotAccountProfileIdSchema.optional()
    })
    .strict(),
  z
    .object({
      mode: z.literal("DESIGN"),
      terminalRuntimeId: z.string().trim().min(1).max(160).optional(),
      /** The account that runtime's CLI starts on; the pane's CLI session keeps it. */
      accountProfileId: jobCopilotAccountProfileIdSchema.optional()
    })
    .strict(),
  z
    .object({
      mode: z.literal("APP_STUDIO"),
      terminalRuntimeId: z.string().trim().min(1).max(160).optional(),
      /** The account that runtime's CLI starts on; the pane's CLI session keeps it. */
      accountProfileId: jobCopilotAccountProfileIdSchema.optional()
    })
    .strict(),
  z
    .object({
      mode: z.literal("VIDEO"),
      terminalRuntimeId: z.string().trim().min(1).max(160).optional(),
      /** The account that runtime's CLI starts on; the pane's CLI session keeps it. */
      accountProfileId: jobCopilotAccountProfileIdSchema.optional()
    })
    .strict(),
  z
    .object({
      mode: z.literal("SECURITY_COPILOT"),
      terminalRuntimeId: z.string().trim().min(1).max(160).optional(),
      /** The account that runtime's CLI starts on; the pane's CLI session keeps it. */
      accountProfileId: jobCopilotAccountProfileIdSchema.optional()
    })
    .strict(),
  z
    .object({
      mode: z.literal("MONITORING_COPILOT"),
      terminalRuntimeId: z.string().trim().min(1).max(160).optional(),
      /** The account that runtime's CLI starts on; the pane's CLI session keeps it. */
      accountProfileId: jobCopilotAccountProfileIdSchema.optional()
    })
    .strict(),
  z
    .object({
      mode: z.literal("ENGINEER_COPILOT"),
      terminalRuntimeId: z.string().trim().min(1).max(160).optional(),
      /** The account that runtime's CLI starts on; the pane's CLI session keeps it. */
      accountProfileId: jobCopilotAccountProfileIdSchema.optional()
    })
    .strict()
]);

export const createRoomPanesRequestSchema = z
  .object({
    panes: z.array(roomPaneBatchItemSchema).min(1).max(16),
    /** Typed once into each new agent CLI pane when it is ready (Best-of-N fan-out). */
    prompt: z.string().trim().min(1).max(20_000).optional()
  })
  .strict();

export const createRoomPanesInputSchema = z
  .object({
    roomId: idSchema,
    panes: z.array(roomPaneBatchItemSchema).min(1).max(16)
  })
  .strict();

export const roomPanesResultSchema = z.object({
  roomId: idSchema,
  data: z.array(paneSchema).min(1).max(16)
});

const persistedTranscriptTokenPattern = /\bsk-[A-Za-z0-9_-]{8,}\b/g;
const persistedTranscriptLabeledSecretPattern =
  // format: secret-redaction
  /\b(api[_-]?key|secret|token|password)\s*[:=]\s*([^\s,;]+)/gi;
// Space Control tokens (space-control-token.ts) are self-identifying: prefix.payload.sig in base64url. Redact them by
// shape so they vanish even when a CLI echoes the bare value or the SPACE_CONTROL_TOKEN= name (the _TOKEN= label has no
// \b before "token", so the labeled pattern above misses it). Codex, Claude Code and Oh My Pi all carry this token.
const persistedTranscriptControlTokenPattern = /\bspacecontrol\.v\d+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;

export function redactPersistedTranscriptContent(value: string): string {
  return value
    .replaceAll("\0", "")
    .replace(persistedTranscriptControlTokenPattern, "[REDACTED]")
    .replace(persistedTranscriptTokenPattern, "[REDACTED]")
    .replace(persistedTranscriptLabeledSecretPattern, (match, label: string, secretValue: string) =>
      secretValue === "[REDACTED]" ? match : `${label}:[REDACTED]`
    );
}

/** Business rule shared by the transcript content schemas: content is stored only already redacted (ARCH-002). */
const redactedBeforePersistence = [
  (value: string) => redactPersistedTranscriptContent(value) === value,
  "Transcript chunks must be redacted before persistence."
] as const;

const persistedTranscriptContentSchema = z
  .string()
  .max(32 * 1024)
  .refine(...redactedBeforePersistence);

const booleanQueryValueSchema = z
  .union([z.boolean(), z.enum(["true", "false"])])
  .default(false)
  .transform((value) => value === true || value === "true");

export const listPanesQuerySchema = z.object({
  roomId: idSchema,
  includeClosed: booleanQueryValueSchema
});

export const updatePaneInputSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    paneName: z.string().trim().min(1).max(60).nullable().optional(),
    titleSource: paneTitleSourceSchema.optional(),
    taskMetadata: taskMetadataSchema.nullable().optional(),
    mode: paneModeSchema.optional(),
    status: paneStatusSchema.optional(),
    providerId: z.string().trim().max(120).nullable().optional(),
    modelId: z.string().trim().max(160).nullable().optional(),
    terminalRuntimeId: z.string().trim().min(1).max(160).nullable().optional(),
    reasoningEffort: reasoningEffortSchema.optional(),
    cwd: z.string().trim().max(500).nullable().optional(),
    columnSpan: paneColumnSpanSchema.optional(),
    isMaximized: z.boolean().optional(),
    isMinimized: z.boolean().optional(),
    isClosed: z.boolean().optional(),
    split: paneSplitSchema.optional(),
    categoryColor: paneCategoryColorSchema.optional(),
    vncTarget: vncTargetSchema.nullable().optional()
  })
  .refine((input) => !maximizedAndMinimized(input), {
    message: "A pane cannot be maximized and minimized at the same time."
  });

export const movePaneInputSchema = z.object({
  targetRoomId: idSchema
});

export const movePaneResultSchema = z.object({
  sourcePane: paneSchema,
  targetPane: paneSchema,
  sourceRoomId: idSchema,
  targetRoomId: idSchema
});

export const roomPaneLayoutResultSchema = z.object({
  room: roomSchema,
  panes: z.array(paneSchema)
});

export const agentPaneSourceSchema = z.enum(["SPACE", "CODER"]);
export const agentPaneBindingStatusSchema = z.enum(["UNBOUND", "READY", "SYNCING", "RUNNING", "BLOCKED", "ERROR"]);
export const agentPaneRunStatusSchema = z.enum(["IDLE", "QUEUED", "RUNNING", "INTERRUPTING", "BLOCKED", "ERROR"]);
export const spaceAgentRunRecordStatusSchema = z.enum(["QUEUED", "RUNNING", "COMPLETED", "FAILED", "INTERRUPTED"]);
export const agentPaneMessageRoleSchema = z.enum(["user", "assistant", "system", "tool"]);
export const agentPaneMessageStatusSchema = z.enum(["PENDING", "RUNNING", "COMPLETED", "FAILED", "INTERRUPTED"]);
// Durable submission choices are distinct from runtime-reported evidence.
// Space Dots Stage 5: how much of an attached file the task could actually read.
export const attachmentCoverageSchema = z.object({
  status: z.enum(["FULL", "PARTIAL", "UNAVAILABLE"]),
  method: z.string().min(1).max(40),
  chars: z.number().int().min(0).nullable(),
  pages: z.number().int().min(0).nullable(),
  truncated: z.boolean(),
  reason: z.string().max(300).nullable()
}).strict();
export type AttachmentCoverage = z.infer<typeof attachmentCoverageSchema>;
export const agentRunAttachmentSchema = z.object({
  artifactId: idSchema,
  name: z.string().min(1).max(512),
  mimeType: z.string().min(1).max(120),
  byteSize: z.number().int().min(0).max(10_000_000_000),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  coverage: attachmentCoverageSchema.optional()
});

export const agentRunExecutionContextSchema = z.object({
  acceptance: taskAcceptanceSchema.optional(),
  traceId: idSchema,
  modelConfigId: z.string().min(1).max(500).nullable(),
  providerId: z.string().min(1).max(160).nullable(),
  providerName: z.string().min(1).max(160).nullable(),
  requestedModel: z.string().min(1).max(200).nullable(),
  requestedReasoning: z.string().min(1).max(80).nullable(),
  // Missing on older records means unknown; an empty array means no files submitted.
  attachments: z.array(agentRunAttachmentSchema).max(8).optional(),
  // Space Dots Stage 7: what the Auto policy would have chosen; recorded, never applied.
  autoRoute: autoRouteShadowSchema.optional()
});

export const agentPaneTaskRunSchema = z.object({
  dotId: dotIdSchema.nullable().optional(),
  runId: idSchema,
  status: spaceAgentRunRecordStatusSchema,
  createdAt: isoDateTimeSchema,
  startedAt: isoDateTimeSchema.nullable(),
  completedAt: isoDateTimeSchema.nullable(),
  execution: agentRunExecutionContextSchema.nullable(),
  runtimeModelAtStart: z.string().min(1).max(200).nullable(),
  threadId: z.string().min(1).max(200).nullable(),
  turnId: z.string().min(1).max(200).nullable(),
  ledger: agentRunLedgerSchema.nullable().optional(),
  // Retained for already-open clients; versioned measurements live in ledger.
  costStatus: z.literal("UNKNOWN"),
  evaluationStatus: z.literal("NOT_EVALUATED")
});

export const permissionModeSchema = z.enum(["ask_for_approval", "approve_for_me", "full_access"]);
export const collaborationModeSchema = z.enum(["default", "plan"]);
export const agentPaneSandboxSchema = z.enum(["workspace-write", "danger-full-access"]);
export const agentPaneApprovalPolicySchema = z.enum(["on-request", "never"]);
export const agentPaneReviewerSchema = z.enum(["user", "guardian_subagent"]);
export const agentPaneToolCategorySchema = z.enum(["memory", "skills", "mcp", "browser", "room", "chat"]);
export const agentPaneGoalStatusSchema = z.enum(["active", "paused", "blocked", "usage_limited", "budget_limited", "complete"]);

export const agentPanePermissionStateSchema = z.object({
  mode: permissionModeSchema.nullable().default(null),
  effectiveMode: permissionModeSchema,
  isInherited: z.boolean().default(true),
  sandbox: agentPaneSandboxSchema,
  approvalPolicy: agentPaneApprovalPolicySchema,
  reviewer: agentPaneReviewerSchema,
  statusReason: z.string().min(1).max(500)
});

export const agentPanePermissionOptionSchema = z.object({
  mode: permissionModeSchema,
  label: z.string().min(1).max(120),
  description: z.string().min(1).max(500),
  sandbox: agentPaneSandboxSchema,
  approvalPolicy: agentPaneApprovalPolicySchema,
  reviewer: agentPaneReviewerSchema,
  isAvailable: z.boolean().default(true),
  statusReason: z.string().min(1).max(500).nullable().default(null)
});

export const agentPaneGoalSchema = z.object({
  dotId: dotIdSchema.nullable().optional(),
  threadId: z.string().min(1).max(200),
  goalId: z.string().min(1).max(128),
  objective: z.string().min(1).max(4000),
  status: agentPaneGoalStatusSchema,
  tokenBudget: z.number().int().positive().nullable(),
  tokensUsed: z.number().int().min(0),
  timeUsedSeconds: z.number().int().min(0),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema
});

export const agentPaneGoalInputSchema = z.object({
  objective: z.string().trim().min(1).max(4000)
});

export const agentPaneBindingSchema = z.object({
  paneId: idSchema,
  source: agentPaneSourceSchema,
  sessionId: idSchema.nullable().default(null),
  coderChatId: z.string().min(1).max(200).nullable(),
  status: agentPaneBindingStatusSchema,
  title: z.string().min(1).max(120),
  selectedModelConfigId: agentModelConfigIdSchema.nullable(),
  selectedProviderName: z.string().min(1).max(160).nullable().default(null),
  selectedModelName: z.string().min(1).max(160).nullable().default(null),
  selectedReasoningKey: z.string().min(1).max(80).nullable().default(null),
  selectedToolIds: z.array(z.string().min(1).max(160)).max(50).nullable().default(null),
  lastSyncedAt: isoDateTimeSchema.nullable()
});

export const upsertAgentPaneBindingInputSchema = agentPaneBindingSchema;

export const updateAgentPaneBindingInputSchema = z
  .object({
    sessionId: idSchema.nullable().optional(),
    coderChatId: z.string().trim().min(1).max(200).nullable().optional(),
    status: agentPaneBindingStatusSchema.optional(),
    title: z.string().trim().min(1).max(120).optional(),
    selectedModelConfigId: agentModelConfigIdSchema.nullable().optional(),
    selectedProviderName: z.string().trim().min(1).max(160).nullable().optional(),
    selectedModelName: z.string().trim().min(1).max(160).nullable().optional(),
    selectedReasoningKey: z.string().trim().min(1).max(80).nullable().optional(),
    selectedToolIds: z.array(z.string().trim().min(1).max(160)).max(50).nullable().optional(),
    lastSyncedAt: isoDateTimeSchema.nullable().optional()
  })
  .refine(...atLeastOneField("Agent pane binding update must include at least one field."));

// Agent messages are whole (operator 31/10 «Βγάλε όλα τα όρια»: until then 50,000 characters).
export const agentPaneMessageSchema = z.object({
  id: z.string().min(1).max(200),
  role: agentPaneMessageRoleSchema,
  content: z.string(),
  status: agentPaneMessageStatusSchema,
  /** The request key of the run a user message started (dotFeedOrigin reads who started it). */
  clientRequestId: requestIdSchema.nullable().optional(),
  createdAt: isoDateTimeSchema.nullable()
});

export const roomAgentStatusSchema = z.enum(["IDLE", "QUEUED", "RUNNING", "PAUSED", "RECOVERING", "BLOCKED"]);
export const roomAgentMissionStatusSchema = z.enum(["QUEUED", "RUNNING", "PAUSED", "COMPLETED", "FAILED", "INTERRUPTED"]);
export const roomAgentRequestKindSchema = z.enum(["MISSION", "FOLLOW_UP"]);

export const roomAgentMissionSchema = z.object({
  dotId: dotIdSchema.nullable().optional(),
  id: idSchema,
  status: roomAgentMissionStatusSchema,
  currentPaneId: idSchema.nullable().default(null),
  queuedAt: isoDateTimeSchema,
  startedAt: isoDateTimeSchema.nullable().default(null),
  completedAt: isoDateTimeSchema.nullable().default(null),
  pausedAt: isoDateTimeSchema.nullable().default(null),
  totalPausedMs: z.number().int().min(0).default(0),
  lastProgressAt: isoDateTimeSchema.nullable().default(null),
  executionState: z.record(z.string(), z.unknown()).default({}),
  statusReason: z.string().min(1).max(1000)
});

export const roomAgentBindingSchema = z.object({
  roomId: idSchema,
  paneId: idSchema,
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema
});

export const roomAgentRequestRecordSchema = z.object({
  requestId: idSchema,
  roomId: idSchema,
  sessionId: idSchema,
  missionId: idSchema.nullable().default(null),
  requestKind: roomAgentRequestKindSchema.default("MISSION"),
  clientRequestId: requestIdSchema,
  promptMessageId: idSchema,
  responseMessageId: idSchema,
  requestFingerprint: z.string().regex(/^[a-f0-9]{64}$/).nullable().optional(),
  directAction: roomMiniRouteSchema.nullable().optional(),
  createdAt: isoDateTimeSchema
});

export const createRoomAgentRequestInputSchema = roomAgentRequestRecordSchema.omit({ createdAt: true });

export const roomAgentMissionRecordSchema = roomAgentMissionSchema.extend({
  requestId: idSchema,
  roomId: idSchema,
  sessionId: idSchema,
  workflowId: z.string().min(1).max(240),
  updatedAt: isoDateTimeSchema
});

export const createRoomAgentMissionInputSchema = roomAgentMissionRecordSchema.omit({
  queuedAt: true,
  startedAt: true,
  completedAt: true,
  updatedAt: true
});

export const updateRoomAgentMissionInputSchema = z
  .object({
    status: roomAgentMissionStatusSchema.optional(),
    currentPaneId: idSchema.nullable().optional(),
    statusReason: z.string().trim().min(1).max(1000).optional(),
    startedAt: isoDateTimeSchema.nullable().optional(),
    completedAt: isoDateTimeSchema.nullable().optional(),
    pausedAt: isoDateTimeSchema.nullable().optional(),
    totalPausedMs: z.number().int().min(0).optional(),
    lastProgressAt: isoDateTimeSchema.nullable().optional(),
    executionState: z.record(z.string(), z.unknown()).optional(),
    // Safe machine code of a failed mission (trace lookup); the first one recorded is kept.
    errorCode: z.string().trim().min(1).max(96).optional()
  })
  .refine(...atLeastOneField("Room agent mission update must include at least one field."));

export const roomAgentActionTypeSchema = z.enum([
  "CONTROL",
  "INSPECT",
  "ORCHESTRATE",
  "SEND",
  "INTERRUPT",
  "RESTART",
  "CREATE_PANE",
  "CLOSE_PANE",
  "REOPEN_PANE",
  "CATALOG", "FIND", "CONFIGURE_PANE", "LAYOUT", "CLI_COMMAND", "START", "RESUME", "OPEN_TYPES"
]);
export const roomAgentActionStatusSchema = z.enum(["QUEUED", "RUNNING", "COMPLETED", "FAILED", "BLOCKED"]);
export const roomAgentActionRecordSchema = z.object({
  actionId: idSchema,
  missionId: idSchema,
  roomId: idSchema,
  paneId: idSchema.nullable(),
  idempotencyKey: z.string().min(8).max(240),
  actionType: roomAgentActionTypeSchema,
  status: roomAgentActionStatusSchema,
  requestPayload: z.record(z.string(), z.unknown()),
  evidence: z.record(z.string(), z.unknown()),
  attemptCount: z.number().int().min(0).max(3),
  statusReason: z.string().min(1).max(1000),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  completedAt: isoDateTimeSchema.nullable()
});

export const createRoomAgentActionInputSchema = roomAgentActionRecordSchema.omit({
  createdAt: true,
  updatedAt: true,
  completedAt: true
});

export const updateRoomAgentActionInputSchema = z
  .object({
    paneId: idSchema.nullable().optional(),
    status: roomAgentActionStatusSchema.optional(),
    evidence: z.record(z.string(), z.unknown()).optional(),
    attemptCount: z.number().int().min(0).max(3).optional(),
    statusReason: z.string().trim().min(1).max(1000).optional(),
    completedAt: isoDateTimeSchema.nullable().optional()
  })
  .refine(...atLeastOneField("Room agent action update must include at least one field."));

export const roomAgentPlanStatusSchema = z.enum(["READY", "PAUSED_BY_ROOM_AGENT", "RUNNING", "COMPLETED"]);
export const roomAgentRoomPlanSchema = z.object({
  paneId: idSchema,
  paneTitle: z.string().min(1).max(500),
  sessionId: idSchema,
  threadId: z.string().min(1).max(200),
  status: roomAgentPlanStatusSchema,
  title: z.string().min(1).max(500),
  updatedAt: isoDateTimeSchema.nullable()
});
export const roomAgentRoomInventorySchema = z.object({
  totalPanes: z.number().int().min(0).max(64),
  plannedPanes: z.number().int().min(0).max(64),
  pendingPlans: z.number().int().min(0).max(64),
  readyPlans: z.number().int().min(0).max(64),
  pausedPlans: z.number().int().min(0).max(64),
  runningPlans: z.number().int().min(0).max(64),
  checkedAt: isoDateTimeSchema,
  plans: z.array(roomAgentRoomPlanSchema).max(64)
});

/** Space Control tools the Room Agent may call through room:control (space_screenshot returns images it cannot read). */
export const roomAgentControlTools = ["space_capabilities", "space_inspect", "space_execute", "space_operations", "space_schedules",
  "space_watches", "space_describe_pane_types", "space_debug", "space_list_mcp_tools", "space_test_mcp_tools"] as const;

/** Live activity of one open pane as the Room Agent sees it (fixed reasons only, never screen text). */
export const roomAgentPaneActivitySchema = z.enum(["WORKING", "WAITING", "DONE", "IDLE", "UNKNOWN", "NONE"]);

export const roomAgentPaneStripItemSchema = z.object({
  paneId: idSchema,
  paneName: z.string().max(60).nullable(),
  title: z.string().max(120),
  mode: paneModeSchema,
  runtimeId: z.string().max(160).nullable(),
  activity: roomAgentPaneActivitySchema,
  reason: z.string().max(80).nullable(),
  since: isoDateTimeSchema.nullable(),
  modelId: z.string().max(200).nullable(),
  taskTitle: z.string().max(120).nullable(),
  isMinimized: z.boolean()
});

/** What the room monitor saw happen in a pane, or OVERLAP: panes whose work collides; the Room Agent's activity feed. */
export const roomAgentEventKindSchema = z.enum(["FINISHED", "WAITING", "QUESTION", "ERROR", "USAGE_LIMIT", "SIGN_IN", "STUCK", "OVERLAP"]);
/** OPEN: new; HANDLED: the Room Agent acted; ESCALATED: needs the operator; RESOLVED: cleared by itself; ACKED: dismissed. */
export const roomAgentEventStatusSchema = z.enum(["OPEN", "HANDLED", "ESCALATED", "RESOLVED", "ACKED"]);
/** What `decision` says, typed: who ended the event. ESCALATED and CONTINUE_MISSED outlive the pane moving on; a RESOLVED event without one ended with the pane itself. */
export const roomAgentEventOutcomeSchema = z.enum(["ESCALATED", "CONTINUE_MISSED", "ROOM_DELETED", "NOUS", "SENT_TEXT", "COORDINATION_TEXT", "PANE_CONTINUED", "OPERATOR", "ROOM_AGENT", "AUTOPILOT", "GATEWAY"]);
export type RoomAgentEventOutcome = z.infer<typeof roomAgentEventOutcomeSchema>;
export const roomAgentEventSchema = z.object({
  eventId: idSchema,
  roomId: idSchema,
  paneId: idSchema.nullable(),
  paneName: z.string().max(60).nullable(),
  kind: roomAgentEventKindSchema,
  severity: z.enum(["INFO", "ATTENTION"]),
  title: z.string().min(1).max(200),
  detail: z.string().max(2000).nullable(),
  status: roomAgentEventStatusSchema,
  decision: z.string().max(2000).nullable(),
  outcome: roomAgentEventOutcomeSchema.nullish(),
  permissionPrompt: z.boolean().optional(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema
});

export const roomTaskModelUsageSchema = z.object({
  providerId: z.string().max(160).nullable(),
  modelId: z.string().min(1).max(160),
  reasoningEffort: z.string().max(80).nullable(),
  turnId: z.string().max(200).nullable(),
  startedAt: isoDateTimeSchema.nullable(),
  completedAt: isoDateTimeSchema.nullable(),
  source: z.enum(["NATIVE", "OBSERVED"])
});
export const roomTaskTimingSchema = z.object({
  startedAt: isoDateTimeSchema.nullable(),
  completedAt: isoDateTimeSchema.nullable(),
  durationMs: z.number().int().min(0).nullable(),
  source: z.enum(["NATIVE", "OBSERVED", "UNKNOWN"]),
  observedAt: isoDateTimeSchema
});
export type RoomTaskModelUsage = z.infer<typeof roomTaskModelUsageSchema>;
export type RoomTaskTiming = z.infer<typeof roomTaskTimingSchema>;

export const roomAgentTaskResultSchema = z.object({
  stepId: z.string().min(1).max(120),
  paneId: idSchema,
  label: z.string().min(1).max(160),
  state: z.enum(["RUNNING", "VERIFYING", "COMPLETED", "LOW_QUALITY", "BLOCKED", "INTERRUPTED"]),
  modelId: z.string().min(1).max(160).nullable(),
  reasoningEffort: reasoningEffortSchema.nullable(),
  qualityScore: z.number().min(0).max(100).nullable(),
  qualityUnavailableReason: z.string().min(1).max(500).nullable(),
  reliabilityScore: z.number().min(0).max(100),
  combinedScore: z.number().min(0).max(100).nullable(),
  rubric: z.object({
    correctness: z.number().min(0).max(100),
    completeness: z.number().min(0).max(100),
    instructionAdherence: z.number().min(0).max(100),
    evidence: z.number().min(0).max(100),
    clarity: z.number().min(0).max(100)
  }).nullable(),
  queueMs: z.number().int().min(0),
  firstResponseMs: z.number().int().min(0).nullable(),
  executionMs: z.number().int().min(0),
  totalMs: z.number().int().min(0),
  retries: z.number().int().min(0),
  recoveries: z.number().int().min(0),
  stalls: z.number().int().min(0),
  completedAt: isoDateTimeSchema.nullable(),
  startedAt: isoDateTimeSchema.nullable().optional(),
  timing: roomTaskTimingSchema.nullable().optional(),
  modelsUsed: z.array(roomTaskModelUsageSchema).max(256).optional(),
  verificationSummary: z.string().min(1).max(1000)
});

export const roomAgentTaskRunStatusSchema = z.enum(["QUEUED", "RUNNING", "VERIFYING", "COMPLETED", "LOW_QUALITY", "BLOCKED"]);
export const roomAgentTaskRunRecordSchema = roomAgentTaskResultSchema.extend({
  runId: idSchema,
  missionId: idSchema,
  roomId: idSchema,
  instruction: z.string().min(1).max(2000),
  status: roomAgentTaskRunStatusSchema,
  queuedAt: isoDateTimeSchema,
  startedAt: isoDateTimeSchema.nullable(),
  firstResponseAt: isoDateTimeSchema.nullable(),
  updatedAt: isoDateTimeSchema
});
export const upsertRoomAgentTaskRunInputSchema = roomAgentTaskRunRecordSchema.omit({ updatedAt: true }).extend({
  errorCode: z.string().trim().min(1).max(96).nullable().optional()
});

export const roomAgentMissionSummarySchema = z.object({
  totalTasks: z.number().int().min(0),
  /** Execution finished, including LOW_QUALITY results; not a success count. */
  completedTasks: z.number().int().min(0),
  /** Finished with a passing isolated quality evaluation. */
  verifiedTasks: z.number().int().min(0).optional(),
  lowQualityTasks: z.number().int().min(0).optional(),
  /** Finished, but no quality score exists (no readable result or evaluator unavailable). */
  unevaluatedTasks: z.number().int().min(0).optional(),
  blockedTasks: z.number().int().min(0),
  /** Percentage of tasks verified by a passing quality evaluation. */
  successRate: z.number().min(0).max(100),
  averageQuality: z.number().min(0).max(100).nullable(),
  minQuality: z.number().min(0).max(100).nullable(),
  maxQuality: z.number().min(0).max(100).nullable(),
  totalMs: z.number().int().min(0),
  averageFirstResponseMs: z.number().int().min(0).nullable(),
  peakConcurrency: z.number().int().min(0),
  retries: z.number().int().min(0),
  stalls: z.number().int().min(0)
});

export const roomAgentMissionSnapshotSchema = z.object({
  mission: roomAgentMissionSchema,
  objective: z.string().max(4000).nullable(),
  source: z.enum(["LIVE", "ROOM_AGENT"]),
  completionVerified: z.boolean(),
  actionCount: z.number().int().min(0),
  actionsTruncated: z.boolean(),
  actions: z.array(z.object({
    actionId: idSchema,
    actionType: roomAgentActionTypeSchema,
    status: roomAgentActionStatusSchema,
    statusReason: z.string().max(1000),
    paneId: idSchema.nullable(),
    attemptCount: z.number().int().min(0),
    controlOperationId: z.string().nullable(),
    updatedAt: isoDateTimeSchema
  })).max(200),
  stepCount: z.number().int().min(0),
  stepsTruncated: z.boolean(),
  steps: z.array(z.object({
    stepId: z.string().min(1).max(120),
    label: z.string().min(1).max(160),
    status: roomAgentTaskRunStatusSchema,
    paneId: idSchema,
    verificationSummary: z.string(),
    updatedAt: isoDateTimeSchema
  })).max(200)
});

/**
 * One row of the Room Agent conversation. CHAT: what the operator and the Room Agent said. TOOL: one tool the Room
 * Agent used in a turn, shown before that turn's answer. SYSTEM: what the room monitor saw and decided.
 * CONFIRMATION: an action that waits for the operator's yes.
 */
export const roomAgentTimelineKindSchema = z.enum(["CHAT", "TOOL", "SYSTEM", "CONFIRMATION"]);
export const roomAgentTimelineMessageSchema = agentPaneMessageSchema.extend({
  /** Missing means CHAT (sessions saved before the timeline). */
  kind: roomAgentTimelineKindSchema.optional(),
  meta: z.record(z.string(), z.unknown()).optional()
});

/** Live frames of the Room Agent's current turn (GET /api/rooms/:id/room-agent/stream); text is the whole answer so far. */
export const roomAgentStreamFrameSchema = z.object({
  phase: z.enum(["text", "tool", "done", "error"]),
  messageId: idSchema,
  requestId: z.string().min(1).max(200),
  text: z.string().max(50000).optional(),
  tool: z.object({
    rowId: idSchema,
    name: z.string().min(1).max(80),
    label: z.string().max(300),
    status: z.string().min(1).max(40)
  }).optional()
});

export const roomAgentSessionSchema = z.object({
  roomId: idSchema,
  paneId: idSchema.nullable(),
  sessionId: idSchema.nullable(),
  threadId: z.string().min(1).max(200).nullable(),
  status: roomAgentStatusSchema,
  statusReason: z.string().min(1).max(1000),
  providerId: z.string().min(1).max(120).nullable().optional(),
  modelId: z.string().min(1).max(120),
  reasoningEffort: z.string().min(1).max(30).nullable().optional(),
  messages: z.array(roomAgentTimelineMessageSchema),
  /** The answer the Room Agent is writing right now; its frames arrive on the room-agent stream. */
  activeTurn: z.object({ messageId: idSchema, requestId: z.string().min(1).max(200), startedAt: isoDateTimeSchema }).nullable().optional(),
  activeMission: roomAgentMissionSchema.nullable(),
  missionSnapshot: roomAgentMissionSnapshotSchema.nullable().optional(),
  queuedMissionCount: z.number().int().min(0),
  currentPaneId: idSchema.nullable(),
  activePaneIds: z.array(idSchema).max(64).default([]),
  progress: z.object({
    totalSteps: z.number().int().min(0).default(0),
    completedSteps: z.number().int().min(0).default(0),
    runningSteps: z.number().int().min(0).default(0),
    queuedSteps: z.number().int().min(0).default(0),
    blockedSteps: z.number().int().min(0).default(0),
    peakConcurrency: z.number().int().min(0).default(0),
    elapsedMs: z.number().int().min(0).default(0)
  }).default({
    totalSteps: 0,
    completedSteps: 0,
    runningSteps: 0,
    queuedSteps: 0,
    blockedSteps: 0,
    peakConcurrency: 0,
    elapsedMs: 0
  }),
  roomInventory: roomAgentRoomInventorySchema.optional(),
  /** Every open pane with its live activity, in room order. */
  paneStrip: z.array(roomAgentPaneStripItemSchema).max(64).optional(),
  /** Room monitor switch and its newest events, newest first. */
  monitor: z.object({ enabled: z.boolean(), autopilot: z.boolean().optional() }).optional(),
  events: z.array(roomAgentEventSchema).optional(),
  taskResults: z.array(roomAgentTaskResultSchema).max(64).optional(),
  missionSummary: roomAgentMissionSummarySchema.nullable().optional(),
  directCommand: z.object({
    requestId: requestIdSchema,
    status: z.enum(["COMPLETED", "FAILED", "CLIENT_PENDING", "REPLAYED"]),
    durationMs: z.number().nonnegative(),
    operationId: z.string().optional(),
    music: z.object({ action: z.enum(["PLAY", "PAUSE", "NEXT", "PREVIOUS"]), target: z.enum(["AUTO", "YOUTUBE"]) }).optional()
  }).optional(),
  capabilities: z.object({
    canSend: z.boolean(),
    canPause: z.boolean().default(false),
    canResume: z.boolean().default(false),
    canStop: z.boolean(),
    canClear: z.boolean().default(true)
  })
});

export const roomAgentMessageInputSchema = z.object({
  selectedBrowserPaneId: idSchema.optional(),
  content: z.string().trim().min(1).max(4000),
  clientRequestId: requestIdSchema
});

export const roomAgentStartMissionInputSchema = z.object({
  objective: z.string().trim().min(1).max(4000),
  clientRequestId: requestIdSchema
}).strict();

export const roomAgentStopInputSchema = z.object({
  reason: z.string().trim().min(1).max(500).default("Stopped by operator."),
  expectedMissionId: idSchema.optional()
}).strict();

const roomAgentControlReasonSchema = z.string().trim().min(1).max(500).optional();
export const roomAgentControlInputSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("PAUSE"), reason: roomAgentControlReasonSchema, expectedMissionId: idSchema.optional() }).strict(),
  z.object({ action: z.literal("RESUME"), expectedMissionId: idSchema.optional() }).strict(),
  z.object({ action: z.literal("STOP"), reason: roomAgentControlReasonSchema, expectedMissionId: idSchema.optional() }).strict()
]);

export const roomAgentVerificationEnvelopeSchema = z
  .object({
    version: z.literal(1),
    status: z.literal("VERIFIED"),
    summary: z.string().trim().min(1).max(1000)
  })
  .strict();

export const roomAgentOrchestrationStepSchema = z.object({
  stepId: z.string().trim().min(1).max(120).optional(),
  paneId: idSchema.optional(),
  paneKey: z.string().trim().min(1).max(120).optional(),
  label: z.string().trim().min(1).max(160).optional(),
  instruction: z.string().trim().min(1).max(2000),
  dependsOn: z.array(z.string().trim().min(1).max(120)).max(63).default([])
}).superRefine((step, context) => {
  if (Boolean(step.paneId) === Boolean(step.paneKey)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["paneId"],
      message: "Each room orchestration step must target exactly one paneId or paneKey."
    });
  }
});

export const roomAgentPreparedPaneSchema = z.object({
  paneKey: z.string().trim().min(1).max(120),
  title: z.string().trim().min(1).max(120),
  mode: z.enum(["TERMINAL", "CHAT"]),
  terminalRuntimeId: z.string().trim().min(1).max(160).nullable().optional(),
  modelId: z.string().trim().min(1).max(160).optional(),
  selectedModelConfigId: z.string().trim().min(1).max(240).optional(),
  reasoningEffort: reasoningEffortSchema.optional()
});

function validateRoomAgentOrchestrationGraph(
  steps: Array<z.infer<typeof roomAgentOrchestrationStepSchema>>,
  context: z.RefinementCtx
): void {
  const ids = steps.map((step, index) => step.stepId ?? `step-${index + 1}`);
  const known = new Set(ids);
  if (known.size !== ids.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["steps"], message: "Room orchestration step IDs must be unique." });
    return;
  }
  const dependencies = new Map(ids.map((id, index) => [id, steps[index]!.dependsOn]));
  for (let index = 0; index < steps.length; index += 1) {
    for (const dependency of steps[index]!.dependsOn) {
      if (!known.has(dependency)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["steps", index, "dependsOn"],
          message: `Unknown room orchestration dependency: ${dependency}.`
        });
      }
    }
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const hasCycle = (id: string): boolean => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    for (const dependency of dependencies.get(id) ?? []) {
      if (known.has(dependency) && hasCycle(dependency)) return true;
    }
    visiting.delete(id);
    visited.add(id);
    return false;
  };
  if (ids.some(hasCycle)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["steps"], message: "Room orchestration dependency graph contains a cycle." });
  }
}

export const spaceRoomToolIdSchema = z.enum([
  "room:control",
  "room:inspect",
  "room:orchestrate",
  "room:send",
  "room:interrupt",
  "room:restart",
  "room:create_pane",
  "room:close_pane",
  "room:reopen_pane",
  "room:catalog", "room:find", "room:configure_pane", "room:layout", "room:cli_command", "room:start", "room:resume", "room:open_types"
]);

const roomAgentInspectActionRequestSchema = z.object({
  toolId: z.literal("room:inspect"),
  action: z.object({ type: z.literal("inspect") })
});

const roomAgentOrchestrateActionRequestSchema = z.object({
  toolId: z.literal("room:orchestrate"),
  action: z.object({
    type: z.literal("orchestrate"),
    strategy: z.literal("AUTO_PARALLEL").default("AUTO_PARALLEL"),
    analysisSummary: z.string().trim().min(1).max(2000).optional(),
    preparePanes: z.array(roomAgentPreparedPaneSchema).max(15).default([]),
    steps: z.array(roomAgentOrchestrationStepSchema).min(1).max(64)
  }).superRefine((action, context) => {
    validateRoomAgentOrchestrationGraph(action.steps, context);
    const keys = action.preparePanes.map((pane) => pane.paneKey);
    if (new Set(keys).size !== keys.length) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["preparePanes"], message: "Prepared pane keys must be unique." });
    }
    const known = new Set(keys);
    for (const [index, step] of action.steps.entries()) {
      if (step.paneKey && !known.has(step.paneKey)) {
        context.addIssue({ code: z.ZodIssueCode.custom, path: ["steps", index, "paneKey"], message: `Unknown prepared pane key: ${step.paneKey}.` });
      }
    }
  })
});

const roomAgentSendActionRequestSchema = z.object({
  toolId: z.literal("room:send"),
  action: z.object({
    type: z.literal("send"),
    paneId: idSchema,
    input: z.string().trim().min(1).max(4000)
  })
});

const roomAgentInterruptActionRequestSchema = z.object({
  toolId: z.literal("room:interrupt"),
  action: z.object({
    type: z.literal("interrupt"),
    paneId: idSchema,
    reason: z.string().trim().min(1).max(500)
  })
});

const roomAgentRestartActionRequestSchema = z.object({
  toolId: z.literal("room:restart"),
  action: z.object({ type: z.literal("restart"), paneId: idSchema })
});

const roomAgentCreatePaneActionRequestSchema = z.object({
  toolId: z.literal("room:create_pane"),
  action: z.object({
    type: z.literal("create_pane"),
    title: z.string().trim().min(1).max(120),
    mode: paneModeSchema,
    terminalRuntimeId: z.string().trim().min(1).max(160).nullable().optional()
  })
});

const roomAgentClosePaneActionRequestSchema = z.object({
  toolId: z.literal("room:close_pane"),
  action: z.object({ type: z.literal("close_pane"), paneId: idSchema })
});

const roomAgentReopenPaneActionRequestSchema = z.object({
  toolId: z.literal("room:reopen_pane"),
  action: z.object({ type: z.literal("reopen_pane"), paneId: idSchema })
});

const roomAgentCatalogActionRequestSchema = z.object({
  toolId: z.literal("room:catalog"),
  action: z.object({ type: z.literal("catalog"), paneId: idSchema.optional(),
    section: z.enum(["STATE", "TASKS", "MODELS", "MODES", "COMMANDS"]).default("STATE"),
    query: z.string().trim().min(1).max(500).optional(), offset: z.number().int().min(0).max(10000).default(0),
    limit: z.number().int().min(1).max(50).default(20) })
});
const roomAgentFindActionRequestSchema = z.object({
  toolId: z.literal("room:find"),
  action: z.object({ type: z.literal("find"), query: z.string().trim().min(1).max(500), includeClosed: z.boolean().default(false) })
});
const roomAgentConfigurePaneActionRequestSchema = z.object({
  toolId: z.literal("room:configure_pane"),
  action: z.object({
    type: z.literal("configure_pane"), paneId: idSchema, expectedSessionId: idSchema,
    modelId: z.string().trim().min(1).max(160).optional(),
    selectedModelConfigId: z.string().trim().min(1).max(240).optional(),
    reasoningEffort: z.string().trim().min(1).max(80).optional(),
    nativeMode: z.string().trim().min(1).max(120).optional(),
    accountProfileId: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/).nullable().optional(),
    when: z.enum(["AFTER_TURN", "NOW"]).default("AFTER_TURN")
  }).refine((value) => value.modelId || value.nativeMode || value.selectedModelConfigId || value.reasoningEffort || value.accountProfileId !== undefined, "Choose a model, reasoning effort, native mode or account profile.")
});
const roomAgentLayoutActionRequestSchema = z.object({
  toolId: z.literal("room:layout"),
  action: z.object({
    type: z.literal("layout"), paneIds: reorderPanesInputSchema.shape.paneIds.optional(),
    paneLayoutColumns: updatePaneLayoutInputSchema.shape.paneLayoutColumns.optional(),
    paneId: idSchema.optional(), columnSpan: paneColumnSpanSchema.optional(),
    isMaximized: z.boolean().optional(), isMinimized: z.boolean().optional(), focus: z.boolean().optional()
  }).superRefine((value, context) => {
    if ((value.columnSpan !== undefined || value.isMaximized !== undefined || value.isMinimized !== undefined || value.focus) && !value.paneId) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "Pane layout changes require a paneId." });
    }
    if (maximizedAndMinimized(value)) context.addIssue({ code: z.ZodIssueCode.custom, message: "A pane cannot be minimized and maximized together." });
  })
});
const roomAgentCliCommandActionRequestSchema = z.object({
  toolId: z.literal("room:cli_command"),
  action: z.object({
    type: z.literal("cli_command"), paneId: idSchema, expectedSessionId: idSchema,
    // eslint-disable-next-line no-control-regex -- rejects control characters on purpose
    command: z.string().trim().min(2).max(2000).regex(/^\/[a-zA-Z][a-zA-Z0-9_-]*(?: [^\x00-\x1f\x7f]*)?$/).optional(),
    key: z.enum(["UP", "DOWN", "LEFT", "RIGHT", "ENTER", "ESCAPE", "TAB", "SHIFT_TAB"]).optional(),
    when: z.enum(["AFTER_TURN", "NOW"]).default("AFTER_TURN"),
    selection: z.string().trim().min(1).max(500).optional(),
    /** Text typed into the CLI's open question or approval prompt, e.g. "1", "y" or a short reply. */
    // eslint-disable-next-line no-control-regex -- rejects control characters on purpose
    answer: z.string().max(2000).regex(/^[^\x00-\x08\x0b-\x1f\x7f]*$/).optional(),
    /** Press Enter after the answer (default); numbered menus usually select on the digit alone, so pass false. */
    submit: z.boolean().optional(),
    /** promptFingerprint from the inspection the answer was decided on; a changed prompt is refused. */
    expectedPromptFingerprint: z.string().regex(/^[a-f0-9]{16}$/).optional()
  }).refine((value) => value.command || value.key || value.selection || value.answer !== undefined,
    "Provide a slash command, menu key, visible selection or prompt answer.")
});
const roomAgentStartActionRequestSchema = z.object({
  toolId: z.literal("room:start"), action: z.object({ type: z.literal("start"), paneId: idSchema })
});
const roomAgentResumeActionRequestSchema = z.object({
  toolId: z.literal("room:resume"), action: z.object({ type: z.literal("resume"), paneId: idSchema, taskId: z.string().trim().min(1).max(200).optional() })
});
const roomAgentOpenTypesActionRequestSchema = z.object({
  toolId: z.literal("room:open_types"),
  action: z.object({
    type: z.literal("open_types"),
    kinds: z.array(z.enum(["TERMINAL", "CHAT"])).min(1).max(2).default(["TERMINAL", "CHAT"]),
    runtimeIds: z.array(z.string().trim().min(1).max(160)).max(32).optional(),
    input: z.string().trim().min(1).max(2000).optional()
  })
});

export const spaceAgentRoomActionRequestSchema = z.discriminatedUnion("toolId", [
  z.object({toolId:z.literal("room:control"),action:z.object({type:z.literal("control"),tool:z.enum(roomAgentControlTools),arguments:z.record(z.string(),z.unknown())}).strict()}).strict(),
  roomAgentInspectActionRequestSchema,
  roomAgentOrchestrateActionRequestSchema,
  roomAgentSendActionRequestSchema,
  roomAgentInterruptActionRequestSchema,
  roomAgentRestartActionRequestSchema,
  roomAgentCreatePaneActionRequestSchema,
  roomAgentClosePaneActionRequestSchema,
  roomAgentReopenPaneActionRequestSchema,
  roomAgentCatalogActionRequestSchema, roomAgentFindActionRequestSchema,
  roomAgentConfigurePaneActionRequestSchema, roomAgentLayoutActionRequestSchema,
  roomAgentCliCommandActionRequestSchema, roomAgentStartActionRequestSchema,
  roomAgentResumeActionRequestSchema, roomAgentOpenTypesActionRequestSchema
]);

export const spaceAgentRoomActionEnvelopeSchema = z.object({
  version: z.literal(1),
  actions: z.array(spaceAgentRoomActionRequestSchema).min(1).max(3)
});

export const spaceAgentRoomActionBridgeRequestSchema = z.object({
  roomId: idSchema,
  missionId: idSchema,
  agentPaneId: idSchema,
  agentSessionId: idSchema,
  requestId: requestIdSchema.optional(),
  backgroundExecution: z.boolean().optional(),
  actionIndex: z.string().max(120).optional(),
  selectedToolIds: z.array(z.string().trim().min(1).max(160)).max(50),
  actions: z.array(spaceAgentRoomActionRequestSchema).min(1).max(3)
});

export const spaceAgentRoomActionBridgeResultSchema = z.object({
  request: spaceAgentRoomActionRequestSchema,
  status: z.enum(["BLOCKED", "EXECUTED", "FAILED"]),
  statusReason: z.string().min(1).max(1000),
  paneId: idSchema.nullable().default(null),
  missionId: idSchema.nullable().default(null),
  evidence: z.record(z.string(), z.unknown()).default({})
});

export const spaceAgentRoomActionBridgeResponseSchema = z.object({
  id: z.literal("space-agent-room-action-bridge"),
  results: z.array(spaceAgentRoomActionBridgeResultSchema).min(1).max(3)
});

export const agentPaneModelOptionSchema = z.object({
  id: agentModelConfigIdSchema,
  displayName: z.string().min(1).max(160),
  providerId: z.string().min(1).max(120).nullable().default(null),
  providerName: z.string().min(1).max(160).nullable(),
  model: z.string().min(1).max(160).nullable(),
  reasoningKey: z.string().min(1).max(80).nullable().default(null),
  reasoningLabel: z.string().min(1).max(160).nullable().default(null),
  isDefault: z.boolean().default(false)
});

export const codexModelCatalogOptionSchema = z.object({
  id: cliModelIdentifierSchema,
  displayName: z.string().min(1).max(160),
  description: z.string().trim().max(500).optional(),
  isDefault: z.boolean().default(false),
  defaultReasoningEffort: cliReasoningEffortSchema,
  supportedReasoningEfforts: z.array(cliReasoningEffortSchema).max(20),
  reasoningOptions: z.array(z.object({
    reasoningEffort: cliReasoningEffortSchema,
    description: z.string().trim().max(500).optional()
  })).max(20).optional()
});

export const agentPaneModelProviderSchema = z.object({
  providerId: z.string().min(1).max(120),
  providerName: z.string().min(1).max(160),
  configIdPrefix: z.string().min(1).max(160),
  isCurrent: z.boolean().default(false),
  // Offered but not selectable right now (its catalog failed): shown so the Chat pane
  // explains why it moved off this provider, and restored automatically once it works.
  isInactive: z.boolean().default(false),
  statusReason: z.string().trim().max(500).nullable().default(null),
  models: z.array(codexModelCatalogOptionSchema).max(4000)
});

export const agentPaneToolOptionSchema = z.object({
  id: z.string().min(1).max(160),
  displayName: z.string().min(1).max(160),
  description: z.string().max(500).default(""),
  category: agentPaneToolCategorySchema.default("mcp"),
  slug: z.string().min(1).max(160).nullable(),
  availability: z.enum(["force_on", "default_on", "default_off"]).nullable(),
  authType: z.string().min(1).max(80).nullable(),
  authConnected: z.boolean(),
  enabled: z.boolean(),
  isAvailable: z.boolean().default(true),
  statusReason: z.string().min(1).max(500).nullable().default(null),
  isForceOn: z.boolean()
});

export const agentPaneCapabilitiesSchema = z.object({
  canSend: z.boolean(),
  canInterrupt: z.boolean(),
  canSelectModel: z.boolean(),
  canSelectTools: z.boolean().default(false),
  supportsTools: z.boolean()
});

export const agentPaneHistoryItemSchema = z.object({
  paneId: idSchema.nullable(),
  roomId: idSchema.nullable(),
  source: agentPaneSourceSchema,
  sessionId: idSchema.nullable().default(null),
  coderChatId: z.string().min(1).max(200).nullable().default(null),
  status: agentPaneBindingStatusSchema,
  title: z.string().min(1).max(160),
  selectedModelConfigId: agentModelConfigIdSchema.nullable(),
  selectedProviderName: z.string().min(1).max(160).nullable(),
  selectedModelName: z.string().min(1).max(160).nullable(),
  selectedReasoningKey: z.string().min(1).max(80).nullable(),
  selectedToolIds: z.array(z.string().min(1).max(160)).max(50).nullable().default(null),
  lastSyncedAt: isoDateTimeSchema.nullable(),
  paneTitle: z.string().min(1).max(120).nullable(),
  paneIsClosed: z.boolean(),
  updatedAt: isoDateTimeSchema.nullable()
});

export const agentPaneStoredSessionSchema = z.object({
  paneId: idSchema,
  roomId: idSchema,
  source: agentPaneSourceSchema,
  sessionId: idSchema.nullable().default(null),
  coderChatId: z.string().min(1).max(200),
  status: agentPaneBindingStatusSchema,
  title: z.string().min(1).max(160),
  selectedModelConfigId: agentModelConfigIdSchema.nullable(),
  selectedProviderName: z.string().min(1).max(160).nullable(),
  selectedModelName: z.string().min(1).max(160).nullable(),
  selectedReasoningKey: z.string().min(1).max(80).nullable(),
  selectedToolIds: z.array(z.string().min(1).max(160)).max(50).nullable().default(null),
  lastSyncedAt: isoDateTimeSchema.nullable(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema
});

export const upsertAgentPaneStoredSessionInputSchema = agentPaneStoredSessionSchema
  .omit({
    createdAt: true,
    updatedAt: true
  })
  .extend({
    lastSyncedAt: isoDateTimeSchema.nullable().optional()
  });

export const agentPaneSessionSchema = z.object({
  runtimeState: z.enum(["AVAILABLE", "UNAVAILABLE", "UNKNOWN"]).optional(),
  pendingRequest: z.object({ kind: z.enum(["APPROVAL", "INPUT"]) }).nullable().optional(),
  dotId: dotIdSchema.nullable().optional(),
  latestRun: agentPaneTaskRunSchema.nullable().optional(),
  binding: agentPaneBindingSchema,
  threadId: z.string().min(1).max(200).nullable().default(null),
  messages: z.array(agentPaneMessageSchema),
  runStatus: agentPaneRunStatusSchema,
  statusReason: z.string().min(1).max(1000),
  modelOptions: z.array(agentPaneModelOptionSchema).max(4000),
  modelCatalog: z.array(codexModelCatalogOptionSchema).max(4000).default([]),
  modelProviders: z.array(agentPaneModelProviderSchema).max(24).default([]),
  selectedModelConfigId: agentModelConfigIdSchema.nullable(),
  toolOptions: z.array(agentPaneToolOptionSchema).max(100).default([]),
  selectedToolIds: z.array(z.string().min(1).max(160)).max(50).default([]),
  permissionMode: permissionModeSchema.nullable().default(null),
  collaborationMode: collaborationModeSchema.default("default"),
  permissionState: agentPanePermissionStateSchema.default({
    mode: null,
    effectiveMode: "full_access",
    isInherited: true,
    sandbox: "danger-full-access",
    approvalPolicy: "never",
    reviewer: "user",
    statusReason: "Inherited runtime default."
  }),
  permissionOptions: z.array(agentPanePermissionOptionSchema).max(3).default([]),
  goal: agentPaneGoalSchema.nullable().default(null),
  history: z.array(agentPaneHistoryItemSchema).max(100).default([]),
  capabilities: agentPaneCapabilitiesSchema
});

export const createAgentPaneSessionInputSchema = z
  .object({
    dotId: dotIdSchema.optional(),
    title: z.string().trim().min(1).max(120).optional(),
    sessionId: idSchema.nullable().optional(),
    threadId: z.string().trim().min(1).max(200).nullable().optional(),
    coderChatId: z.string().trim().min(1).max(200).nullable().optional(),
    selectedModelConfigId: agentModelConfigIdSchema.nullable().optional(),
    selectedToolIds: z.array(z.string().trim().min(1).max(160)).max(50).nullable().optional()
  })
  .default({});

export const turnArtifactMaxCount = 8;

export const agentPaneSendMessageInputSchema = z
  .object({
    dotId: dotIdSchema.optional(),
    sessionId: idSchema.optional(),
    acceptance: taskAcceptanceSchema.optional(),
    clientRequestId: requestIdSchema.optional(),
    content: z.string().trim().max(4000).default(""),
    selectedModelConfigId: agentModelConfigIdSchema.optional(),
    selectedToolIds: z.array(z.string().trim().min(1).max(160)).max(50).optional(),
    artifactIds: z.array(idSchema).max(turnArtifactMaxCount).optional()
  })
  .refine((input) => input.content.length > 0 || Boolean(input.artifactIds?.length), {
    message: "Agent pane messages require text or at least one artifact.",
    path: ["content"]
  });

export const agentPaneInterruptInputSchema = z.object({
  reason: z.string().trim().min(1).max(500).optional()
});

export const agentPaneSettingsInputSchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    selectedModelConfigId: agentModelConfigIdSchema.nullable().optional(),
    selectedToolIds: z.array(z.string().trim().min(1).max(160)).max(50).nullable().optional(),
    permissionMode: permissionModeSchema.nullable().optional(),
    collaborationMode: collaborationModeSchema.optional(),
    fullAccessConfirmed: z.boolean().default(false)
  })
  .refine(...atLeastOneOf(["title", "selectedModelConfigId", "selectedToolIds", "permissionMode", "collaborationMode"], "Agent pane settings update must include at least one field."));

export const agentRuntimeCapabilitySchema = z.enum(["WEB_CHAT", "CLI"]);
export const agentRuntimeStatusSchema = z.enum(["ENABLED", "NOT_CONNECTED", "DISABLED", "ERROR"]);
export const agentRuntimeAdapterStatusSchema = z.enum(["ENABLED", "DISABLED", "ERROR"]);
export const agentRuntimeAuthModeSchema = z.enum(["NONE", "BROWSER_OAUTH", "DEVICE_CODE", "MANAGED", "API_KEY"]);
export const agentRuntimeAuthStateSchema = z.enum(["READY", "LOGIN_REQUIRED", "SETUP_REQUIRED", "UNAVAILABLE"]);
export const paneCliSessionStatusSchema = z.enum(["IDLE", "RUNNING", "INTERRUPTING", "EXITED", "ERROR"]);
export const paneCliSessionLaunchModeSchema = z.enum(["FRESH", "RESUME"]);
export const paneCliSessionPurposeSchema = z.enum(["NORMAL", "LOGIN"]);
export const paneCliTranscriptStreamSchema = z.enum(["stdin", "stdout", "stderr", "system"]);
export const paneCliCodexThreadOwnershipSourceSchema = z.enum(["AUTO", "HISTORY_TRANSFER", "MIGRATION"]);
export const paneCliClientModeSchema = z.enum(["INTERACTIVE", "OBSERVER"]);
export const paneCliTerminalControlStateSchema = z.enum(["CONTROLLER", "HELD_BY_OTHER", "AVAILABLE", "OBSERVER"]);
export const paneCliTerminalControlLeaseStatusSchema = z.enum(["ACTIVE", "RELEASED", "EXPIRED", "REVOKED"]);
export const paneCliTerminalControlRevocationReasonSchema = z.enum([
  "TAKEN_OVER",
  "RELEASED",
  "EXPIRED",
  "SESSION_ENDED"
]);
export const paneCliProofScopeSchema = z.literal("READ_ONLY");
export const appDiagnosticsAutomationScopeSchema = z.literal("APP_DIAGNOSTICS");
export const browserViewportDimensionsSchema = z.object({
  width: z.number().int().min(240).max(2560),
  height: z.number().int().min(180).max(1600)
}).strict();
export type BrowserViewportDimensions = z.infer<typeof browserViewportDimensionsSchema>;

export const browserSessionViewportSchema = z.enum(["mobile", "tablet", "desktop", "wide"]);
export const browserSessionStatusSchema = z.enum(["STARTING", "READY", "NAVIGATING", "ERROR", "CLOSED"]);
export const browserStreamModeSchema = z.enum(["AUTO", "SILENT", "PREVIEW", "INTERACTIVE", "REALTIME"]);
export const browserResolvedStreamModeSchema = z.enum(["SILENT", "PREVIEW", "INTERACTIVE", "REALTIME"]);
export const browserRuntimeStateSchema = z.enum(["STARTING", "READY", "DEGRADED", "STOPPED", "ERROR"]);
export const browserCapacityStateSchema = z.enum(["AVAILABLE", "QUEUED", "LIMITED"]);
export const browserControlStateSchema = z.enum(["UNCONTROLLED", "AGENT", "OPERATOR"]);

export const browserRuntimeInputSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("KEY"),
    leaseId: idSchema,
    eventType: z.enum(["keyDown", "keyUp", "rawKeyDown", "char"]),
    key: z.string().min(1).max(120),
    code: z.string().max(120).optional(),
    text: z.string().max(4000).optional(),
    modifiers: z.number().int().min(0).max(15).optional()
  }),
  z.object({
    type: z.literal("POINTER"),
    leaseId: idSchema,
    eventType: z.enum(["mouseMoved", "mousePressed", "mouseReleased", "mouseWheel"]),
    x: z.number().min(0).max(10000),
    y: z.number().min(0).max(10000),
    button: z.enum(["none", "left", "middle", "right", "back", "forward"]).optional(),
    clickCount: z.number().int().min(0).max(4).optional(),
    deltaX: z.number().min(-10000).max(10000).optional(),
    deltaY: z.number().min(-10000).max(10000).optional(),
    modifiers: z.number().int().min(0).max(15).optional()
  }),
  z.object({
    type: z.literal("TOUCH"),
    leaseId: idSchema,
    eventType: z.enum(["touchStart", "touchMove", "touchEnd", "touchCancel"]),
    touchPoints: z
      .array(
        z.object({
          x: z.number().min(0).max(10000),
          y: z.number().min(0).max(10000),
          id: z.number().int().min(0).max(100).optional(),
          radiusX: z.number().min(0).max(1000).optional(),
          radiusY: z.number().min(0).max(1000).optional(),
          force: z.number().min(0).max(1).optional()
        })
      )
      .max(16),
    modifiers: z.number().int().min(0).max(15).optional()
  }),
  z.object({
    type: z.literal("DIALOG"),
    leaseId: idSchema,
    accept: z.boolean(),
    promptText: z.string().max(4000).optional()
  }),
  z.object({
    type: z.literal("NAVIGATION"),
    leaseId: idSchema,
    action: z.enum(["BACK", "FORWARD", "RELOAD"])
  })
]);

export const browserPageSummarySchema = z.object({
  pageId: z.string().min(1).max(200),
  kind: z.enum(["PAGE", "POPUP"]).default("PAGE"),
  url: z.string().url().nullable(),
  title: z.string().max(500).nullable(),
  isActive: z.boolean(),
  openerPageId: z.string().min(1).max(200).nullable().default(null),
  canGoBack: z.boolean().default(false),
  canGoForward: z.boolean().default(false),
  /**
   * The Google account of a tab that is not in its pane's account (null: the pane's account). A Browser Host that
   * predates per-tab accounts omits the field.
   */
  account: z.object({ profileId: z.string().min(1).max(200), label: z.string().max(320).nullable() }).nullable().optional()
});

export const agentRuntimeSchema = z.object({
  id: z.string().min(1).max(160),
  providerId: z.string().min(1).max(120),
  providerName: z.string().min(1).max(160),
  agentId: z.string().min(1).max(120),
  agentName: z.string().min(1).max(160),
  displayName: z.string().min(1).max(160),
  capabilities: z.array(agentRuntimeCapabilitySchema).min(1).max(4),
  cliAdapter: cliAdapterContractSchema.optional(),
  adapterStatus: agentRuntimeAdapterStatusSchema,
  /** DISABLED because this SpaceApp image does not ship the CLI, not because it is switched off. */
  notInstalled: z.literal(true).optional(),
  /** Signed in, but its plan's quota is used up: the CLI opens, Chat does not offer it. */
  quotaExhausted: z.literal(true).optional(),
  authMode: agentRuntimeAuthModeSchema,
  authState: agentRuntimeAuthStateSchema,
  authReason: z.string().min(1).max(500),
  canStartLogin: z.boolean(),
  status: agentRuntimeStatusSchema,
  statusReason: z.string().min(1).max(500),
  commandName: z.string().min(1).max(120).nullable(),
  detectedCommandPath: z.string().min(1).max(500).nullable().default(null),
  defaultModelId: z.string().min(1).max(160).nullable().default(null),
  supportedReasoningEfforts: z.array(reasoningEffortSchema).max(10).default([]),
  checkedAt: isoDateTimeSchema
});

export const agentRuntimeRegistrySchema = z.object({
  data: z.array(agentRuntimeSchema).max(50),
  checkedAt: isoDateTimeSchema
});

export const cliTaskHistoryQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(100).optional(),
    includeArchived: z
      .union([z.boolean(), z.enum(["true", "false"])])
      .default(false)
      .transform((value) => value === true || value === "true"),
    q: z.string().max(300).optional(),
    runtimeId: cliToggleRuntimeIdSchema.optional()
  })
  .strict()
  .transform((input) => ({
    page: input.page ?? 1,
    pageSize: input.pageSize ?? 50,
    includeArchived: input.includeArchived,
    q: input.q?.trim() || undefined,
    runtimeId: input.runtimeId
  }));

export const cliRuntimeSettingSchema = z.object({
  runtimeId: cliToggleRuntimeIdSchema,
  enabled: z.boolean(),
  vpnEnabled: z.boolean().default(false),
  updatedAt: isoDateTimeSchema,
  updatedBy: idSchema.nullable()
});

const cliRuntimeDisableConfirmationTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{24,96}$/);

export const cliRuntimeDisablePreviewSchema = z.object({
  runtimeId: cliToggleRuntimeIdSchema,
  activeSessionCount: z.number().int().min(0).max(10_000),
  openPaneCount: z.number().int().min(0).max(10_000),
  activeChatRunCount: z.number().int().min(0).max(10_000).default(0),
  openChatPaneCount: z.number().int().min(0).max(10_000).default(0),
  activeRoomAgentMissionCount: z.number().int().min(0).max(10_000).default(0),
  matchingProcessCount: z.number().int().min(0).max(100_000).default(0),
  confirmationToken: cliRuntimeDisableConfirmationTokenSchema,
  expiresAt: isoDateTimeSchema
});

export const updateCliRuntimeSettingInputSchema = z
  .object({
    enabled: z.boolean(),
    confirmationToken: cliRuntimeDisableConfirmationTokenSchema.optional()
  })
  .strict()
  .superRefine((input, context) => {
    fieldOnlyWhen(context, {
      when: !input.enabled, present: Boolean(input.confirmationToken), path: "confirmationToken",
      required: "Disabling a CLI runtime requires a confirmation token.", forbidden: "Enabling a CLI runtime does not accept a confirmation token."
    });
  });

export const cliRuntimeCleanupResultSchema = z.object({
  requestedActiveSessionCount: z.number().int().min(0),
  requestedOpenPaneCount: z.number().int().min(0),
  requestedActiveChatRunCount: z.number().int().min(0).default(0),
  requestedOpenChatPaneCount: z.number().int().min(0).default(0),
  requestedRoomAgentMissionCount: z.number().int().min(0).default(0),
  terminatedSessionIds: z.array(idSchema).max(10_000),
  interruptedChatPaneIds: z.array(idSchema).max(10_000).default([]),
  stoppedRoomAgentMissionIds: z.array(idSchema).max(10_000).default([]),
  closedPaneIds: z.array(idSchema).max(10_000),
  closedChatPaneIds: z.array(idSchema).max(10_000).default([]),
  unresolvedSessionIds: z.array(idSchema).max(10_000),
  unresolvedChatPaneIds: z.array(idSchema).max(10_000).default([]),
  unresolvedRoomAgentMissionIds: z.array(idSchema).max(10_000).default([]),
  unresolvedPaneIds: z.array(idSchema).max(10_000),
  killedProcessCount: z.number().int().min(0).max(100_000).default(0),
  remainingProcessCount: z.number().int().min(0).max(100_000).default(0),
  processSweepFailed: z.boolean().default(false)
});

export const updateCliRuntimeSettingResultSchema = z.object({
  setting: cliRuntimeSettingSchema,
  cleanup: cliRuntimeCleanupResultSchema.nullable(),
  /** Panes the runtime's last disable closed, reopened (and resumed where exact) by this enable. */
  restoredPaneIds: z.array(idSchema).max(10_000).optional()
});

export const cliVpnConnectionStatusSchema = z.enum(["NOT_CONFIGURED", "CONNECTED", "ERROR", "BLOCKED"]);
export const cliVpnVerificationCodeSchema = z.enum([
  "NOT_CONFIGURED",
  "VERIFIED",
  "INVALID_CONFIG",
  "TOOLING_UNAVAILABLE",
  "HANDSHAKE_FAILED",
  "DNS_FAILED",
  "EGRESS_FAILED",
  "APPLY_FAILED"
]);

const cliVpnIpAddressSchema = z.string().trim().min(2).max(64).regex(/^[0-9A-Fa-f:.]+$/);

export const cliMullvadRelaySchema = z
  .object({
    hostname: z.string().trim().min(3).max(128).regex(/^[a-z0-9][a-z0-9.-]*$/i),
    cityCode: z.string().trim().min(2).max(24).regex(/^[a-z0-9_-]+$/i),
    cityName: z.string().trim().min(2).max(96),
    countryCode: z.string().trim().length(2).regex(/^[a-z]{2}$/i),
    countryName: z.string().trim().min(2).max(96)
  })
  .strict();

export const cliVpnConnectionSchema = z
  .object({
    profileConfigured: z.boolean(),
    status: cliVpnConnectionStatusSchema,
    endpoint: z.string().trim().min(3).max(320).nullable(),
    dnsServers: z.array(cliVpnIpAddressSchema).max(4),
    profileFingerprint: z.string().regex(/^[0-9a-f]{16}$/).nullable(),
    relay: cliMullvadRelaySchema.nullable(),
    egressIpv4: cliVpnIpAddressSchema.nullable(),
    egressIpv6: cliVpnIpAddressSchema.nullable(),
    lastHandshakeAt: isoDateTimeSchema.nullable(),
    lastVerifiedAt: isoDateTimeSchema.nullable(),
    lastVerificationCode: cliVpnVerificationCodeSchema,
    updatedAt: isoDateTimeSchema
  })
  .strict();

export const replaceCliVpnProfileInputSchema = z
  .object({
    config: z.string().min(64).max(65_536)
  })
  .strict();

export const cliEgressRouteIdSchema = z.enum(cliEgressRouteIds);
export const cliVpnProfileIdSchema = z.enum(cliVpnProfileIds);

// Optional server entries keep older brokers and saved responses readable during rollout.
export const cliVpnProfilesSchema = z.object({
  greece: cliVpnConnectionSchema,
  thailand: cliVpnConnectionSchema,
  mullvad: cliVpnConnectionSchema,
  nord: cliVpnConnectionSchema,
  azure: cliVpnConnectionSchema.optional(),
  upcloud: cliVpnConnectionSchema.optional(),
  "civo-host2": cliVpnConnectionSchema.optional(),
  hetzner: cliVpnConnectionSchema.optional(),
  azure2: cliVpnConnectionSchema.optional()
}).strict();

export const cliEgressRuntimeStatusSchema = z
  .object({
    runtimeId: cliToggleRuntimeIdSchema,
    routeId: cliEgressRouteIdSchema,
    appliedSessionIds: z.array(idSchema).max(10_000),
    restartRequiredSessionIds: z.array(idSchema).max(10_000)
  })
  .strict();

export const cliGlobalEgressStatusSchema = z
  .object({
    supported: z.boolean(),
    selectedRoute: cliEgressRouteIdSchema,
    directEgressIpv4: cliVpnIpAddressSchema.nullable(),
    removedProfiles: z.array(cliVpnProfileIdSchema),
    disabledProfiles: z.array(cliVpnProfileIdSchema).optional(),
    profiles: cliVpnProfilesSchema,
    applications: z.array(cliEgressRuntimeStatusSchema).max(cliToggleRuntimeIds.length),
    checkedAt: isoDateTimeSchema
  })
  .strict();

export const updateCliGlobalEgressInputSchema = z.object({
  routeId: cliEgressRouteIdSchema
}).strict();

export const updateCliGlobalEgressResultSchema = z.object({
  status: cliGlobalEgressStatusSchema,
  requestedRestartSessionIds: z.array(idSchema).max(10_000),
  restartedSessionIds: z.array(idSchema).max(10_000),
  replacementSessionIds: z.array(idSchema).max(10_000),
  failedSessionIds: z.array(idSchema).max(10_000)
}).strict();

export const updateCliRuntimeVpnInputSchema = z
  .object({
    enabled: z.boolean()
  })
  .strict();

export const cliAccountProfileIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);

export const cliAccountProfileRuntimeIds = ["cli:gemini", "cli:claude", "cli:copilot", "cli:cursor", "cli:kimi"] as const;
export const cliAccountProfileRuntimeIdSchema = z.enum(cliAccountProfileRuntimeIds);

export const cliAccountProfileSchema = z
  .object({
    runtimeId: cliAccountProfileRuntimeIdSchema,
    profileId: cliAccountProfileIdSchema,
    displayName: z.string().trim().min(1).max(80),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
    updatedBy: idSchema.nullable()
  })
  .strict();

export const createCliAccountProfileInputSchema = z
  .object({
    runtimeId: cliAccountProfileRuntimeIdSchema,
    profileId: cliAccountProfileIdSchema,
    displayName: z.string().trim().min(1).max(80)
  })
  .strict();

export const createCliAccountProfileResponseSchema = z
  .object({
    profile: cliAccountProfileSchema
  })
  .strict();

export const updateCliAccountProfileInputSchema = z
  .object({
    displayName: z.string().trim().min(1).max(80)
  })
  .strict();

export const updateCliAccountProfileResponseSchema = z
  .object({
    profile: cliAccountProfileSchema
  })
  .strict();

export const cliAccountProfileDetailsSchema = z
  .object({
    runtimeId: cliAccountProfileRuntimeIdSchema,
    profileId: cliAccountProfileIdSchema,
    displayName: z.string().trim().min(1).max(80),
    email: z.string().email().nullable(),
    // GitHub Copilot reports the GitHub login instead of an email.
    login: z.string().regex(/^[A-Za-z0-9-]{1,39}$/).nullable().optional(),
    authStatus: z.enum(["CONNECTED", "NOT_CONNECTED", "UNAVAILABLE"])
  })
  .strict();

export const cliAccountProfileDetailsResponseSchema = z
  .object({
    details: cliAccountProfileDetailsSchema
  })
  .strict();

export const listCliAccountProfilesResponseSchema = z
  .object({
    profiles: z.array(cliAccountProfileSchema),
    // The CLI's Space Gateway profile (null when the CLI has none). ready: the gateway runs and has at least
    // one active account for this CLI, so new panes start on it.
    gatewayProfile: z.object({ profileId: cliAccountProfileIdSchema, ready: z.boolean() }).strict().nullable().optional()
  })
  .strict();

// Every account profile of every multi-account CLI with its sanitized sign-in identity, so the
// UI can link profiles that sign in with the same email across CLIs.
export const cliAccountIdentitySchema = cliAccountProfileDetailsSchema;

export const cliAccountIdentitiesResponseSchema = z
  .object({
    accounts: z.array(cliAccountIdentitySchema).max(400),
    checkedAt: isoDateTimeSchema
  })
  .strict();

// Session-level balancing (Space Gateway "Auto"): CLIs whose panes can pick the account profile with the most room
// when they start and move to another one, resuming, when the account runs out.
export const cliBalancedRuntimeIds = ["cli:copilot", "cli:cursor", "cli:kimi"] as const;
export const cliBalancedRuntimeIdSchema = z.enum(cliBalancedRuntimeIds);

/** A profile's remaining quota as its CLI wrapper reports it (usage-info); the tightest window sets remainingPercent. */
export const cliProfileUsageSchema = z
  .object({
    status: z.enum(["OK", "UNKNOWN", "NOT_CONNECTED", "GATEWAY", "ERROR"]),
    plan: z.string().max(120).nullable(),
    remainingPercent: z.number().min(0).max(100).nullable(),
    resetAt: isoDateTimeSchema.nullable(),
    windows: z.array(z.object({
      id: z.string().regex(/^[a-z0-9_]{1,40}$/),
      label: z.string().min(1).max(60),
      remainingPercent: z.number().min(0).max(100),
      resetAt: isoDateTimeSchema.nullable()
    }).strict()).max(6)
  })
  .strict();

export const cliAccountBalanceSchema = z
  .object({
    runtimeId: cliBalancedRuntimeIdSchema,
    profiles: z.array(z.object({
      profileId: cliAccountProfileIdSchema,
      displayName: z.string().trim().min(1).max(80),
      usage: cliProfileUsageSchema,
      /** Space saw this account hit its limit; Auto skips it until then. */
      exhaustedUntil: isoDateTimeSchema.nullable(),
      available: z.boolean()
    }).strict()).max(100),
    /** The profile Auto starts a new pane on now; null when no account is available. */
    next: cliAccountProfileIdSchema.nullable(),
    checkedAt: isoDateTimeSchema
  })
  .strict();

export const removeCliAccountProfileResponseSchema = z
  .object({
    removed: z.boolean()
  })
  .strict();

export const cliRuntimeVpnApplicationSchema = z
  .object({
    effectiveMode: z.enum(["DIRECT", "VPN", "BLOCKED"]),
    appliedSessionIds: z.array(idSchema).max(10_000),
    restartRequiredSessionIds: z.array(idSchema).max(10_000)
  })
  .strict();

export const cliRuntimeVpnStatusSchema = cliRuntimeVpnApplicationSchema.extend({
  runtimeId: cliToggleRuntimeIdSchema
}).strict();

export const cliRuntimeSettingsResponseSchema = z.object({
  settings: z.array(cliRuntimeSettingSchema).length(cliToggleRuntimeIds.length),
  runtimes: z.array(agentRuntimeSchema).max(cliToggleRuntimeIds.length),
  vpnSupported: z.boolean().default(false),
  vpnConnection: cliVpnConnectionSchema.optional(),
  vpnApplications: z.array(cliRuntimeVpnStatusSchema).max(cliToggleRuntimeIds.length).default([]),
  egress: cliGlobalEgressStatusSchema.optional(),
  harness: z.object({
    runtimeId: z.literal("cli:harness"),
    enabled: z.boolean(),
    vpnEnabled: z.boolean(),
    effectiveMode: z.enum(["DIRECT", "VPN", "BLOCKED"]),
    isolated: z.boolean(),
    pid: z.number().int().positive().nullable()
  }).strict().optional(),
  checkedAt: isoDateTimeSchema
});

export const harnessMaintenanceStatusSchema = cliRuntimeSettingsResponseSchema.shape.harness.unwrap();

export const harnessMaintenanceRestartResultSchema = z.object({
  status: harnessMaintenanceStatusSchema
}).strict();

export const updateHarnessEnabledInputSchema = z.object({
  enabled: z.boolean()
}).strict();

export const updateHarnessEnabledResultSchema = z.object({
  status: harnessMaintenanceStatusSchema
}).strict();

export const updateHarnessVpnResultSchema = z.object({
  status: harnessMaintenanceStatusSchema,
  connection: cliVpnConnectionSchema
}).strict();

export const cliProviderSettingSchema = z.object({
  id: z.string().min(1).max(120),
  name: z.string().min(1).max(120),
  description: z.string().min(1).max(500).nullable(),
  enabled: z.boolean(),
  modelsCount: z.number().int().min(0).optional(),
  isCustom: z.boolean().default(false)
}).strict();

export const cliProviderSettingsResponseSchema = z.object({
  providers: z.array(cliProviderSettingSchema).max(100),
  disabledProviders: z.array(z.string().min(1).max(120)).max(100),
  checkedAt: isoDateTimeSchema
}).strict();

export const updateCliProviderSettingInputSchema = z.object({
  enabled: z.boolean()
}).strict();

export const updateAllCliProvidersInputSchema = z.object({
  enabled: z.boolean()
}).strict();

export const cliVpnRoutingStatusSchema = z
  .object({
    vpnSupported: z.boolean(),
    selectedRoute: cliEgressRouteIdSchema.default("direct"),
    connectionStatus: cliVpnConnectionStatusSchema,
    egressIpv4: cliVpnIpAddressSchema.nullable(),
    egressIpv6: cliVpnIpAddressSchema.nullable(),
    relay: cliMullvadRelaySchema.nullable(),
    applications: z.array(cliRuntimeVpnStatusSchema).max(cliToggleRuntimeIds.length),
    checkedAt: isoDateTimeSchema
  })
  .strict();

export const updateCliRuntimeVpnResultSchema = z
  .object({
    setting: cliRuntimeSettingSchema,
    connection: cliVpnConnectionSchema,
    application: cliRuntimeVpnApplicationSchema
  })
  .strict();

export const restartCliRuntimeVpnSessionsResultSchema = z
  .object({
    runtimeId: cliToggleRuntimeIdSchema,
    requestedSessionIds: z.array(idSchema).max(10_000),
    restartedSessionIds: z.array(idSchema).max(10_000),
    replacementSessionIds: z.array(idSchema).max(10_000),
    failedSessionIds: z.array(idSchema).max(10_000),
    connection: cliVpnConnectionSchema,
    application: cliRuntimeVpnApplicationSchema
  })
  .strict();

export const cliRuntimeRestartSessionsResultSchema = z
  .object({
    runtimeId: cliToggleRuntimeIdSchema,
    requestedSessionIds: z.array(idSchema).max(10_000),
    restartedSessionIds: z.array(idSchema).max(10_000),
    replacementSessionIds: z.array(idSchema).max(10_000),
    failedSessionIds: z.array(idSchema).max(10_000)
  })
  .strict();

export const cliRuntimeRestartAllResultSchema = z
  .object({
    requestedRuntimes: z.array(cliToggleRuntimeIdSchema).max(cliToggleRuntimeIds.length),
    restartedSessionIds: z.array(idSchema).max(10_000),
    replacementSessionIds: z.array(idSchema).max(10_000),
    failedSessionIds: z.array(idSchema).max(10_000),
    checkedAt: isoDateTimeSchema
  })
  .strict();

export function isAgentRuntimeReady(
  runtime: Pick<AgentRuntime, "adapterStatus" | "authState" | "status">
): boolean {
  return runtime.adapterStatus === "ENABLED" && runtime.authState === "READY" && runtime.status === "ENABLED";
}

export function canStartAgentRuntimeLogin(
  runtime: Pick<AgentRuntime, "adapterStatus" | "authState" | "canStartLogin">
): boolean {
  return runtime.adapterStatus === "ENABLED" &&
    (runtime.authState === "LOGIN_REQUIRED" || runtime.authState === "SETUP_REQUIRED") &&
    runtime.canStartLogin;
}

export const paneCliSessionSchema = z.object({
  sessionId: idSchema,
  paneId: idSchema,
  roomId: idSchema,
  runtimeId: z.string().min(1).max(160),
  providerId: z.string().min(1).max(120),
  agentId: z.string().min(1).max(120),
  modelId: z.string().min(1).max(160).nullable(),
  reasoningEffort: cliReasoningEffortSchema,
  launchMode: paneCliSessionLaunchModeSchema.default("FRESH"),
  purpose: paneCliSessionPurposeSchema.default("NORMAL"),
  cwd: z.string().min(1).max(500).nullable(),
  codexThreadId: codexThreadIdSchema.nullable().default(null),
  cliTaskId: idSchema.nullable().default(null),
  cliTaskRevisionId: idSchema.nullable().default(null),
  accountProfileId: cliAccountProfileIdSchema.nullable().default(null),
  terminalGeometry: z.object({
    generationId: z.string().min(1).max(160),
    cols: z.number().int().min(2).max(400),
    rows: z.number().int().min(2).max(200)
  }).nullable().optional(),
  status: paneCliSessionStatusSchema,
  statusReason: z.string().min(1).max(500).nullable(),
  exitCode: z.number().int().nullable(),
  isActive: z.boolean(),
  startedAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  endedAt: isoDateTimeSchema.nullable()
});

export const createPaneCliSessionInputSchema = paneCliSessionSchema
  .omit({
    terminalGeometry: true,
    sessionId: true,
    status: true,
    statusReason: true,
    exitCode: true,
    isActive: true,
    startedAt: true,
    updatedAt: true,
    endedAt: true
  })
  .extend({
    sessionId: idSchema.optional(),
    modelId: cliModelIdentifierSchema.nullable().optional(),
    reasoningEffort: cliReasoningEffortSchema.default("medium"),
    launchMode: paneCliSessionLaunchModeSchema.default("FRESH"),
    purpose: paneCliSessionPurposeSchema.default("NORMAL"),
    cwd: z.string().trim().min(1).max(500).nullable().optional(),
    codexThreadId: codexThreadIdSchema.nullable().default(null),
    status: paneCliSessionStatusSchema.optional(),
    statusReason: z.string().trim().min(1).max(500).nullable().optional(),
    isActive: z.boolean().optional(),
    startedAt: isoDateTimeSchema.optional(),
    updatedAt: isoDateTimeSchema.optional()
  });

export const updatePaneCliSessionInputSchema = z
  .object({
    status: paneCliSessionStatusSchema.optional(),
    statusReason: z.string().trim().min(1).max(500).nullable().optional(),
    exitCode: z.number().int().nullable().optional(),
    isActive: z.boolean().optional(),
    endedAt: isoDateTimeSchema.nullable().optional(),
    codexThreadId: codexThreadIdSchema.nullable().optional(),
    modelId: cliModelIdentifierSchema.nullable().optional(),
    reasoningEffort: cliReasoningEffortSchema.optional(),
    launchMode: paneCliSessionLaunchModeSchema.optional(),
    cliTaskId: idSchema.nullable().optional(),
    cliTaskRevisionId: idSchema.nullable().optional(),
    accountProfileId: cliAccountProfileIdSchema.nullable().optional()
  })
  .refine(...atLeastOneField("CLI session update must include at least one field."));

export const paneCliTerminalControlLeaseSchema = z.object({
  leaseId: idSchema,
  sessionId: idSchema,
  paneId: idSchema,
  roomId: idSchema,
  userId: idSchema,
  browserClientId: z.string().uuid(),
  tabLineageId: z.string().uuid(),
  pageClientId: z.string().uuid(),
  status: paneCliTerminalControlLeaseStatusSchema,
  acquiredAt: isoDateTimeSchema,
  heartbeatAt: isoDateTimeSchema,
  expiresAt: isoDateTimeSchema,
  releasedAt: isoDateTimeSchema.nullable()
});

export const createPaneCliTerminalControlLeaseInputSchema = paneCliTerminalControlLeaseSchema
  .omit({
    leaseId: true,
    status: true,
    acquiredAt: true,
    heartbeatAt: true,
    expiresAt: true,
    releasedAt: true
  })
  .extend({
    leaseId: idSchema.optional(),
    expectedActiveLeaseId: idSchema.nullable(),
    ttlSeconds: z.number().int().min(5).max(300).default(30)
  });

export const updatePaneCliTerminalControlLeaseInputSchema = z
  .object({
    expectedStatus: z.literal("ACTIVE"),
    status: z.enum(["RELEASED", "EXPIRED", "REVOKED"]).optional(),
    ttlSeconds: z.number().int().min(5).max(300).optional()
  })
  .refine(...atLeastOneOf(["status", "ttlSeconds"], "CLI terminal control lease update must include a status or heartbeat lifetime."));

export const paneCliTranscriptChunkSchema = z.object({
  chunkId: idSchema,
  sessionId: idSchema,
  paneId: idSchema,
  roomId: idSchema,
  sequence: z.number().int().min(0),
  stream: paneCliTranscriptStreamSchema,
  content: persistedTranscriptContentSchema,
  byteLength: z.number().int().min(0).max(65536),
  hostGenerationId: z.string().uuid().nullable().default(null),
  hostOutputSequence: z.number().int().min(0).nullable().default(null),
  createdAt: isoDateTimeSchema
});

export const createPaneCliTranscriptChunkInputSchema = paneCliTranscriptChunkSchema
  .omit({
    chunkId: true,
    byteLength: true,
    hostGenerationId: true,
    hostOutputSequence: true,
    createdAt: true
  })
  .extend({
    chunkId: idSchema.optional(),
    byteLength: z.number().int().min(0).max(65536).optional(),
    hostGenerationId: z.string().uuid().nullable().optional().default(null),
    hostOutputSequence: z.number().int().min(0).nullable().optional().default(null)
  })
  .refine(
    (value) => (value.hostGenerationId === null) === (value.hostOutputSequence === null),
    "CLI transcript host generation and output sequence must be set together."
  );

export const createPaneCliHostOutputInputSchema = z.object({
  sessionId: idSchema,
  paneId: idSchema,
  roomId: idSchema,
  generationId: z.string().uuid(),
  outputSequence: z.number().int().min(0),
  stream: z.enum(["stdout", "stderr"]),
  // A host event can exceed a persisted transcript row. Stores split this batch
  // atomically and attach its replay cursor only to the final row.
  content: z.string().max(8 * 1024 * 1024).refine(...redactedBeforePersistence),
  byteLength: z.number().int().min(0).max(32 * 1024 * 1024).optional()
});

/** Keep each row below both the character and UTF-8 byte limits. */
export function splitCliHostTranscriptContent(content: string): string[] {
  if (content.length <= 32768 && new TextEncoder().encode(content).byteLength <= 65536) return [content];
  const chunks: string[] = [];
  let start = 0;
  while (start < content.length) {
    let end = Math.min(start + 16000, content.length);
    // Never split a UTF-16 surrogate pair.
    if (end < content.length && /[\uD800-\uDBFF]/.test(content[end - 1]!)) end -= 1;
    // Preserve the redaction marker if a secret label falls at a row boundary.
    const marker = content.lastIndexOf("[REDACTED]", end - 1);
    if (marker >= start && marker < end && marker + 10 > end) end = marker;
    chunks.push(content.slice(start, end));
    start = end;
  }
  return chunks.length ? chunks : [""];
}

export const paneCliCodexThreadOwnershipSchema = z.object({
  threadId: codexThreadIdSchema,
  roomId: idSchema,
  paneId: idSchema,
  cliSessionId: idSchema,
  source: paneCliCodexThreadOwnershipSourceSchema,
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema
});

export const createPaneCliSessionRequestSchema = z.object({
  runtimeId: z.string().trim().min(1).max(160),
  expectedSessionId: idSchema.optional(),
  accountProfileId: cliAccountProfileIdSchema.nullable().optional(),
  /** AUTO: Space picks the account profile with the most room and moves the pane on when it runs out. */
  accountMode: z.enum(["PROFILE", "AUTO"]).optional(),
  modelId: cliModelIdentifierSchema.nullable().optional(),
  reasoningEffort: cliReasoningEffortSchema.optional(),
  cwd: z.string().trim().min(1).max(500).nullable().optional(),
  forceRestart: z.boolean().default(false),
  resume: z.boolean().default(false),
  includeTranscript: z.boolean().default(true)
});

export const cliLoginRequestSchema = z.object({
  runtimeId: z.string().trim().min(1).max(160)
}).strict();

export const resumePaneCliSessionRequestSchema = z.union([
  z.object({ taskId: idSchema, threadId: z.never().optional() }).strict(),
  z.object({ threadId: codexThreadIdSchema, taskId: z.never().optional() }).strict()
]);

export const paneCliInterruptInputSchema = z.object({
  reason: z.string().trim().min(1).max(500).optional()
});

export const paneCliWebSocketTokenSchema = z.object({
  paneId: idSchema,
  sessionId: idSchema,
  token: z.string().min(24).max(512),
  expiresAt: isoDateTimeSchema,
  proofScope: paneCliProofScopeSchema.optional()
});

export const cliTerminalClientEventTypeSchema = z.enum([
  "SOCKET_READY",
  "SOCKET_DISCONNECTED",
  "RECONNECT_SCHEDULED",
  "RECONNECT_SUCCEEDED",
  "SESSION_RECOVERED",
  "RECONNECT_STOPPED",
  "CONTROL_STATE_CHANGED",
  "CONTROL_GRANTED",
  "CONTROL_REVOKED",
  "CONTROL_DENIED"
]);

export const cliTerminalTelemetryOutcomeSchema = z.enum([
  "INFO",
  "SUCCESS",
  "RETRY",
  "DENIED",
  "REVOKED",
  "FAILURE"
]);

export const cliTerminalTelemetryReasonSchema = z.enum([
  "NONE",
  "INITIAL_ATTACH",
  "SOCKET_CLOSE",
  "SOCKET_ERROR",
  "SESSION_REFRESH",
  "SESSION_CLOSED",
  "UNRECOVERABLE_SESSION",
  "AUTO_RESUME",
  "PERMANENT_ERROR",
  "SUPERSEDED",
  "SERVER_STATE",
  "CONTROL_ACQUIRED",
  "CONTROL_RENEWED",
  "CONTROL_RELEASED",
  "CONTROL_REQUIRED",
  "CONTROL_HELD",
  "TAKEN_OVER",
  "LEASE_STALE",
  "OBSERVER_DENIED",
  "PROTOCOL_REQUIRED",
  "RACE_LOST",
  "RECONNECT_GRACE",
  "CLIENT_DETACH",
  "UNKNOWN"
]);

export const cliTerminalClientEventInputSchema = z.object({
  event: cliTerminalClientEventTypeSchema,
  outcome: cliTerminalTelemetryOutcomeSchema,
  reason: cliTerminalTelemetryReasonSchema,
  paneId: idSchema,
  sessionId: idSchema.nullable().optional(),
  runtimeId: z.string().trim().min(1).max(160).nullable().optional(),
  controlState: paneCliTerminalControlStateSchema.nullable().optional(),
  protocolVersion: z.union([z.literal(1), z.literal(2)]).optional(),
  clientMode: paneCliClientModeSchema.nullable().optional(),
  socketGeneration: z.number().int().min(0).max(1_000_000).optional(),
  attempt: z.number().int().min(1).max(20).optional(),
  delayMs: z.number().int().min(0).max(30_000).optional(),
  closeCode: z.number().int().min(0).max(4_999).optional(),
  wasClean: z.boolean().optional(),
  clientAt: isoDateTimeSchema
}).strict();

export const cliTerminalClientEventResponseSchema = z.object({
  accepted: z.literal(true)
}).strict();

export const paneCliTurnActivityStatusSchema = z.enum(["PENDING", "RUNNING", "COMPLETED", "ABORTED", "UNAVAILABLE"]);

export const paneCliTurnActivityResponseSchema = z.object({
  marker: z.string().uuid(),
  status: paneCliTurnActivityStatusSchema,
  turnId: z.string().min(1).max(200).nullable()
});

export const paneWorkingTimeResponseSchema = z.object({
  paneId: idSchema,
  cumulativeWorkingMs: z.number().int().min(0),
  isWorking: z.boolean(),
  state: z.string()
});

export const paneCliWebSocketClientMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("input"),
    data: z.string().min(1).max(1_000_000),
    display: z.enum(["visible", "hidden"]).default("visible"),
    turnMarker: z.string().uuid().optional(),
    leaseId: idSchema.optional()
  }),
  z.object({
    type: z.literal("resize"),
    cols: z.number().int().min(2).max(400),
    rows: z.number().int().min(2).max(200),
    force: z.boolean().optional(),
    leaseId: idSchema.optional()
  }),
  z.object({
    type: z.literal("interrupt"),
    leaseId: idSchema.optional()
  }),
  z.object({
    type: z.literal("control_upgrade")
  }),
  z.object({
    type: z.literal("control_request")
  }),
  z.object({
    type: z.literal("control_takeover"),
    expectedLeaseId: idSchema,
    interactionId: z.string().uuid()
  }),
  z.object({
    type: z.literal("control_heartbeat"),
    leaseId: idSchema
  }),
  z.object({
    type: z.literal("control_release"),
    leaseId: idSchema
  }),
  z.object({
    type: z.literal("ping")
  })
]);

export const paneCliWebSocketServerMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("pong")
  }),
  z.object({
    type: z.literal("ready"),
    paneId: idSchema,
    sessionId: idSchema,
    runtimeId: z.string().min(1).max(160),
    protocolVersion: z.literal(2).optional(),
    clientMode: paneCliClientModeSchema.optional(),
    controlState: paneCliTerminalControlStateSchema.optional(),
    leaseId: idSchema.nullable().optional(),
    holderPageClientId: z.string().uuid().nullable().optional(),
    expiresAt: isoDateTimeSchema.nullable().optional(),
    heartbeatIntervalMs: z.number().int().min(1_000).max(300_000).optional()
  }),
  z.object({
    type: z.literal("output"),
    stream: z.enum(["stdout", "stderr"]),
    data: z.string().max(1_000_000)
  }),
  z.object({
    type: z.literal("status"),
    status: paneCliSessionStatusSchema,
    statusReason: z.string().min(1).max(500).nullable().optional(),
    exitCode: z.number().int().nullable().optional(),
    replayContinuity: z.enum(["COMPLETE", "TRUNCATED"]).optional()
  }),
  z.object({
    type: z.literal("session_replaced"),
    sessionId: idSchema
  }),
  z.object({
    type: z.literal("error"),
    code: z.string().min(1).max(80),
    message: z.string().min(1).max(500)
  }),
  z.object({
    type: z.literal("control_upgraded")
  }),
  z.object({
    type: z.literal("control_state"),
    controlState: paneCliTerminalControlStateSchema,
    leaseId: idSchema.nullable().optional(),
    holderPageClientId: z.string().uuid().nullable().optional(),
    expiresAt: isoDateTimeSchema.nullable().optional()
  }),
  z.object({
    type: z.literal("control_granted"),
    leaseId: idSchema,
    expiresAt: isoDateTimeSchema
  }),
  z.object({
    type: z.literal("control_denied"),
    code: z.string().min(1).max(80),
    message: z.string().min(1).max(500)
  }),
  z.object({
    type: z.literal("control_revoked"),
    leaseId: idSchema,
    reason: paneCliTerminalControlRevocationReasonSchema
  })
]);

export const paneCliSessionResponseSchema = z.object({
  session: paneCliSessionSchema,
  runtime: agentRuntimeSchema,
  transcript: z.array(paneCliTranscriptChunkSchema).max(200),
  websocket: paneCliWebSocketTokenSchema.nullable(),
  /** Balanced CLIs: whether the pane is on Auto (Space picks and moves its account) or on the account it names. */
  accountMode: z.enum(["PROFILE", "AUTO"]).optional()
});

export const cliLoginResponseSchema = z.object({
  pane: paneSchema,
  session: paneCliSessionResponseSchema,
  reused: z.boolean()
});

export const agentToolRuntimeIdSchema = z.string().min(5).max(80).regex(/^cli:[a-z][a-z0-9-]*$/);

export const agentToolKindSchema = z.enum(["MCP", "SKILL"]);

export const agentToolScopeSchema = z.enum(["COMMON", "SPECIFIC", "NONE"]);

export const agentToolMcpDefinitionSchema = z
  .object({
    transport: z.enum(["stdio", "http"]),
    command: z.string().min(1).max(500).nullable(),
    args: z.array(z.string().min(1).max(500)).max(50).optional(),
    url: z.string().min(1).max(1000).nullable(),
    env: z.record(z.string().min(1).max(300), z.string().min(1).max(2000)).optional()
  })
  .superRefine((value, context) => {
    if (value.transport === "stdio" && !value.command) {
      context.addIssue({
        code: "custom",
        message: "stdio MCP servers require a command"
      });
    }
    if (value.transport === "http" && !value.url) {
      context.addIssue({
        code: "custom",
        message: "http MCP servers require a url"
      });
    }
  });

export const agentToolCatalogEntrySchema = z.object({
  toolId: idSchema,
  kind: agentToolKindSchema,
  name: z.string().min(1).max(120),
  description: z.string().min(1).max(500),
  sourceRuntimeIds: z.array(agentToolRuntimeIdSchema).min(1).max(20),
  mcp: agentToolMcpDefinitionSchema.optional(),
  skillPath: z.string().min(1).max(1000).optional(),
  readOnlyRuntimeIds: z.array(agentToolRuntimeIdSchema).max(20).optional()
});

const agentToolScopeRuntimeIdsRefine = (value: {
  scope: z.infer<typeof agentToolScopeSchema>;
  runtimeIds: string[];
}, context: z.RefinementCtx) => {
  if (value.scope === "SPECIFIC" && value.runtimeIds.length === 0) {
    context.addIssue({
      code: "custom",
      message: "SPECIFIC scope requires at least one runtime"
    });
  }
  if (value.scope !== "SPECIFIC" && value.runtimeIds.length > 0) {
    context.addIssue({
      code: "custom",
      message: "only SPECIFIC scope accepts runtimeIds"
    });
  }
};

export const agentToolAssignmentSchema = z
  .object({
    toolId: idSchema,
    kind: agentToolKindSchema,
    scope: agentToolScopeSchema,
    runtimeIds: z.array(agentToolRuntimeIdSchema).max(20),
    updatedAt: isoDateTimeSchema,
    updatedBy: idSchema.nullable()
  })
  .superRefine(agentToolScopeRuntimeIdsRefine);

export const updateAgentToolAssignmentInputSchema = z
  .object({
    kind: agentToolKindSchema,
    scope: agentToolScopeSchema,
    runtimeIds: z.array(agentToolRuntimeIdSchema).max(20)
  })
  .superRefine(agentToolScopeRuntimeIdsRefine);

export const agentToolEffectiveStateSchema = z.object({
  toolId: idSchema,
  runtimeId: agentToolRuntimeIdSchema,
  enabled: z.boolean()
});

export const agentToolRuntimeCatalogInfoSchema = z.object({
  runtimeId: agentToolRuntimeIdSchema,
  displayName: z.string().min(1).max(120),
  supported: z.boolean(),
  readOnly: z.boolean(),
  reason: z.string().min(1).max(300).nullable()
});

export const agentToolsCatalogResponseSchema = z.object({
  entries: z.array(agentToolCatalogEntrySchema).max(500),
  runtimes: z.array(agentToolRuntimeCatalogInfoSchema).max(30),
  states: z.array(agentToolEffectiveStateSchema).max(200),
  assignments: z.array(agentToolAssignmentSchema).max(500),
  writableRuntimeIds: z.array(agentToolRuntimeIdSchema).max(30),
  appliedAt: isoDateTimeSchema.nullable()
});

export const agentToolApplyFileSchema = z.object({
  path: z.string().min(1).max(1000),
  action: z.enum(["UPDATED", "UNCHANGED", "BACKUP_CREATED"]),
  changed: z.boolean()
});

export const agentToolApplyRuntimeResultSchema = z.object({
  runtimeId: agentToolRuntimeIdSchema,
  status: z.enum(["OK", "UNSUPPORTED", "SKIPPED", "ERROR"]),
  reason: z.string().min(1).max(500).nullable(),
  files: z.array(agentToolApplyFileSchema).max(20),
  enabledMcpIds: z.array(idSchema).max(50),
  enabledSkillIds: z.array(idSchema).max(50)
});

export const applyAgentToolsResultSchema = z.object({
  results: z.array(agentToolApplyRuntimeResultSchema).max(30)
});

export const applyAgentToolsInputSchema = z.object({
  assignments: z.array(
    z
      .object({
        toolId: idSchema,
        kind: agentToolKindSchema,
        scope: agentToolScopeSchema,
        runtimeIds: z.array(agentToolRuntimeIdSchema).max(20)
      })
      .superRefine(agentToolScopeRuntimeIdsRefine)
  ).max(500)
});

export const agentToolLaunchTaskInputSchema = z.object({
  roomId: idSchema,
  runtimeId: agentToolRuntimeIdSchema,
  taskText: z.string().min(1).max(20000),
  paneId: idSchema.optional(),
  cwd: z.string().min(1).max(1000).optional()
});

export const agentToolLaunchTaskResponseSchema = z.object({
  pane: paneSchema,
  session: paneCliSessionResponseSchema,
  loaded: z.boolean(),
  reusedPane: z.boolean()
});

export const paneCliModelOptionSchema = codexModelCatalogOptionSchema;

export const paneCliModelSettingsSchema = z.object({
  sessionId: idSchema,
  codexProvider: z.string().optional(),
  codexAzureConfigured: z.boolean().optional(),
  threadId: codexThreadIdSchema.nullable(),
  current: z.object({
    modelId: cliModelIdentifierSchema,
    reasoningEffort: cliReasoningEffortSchema
  }).nullable(),
  models: z.array(paneCliModelOptionSchema).min(1).max(4000),
  controlMode: z.enum(["DIRECT", "OPENCODE", "NATIVE"]),
  isTurnActive: z.boolean(),
  // How `current` was derived. "session-default" is the pane's persisted
  // session default, used only while neither the native TUI nor the runtime
  // server reports a model: that reading is provisional and readers must keep
  // re-reading until a native/server reading confirms it. Absent for readers
  // without provenance (Codex direct parity, native runtimes).
  currentSource: z.enum(["native", "server", "session-default"]).optional()
});

export const paneCliModelSettingsStatusSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("AVAILABLE"),
    settings: paneCliModelSettingsSchema
  }),
  z.object({
    status: z.literal("UNAVAILABLE"),
    reasonCode: z.enum([
      "CODEX_SESSION_CONTROL_UNAVAILABLE",
      "CODEX_MODEL_CATALOG_UNAVAILABLE",
      "OPENCODE_SESSION_CONTROL_UNAVAILABLE",
      "OPENCODE_MODEL_CATALOG_UNAVAILABLE",
      "CLI_MODEL_CATALOG_UNAVAILABLE"
    ]),
    reason: z.string().min(1).max(500)
  })
]);

export const updatePaneCliModelSettingsInputSchema = z.object({
  expectedSessionId: idSchema,
  modelId: cliModelIdentifierSchema,
  reasoningEffort: cliReasoningEffortSchema,
  continueActiveTurn: z.boolean().default(true)
});

export const updatePaneCliModelSettingsResultSchema = z.object({
  settings: paneCliModelSettingsSchema,
  session: paneCliSessionResponseSchema,
  appliedScope: z.enum(["MODEL_AND_REASONING", "REASONING_ONLY"]),
  wasActive: z.boolean(),
  interrupted: z.boolean(),
  continuation: z.enum(["NOT_NEEDED", "SENT"]),
  transport: z.enum(["DIRECT", "OPENCODE", "NATIVE"]),
  warning: z.string().min(1).max(500).nullable()
});

export const codexCliModeDefaultPairSchema = z.object({
  modelId: cliModelIdentifierSchema,
  reasoningEffort: cliReasoningEffortSchema
});

export const codexCliModeDefaultPairsSchema = z.object({
  build: codexCliModeDefaultPairSchema,
  plan: codexCliModeDefaultPairSchema
});

export const codexCliModeDefaultsSchema = codexCliModeDefaultPairsSchema.extend({
  updatedAt: isoDateTimeSchema
});

export const updateCodexCliModeDefaultsInputSchema = z.object({
  mode: z.enum(["build", "plan"]),
  modelId: cliModelIdentifierSchema,
  reasoningEffort: cliReasoningEffortSchema
}).strict();

export const codexCliModeDefaultsCatalogSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("AVAILABLE"),
    models: z.array(codexModelCatalogOptionSchema).min(1).max(200),
    error: z.null()
  }),
  z.object({
    status: z.literal("UNAVAILABLE"),
    models: z.array(codexModelCatalogOptionSchema).max(0),
    error: z.string().min(1).max(500)
  })
]);

// What a fresh Codex session starts with, as Codex itself resolves it; Plan mode stays with Codex.
export const codexCliModeDefaultsResponseSchema = z.object({
  defaults: z.object({ build: codexCliModeDefaultPairSchema }),
  catalog: codexCliModeDefaultsCatalogSchema
});

export const codexCliModeDefaultsProjectionSchema = z.object({
  schemaVersion: z.literal("CodexCliModeDefaultsProjectionV1"),
  revision: isoDateTimeSchema,
  defaults: codexCliModeDefaultsSchema
});

export const paneCliUploadMaxCount = 8;
export const paneCliUploadMaxBytes = 10 * 1024 * 1024;

export const paneCliUploadSourceSchema = z.enum(["USER_UPLOAD", "CLIPBOARD", "DROP", "SCREEN_CAPTURE"]);

export const paneCliUploadedFileSchema = z.object({
  artifactId: idSchema.nullable(),
  sessionId: idSchema,
  paneId: idSchema,
  roomId: idSchema,
  originalFilename: z.string().min(1).max(180),
  storedFilename: z.string().min(1).max(220),
  mimeType: z.string().min(1).max(120),
  byteSize: z.number().int().min(1).max(paneCliUploadMaxBytes),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  storageUri: z.string().min(1).max(1000),
  terminalPath: z.string().min(1).max(1000),
  shellQuotedPath: z.string().min(1).max(1200),
  isImage: z.boolean()
});

export const paneCliUploadResponseSchema = z.object({
  sessionId: idSchema,
  paneId: idSchema,
  roomId: idSchema,
  files: z.array(paneCliUploadedFileSchema).min(1).max(paneCliUploadMaxCount)
});

export const paneBrowserSessionSchema = z.object({
  sessionId: idSchema,
  paneId: idSchema,
  roomId: idSchema,
  ownerAgentId: z.string().min(1).max(120).nullable(),
  agentNumber: z.number().int().min(1).max(99),
  profileId: z.string().min(1).max(160),
  profilePath: z.string().min(1).max(1000),
  viewport: browserSessionViewportSchema,
  targetUrl: z.string().url().nullable(),
  currentUrl: z.string().url().nullable(),
  title: z.string().max(500).nullable(),
  status: browserSessionStatusSchema,
  statusReason: z.string().min(1).max(500).nullable(),
  lastFrameAt: isoDateTimeSchema.nullable(),
  streamMode: browserStreamModeSchema.default("AUTO"),
  resolvedStreamMode: browserResolvedStreamModeSchema.default("PREVIEW"),
  runtimeState: browserRuntimeStateSchema.default("STARTING"),
  capacityState: browserCapacityStateSchema.default("AVAILABLE"),
  controlState: browserControlStateSchema.default("UNCONTROLLED"),
  pages: z.array(browserPageSummarySchema).max(100).default([]),
  activePageId: z.string().min(1).max(200).nullable().default(null),
  workerHeartbeatAt: isoDateTimeSchema.nullable().default(null),
  queuePosition: z.number().int().min(1).max(10000).nullable().default(null),
  restoreScrollX: z.number().int().min(0).max(10_000_000).nullable().default(null),
  restoreScrollY: z.number().int().min(0).max(10_000_000).nullable().default(null),
  restoreVideoPaused: z.boolean().nullable().default(null),
  isActive: z.boolean(),
  startedAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  endedAt: isoDateTimeSchema.nullable()
});

export const createPaneBrowserSessionInputSchema = paneBrowserSessionSchema
  .omit({
    sessionId: true,
    currentUrl: true,
    title: true,
    status: true,
    statusReason: true,
    lastFrameAt: true,
    restoreScrollX: true,
    restoreScrollY: true,
    restoreVideoPaused: true,
    isActive: true,
    startedAt: true,
    updatedAt: true,
    endedAt: true
  })
  .extend({
    sessionId: idSchema.optional(),
    ownerAgentId: z.string().trim().min(1).max(120).nullable().optional(),
    targetUrl: z.string().trim().url().nullable().optional(),
    currentUrl: z.string().trim().url().nullable().optional(),
    title: z.string().trim().max(500).nullable().optional(),
    status: browserSessionStatusSchema.optional(),
    statusReason: z.string().trim().min(1).max(500).nullable().optional(),
    streamMode: browserStreamModeSchema.optional(),
    resolvedStreamMode: browserResolvedStreamModeSchema.optional(),
    runtimeState: browserRuntimeStateSchema.optional(),
    capacityState: browserCapacityStateSchema.optional(),
    controlState: browserControlStateSchema.optional(),
    pages: z.array(browserPageSummarySchema).max(100).optional(),
    activePageId: z.string().trim().min(1).max(200).nullable().optional(),
    workerHeartbeatAt: isoDateTimeSchema.nullable().optional(),
    queuePosition: z.number().int().min(1).max(10000).nullable().optional(),
    restoreScrollX: z.number().int().min(0).max(10_000_000).nullable().optional(),
    restoreScrollY: z.number().int().min(0).max(10_000_000).nullable().optional(),
    restoreVideoPaused: z.boolean().nullable().optional(),
    isActive: z.boolean().optional()
  });

export const updatePaneBrowserSessionInputSchema = z
  .object({
    viewport: browserSessionViewportSchema.optional(),
    targetUrl: z.string().trim().url().nullable().optional(),
    currentUrl: z.string().trim().url().nullable().optional(),
    title: z.string().trim().max(500).nullable().optional(),
    status: browserSessionStatusSchema.optional(),
    statusReason: z.string().trim().min(1).max(500).nullable().optional(),
    lastFrameAt: isoDateTimeSchema.nullable().optional(),
    streamMode: browserStreamModeSchema.optional(),
    resolvedStreamMode: browserResolvedStreamModeSchema.optional(),
    runtimeState: browserRuntimeStateSchema.optional(),
    capacityState: browserCapacityStateSchema.optional(),
    controlState: browserControlStateSchema.optional(),
    pages: z.array(browserPageSummarySchema).max(100).optional(),
    activePageId: z.string().trim().min(1).max(200).nullable().optional(),
    workerHeartbeatAt: isoDateTimeSchema.nullable().optional(),
    queuePosition: z.number().int().min(1).max(10000).nullable().optional(),
    restoreScrollX: z.number().int().min(0).max(10_000_000).nullable().optional(),
    restoreScrollY: z.number().int().min(0).max(10_000_000).nullable().optional(),
    restoreVideoPaused: z.boolean().nullable().optional(),
    isActive: z.boolean().optional(),
    endedAt: isoDateTimeSchema.nullable().optional()
  })
  .refine(...atLeastOneField("Browser session update must include at least one field."));

export const createPaneBrowserSessionRequestSchema = z.object({
  viewport: browserSessionViewportSchema.default("desktop"),
  targetUrl: z.string().trim().url().optional(),
  ownerAgentId: z.string().trim().min(1).max(120).nullable().optional(),
  streamMode: browserStreamModeSchema.default("AUTO"),
  includeInitialFrame: z.boolean().default(true)
});

export const updatePaneBrowserSessionRequestSchema = z
  .object({
    viewport: browserSessionViewportSchema.optional(),
    targetUrl: z.string().trim().url().optional(),
    streamMode: browserStreamModeSchema.optional()
  })
  .refine(...atLeastOneField("Browser session update must include at least one field."));

export const updateBrowserStreamModeInputSchema = z.object({
  streamMode: browserStreamModeSchema
});

export const browserPageListResponseSchema = z.object({
  sessionId: idSchema,
  activePageId: z.string().min(1).max(200).nullable(),
  pages: z.array(browserPageSummarySchema).max(100),
  /**
   * The CLI pane that last drove this browser and its room, for the frame's corner label; the API adds it, never the Browser Host.
   * `active` while it drives it (the last 10 minutes or an open CDP connection), else the label says "Last" with `drivenAt`.
   */
  agent: z.object({ paneId: idSchema, title: z.string(), paneName: z.string().nullable().optional(), roomId: idSchema, roomName: z.string(),
    drivenAt: z.string(), active: z.boolean() }).nullable().optional()
});

export const createBrowserPageInputSchema = z.object({
  url: z.string().trim().url().optional(),
  activate: z.boolean().default(true)
});

export const activateBrowserPageInputSchema = z.object({
  pageId: z.string().trim().min(1).max(200)
});

export const browserControlHolderTypeSchema = z.enum(["AGENT", "OPERATOR"]);
export const browserControlLeaseStatusSchema = z.enum(["ACTIVE", "RELEASED", "EXPIRED", "REVOKED"]);

export const browserControlLeaseSchema = z.object({
  leaseId: idSchema,
  sessionId: idSchema,
  paneId: idSchema,
  roomId: idSchema,
  holderType: browserControlHolderTypeSchema,
  holderId: z.string().min(1).max(160),
  status: browserControlLeaseStatusSchema,
  reason: z.string().min(1).max(500).nullable(),
  acquiredAt: isoDateTimeSchema,
  heartbeatAt: isoDateTimeSchema,
  expiresAt: isoDateTimeSchema,
  releasedAt: isoDateTimeSchema.nullable()
});

export const createBrowserControlLeaseInputSchema = browserControlLeaseSchema
  .omit({
    leaseId: true,
    status: true,
    acquiredAt: true,
    heartbeatAt: true,
    expiresAt: true,
    releasedAt: true
  })
  .extend({
    leaseId: idSchema.optional(),
    reason: z.string().trim().min(1).max(500).nullable().optional(),
    ttlSeconds: z.number().int().min(5).max(300).default(30)
  });

export const updateBrowserControlLeaseInputSchema = z
  .object({
    status: browserControlLeaseStatusSchema.optional(),
    reason: z.string().trim().min(1).max(500).nullable().optional(),
    ttlSeconds: z.number().int().min(5).max(300).optional()
  })
  .refine(...atLeastOneField("Browser control lease update must include at least one field."));

export const acquireBrowserControlInputSchema = z.object({
  holderType: browserControlHolderTypeSchema,
  holderId: z.string().trim().min(1).max(160),
  reason: z.string().trim().min(1).max(500).nullable().optional(),
  ttlSeconds: z.number().int().min(5).max(300).default(30)
});

export const browserControlLeaseActionInputSchema = z.object({
  leaseId: idSchema,
  ttlSeconds: z.number().int().min(5).max(300).optional(),
  /** Heartbeat: the operator is on the pane (tab shown, pane in view and focused or maximized). The API never passes it to the host. */
  present: z.boolean().optional()
});

export const browserControlLeaseResponseSchema = z.object({
  lease: browserControlLeaseSchema,
  /** The lease serves a sign-in, code or CAPTCHA handoff: while the operator is on the pane it is not idle (operator 2026-10-27). */
  presenceHold: z.boolean().optional()
});

export const browserCaptureJobStatusSchema = z.enum(["QUEUED", "RUNNING", "COMPLETED", "FAILED", "CANCELLED"]);
export const browserScreenshotCaptureOptionsSchema = z.object({
  kind: z.literal("SCREENSHOT"),
  format: z.enum(["PNG", "JPEG", "WEBP"]).default("PNG"),
  target: z.enum(["VIEWPORT", "FULL_PAGE", "ELEMENT"]).default("VIEWPORT"),
  selector: z.string().trim().min(1).max(1000).nullable().default(null),
  quality: z.number().int().min(1).max(100).nullable().default(null)
});
export const browserRecordingCaptureOptionsSchema = z.object({
  kind: z.literal("RECORDING"),
  format: z.literal("WEBM").default("WEBM"),
  maxDurationMs: z.number().int().min(250).max(1_800_000).default(30_000),
  maxBytes: z.number().int().min(1).max(1_073_741_824).default(1_073_741_824),
  frameIntervalMs: z.number().int().min(40).max(4_000).default(100)
});
export const browserCaptureOptionsSchema = z.discriminatedUnion("kind", [
  browserScreenshotCaptureOptionsSchema,
  browserRecordingCaptureOptionsSchema
]);

export const browserCaptureJobSchema = z.object({
  jobId: idSchema,
  sessionId: idSchema,
  paneId: idSchema,
  roomId: idSchema,
  requestedByType: browserControlHolderTypeSchema,
  requestedById: z.string().min(1).max(160),
  status: browserCaptureJobStatusSchema,
  options: browserCaptureOptionsSchema,
  progressPercent: z.number().int().min(0).max(100),
  statusReason: z.string().min(1).max(500).nullable(),
  artifactIds: z.array(idSchema).max(100).default([]),
  queuedAt: isoDateTimeSchema,
  startedAt: isoDateTimeSchema.nullable(),
  updatedAt: isoDateTimeSchema,
  completedAt: isoDateTimeSchema.nullable()
});

export const createBrowserCaptureJobInputSchema = browserCaptureJobSchema
  .omit({
    jobId: true,
    status: true,
    progressPercent: true,
    statusReason: true,
    artifactIds: true,
    queuedAt: true,
    startedAt: true,
    updatedAt: true,
    completedAt: true
  })
  .extend({ jobId: idSchema.optional() });

export const createBrowserCaptureJobRequestSchema = z.object({
  options: browserCaptureOptionsSchema
});

export const updateBrowserCaptureJobInputSchema = z
  .object({
    status: browserCaptureJobStatusSchema.optional(),
    progressPercent: z.number().int().min(0).max(100).optional(),
    statusReason: z.string().trim().min(1).max(500).nullable().optional(),
    artifactIds: z.array(idSchema).max(100).optional(),
    startedAt: isoDateTimeSchema.nullable().optional(),
    completedAt: isoDateTimeSchema.nullable().optional()
  })
  .refine(...atLeastOneField("Browser capture job update must include at least one field."));

export const browserCaptureJobResponseSchema = z.object({ job: browserCaptureJobSchema });

export const stopBrowserCaptureInputSchema = z.object({
  command: z.literal("STOP"),
  finalize: z.boolean().default(true)
});

export const cancelBrowserCaptureInputSchema = z.object({
  command: z.literal("CANCEL"),
  reason: z.string().trim().min(1).max(500).nullable().optional()
});

export const browserCaptureCommandInputSchema = z.discriminatedUnion("command", [
  stopBrowserCaptureInputSchema,
  cancelBrowserCaptureInputSchema
]);

export const browserCaptureSegmentStatusSchema = z.enum(["OPEN", "FINALIZED", "FAILED", "DISCARDED"]);

export const browserCaptureSegmentSchema = z.object({
  segmentId: idSchema,
  jobId: idSchema,
  sessionId: idSchema,
  sequence: z.number().int().min(0),
  status: browserCaptureSegmentStatusSchema,
  artifactId: idSchema.nullable(),
  storageUri: z.string().min(1).max(1000).nullable(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  byteSize: z.number().int().min(0).max(1_073_741_824),
  durationMs: z.number().int().min(0).max(1_800_000),
  frameCount: z.number().int().min(0),
  lastFrameSequence: z.number().int().min(0).nullable(),
  statusReason: z.string().min(1).max(500).nullable(),
  startedAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  finalizedAt: isoDateTimeSchema.nullable()
});

export const createBrowserCaptureSegmentInputSchema = browserCaptureSegmentSchema
  .omit({
    segmentId: true,
    sequence: true,
    status: true,
    artifactId: true,
    storageUri: true,
    sha256: true,
    byteSize: true,
    durationMs: true,
    frameCount: true,
    lastFrameSequence: true,
    statusReason: true,
    startedAt: true,
    updatedAt: true,
    finalizedAt: true
  })
  .extend({
    segmentId: idSchema.optional(),
    sequence: z.number().int().min(0).optional()
  });

export const updateBrowserCaptureSegmentInputSchema = z
  .object({
    status: browserCaptureSegmentStatusSchema.optional(),
    artifactId: idSchema.nullable().optional(),
    storageUri: z.string().trim().min(1).max(1000).nullable().optional(),
    sha256: z.string().trim().regex(/^[a-f0-9]{64}$/).nullable().optional(),
    byteSize: z.number().int().min(0).max(1_073_741_824).optional(),
    durationMs: z.number().int().min(0).max(1_800_000).optional(),
    frameCount: z.number().int().min(0).optional(),
    lastFrameSequence: z.number().int().min(0).nullable().optional(),
    statusReason: z.string().trim().min(1).max(500).nullable().optional(),
    finalizedAt: isoDateTimeSchema.nullable().optional()
  })
  .refine(...atLeastOneField("Browser capture segment update must include at least one field."));

export const browserCaptureSegmentListResponseSchema = z.object({
  jobId: idSchema,
  segments: z.array(browserCaptureSegmentSchema).max(10000)
});

export const browserHandoffStatusSchema = z.enum(["REQUESTED", "ACCEPTED", "COMPLETED", "EXPIRED", "CANCELLED"]);
export const browserOperatorRoleSchema = z.enum(["OPERATOR", "ADMIN"]);

export const browserHandoffRequestSchema = z.object({
  handoffRequestId: idSchema,
  sessionId: idSchema,
  paneId: idSchema,
  roomId: idSchema,
  requestedByType: browserControlHolderTypeSchema,
  requestedById: z.string().min(1).max(160),
  reason: z.string().min(1).max(500),
  status: browserHandoffStatusSchema,
  operatorUserId: idSchema.nullable(),
  operatorEmail: z.string().email().max(320).nullable(),
  operatorRole: browserOperatorRoleSchema.nullable(),
  controlLeaseId: idSchema.nullable(),
  requestedAt: isoDateTimeSchema,
  expiresAt: isoDateTimeSchema,
  acceptedAt: isoDateTimeSchema.nullable(),
  completedAt: isoDateTimeSchema.nullable(),
  expiredAt: isoDateTimeSchema.nullable(),
  cancelledAt: isoDateTimeSchema.nullable(),
  updatedAt: isoDateTimeSchema
});

export const createBrowserHandoffRequestInputSchema = browserHandoffRequestSchema
  .omit({
    handoffRequestId: true,
    status: true,
    operatorUserId: true,
    operatorEmail: true,
    operatorRole: true,
    controlLeaseId: true,
    requestedAt: true,
    expiresAt: true,
    acceptedAt: true,
    completedAt: true,
    expiredAt: true,
    cancelledAt: true,
    updatedAt: true
  })
  .extend({
    handoffRequestId: idSchema.optional(),
    reason: z.string().trim().min(1).max(500),
    // Up to 16 hours: a handoff asked during the operator's night waits for their morning (plan clipboard:9XSwTPyxXP1W).
    ttlSeconds: z.number().int().min(30).max(57_600).default(300)
  });

export const updateBrowserHandoffRequestInputSchema = z
  .object({
    status: browserHandoffStatusSchema,
    operatorUserId: idSchema.optional(),
    operatorEmail: z.string().trim().email().max(320).optional(),
    operatorRole: browserOperatorRoleSchema.optional(),
    controlLeaseId: idSchema.nullable().optional(),
    reason: z.string().trim().min(1).max(500).optional()
  })
  .superRefine((input, context) => {
    const operatorFields = [input.operatorUserId, input.operatorEmail, input.operatorRole];
    const operatorFieldCount = operatorFields.filter((value) => value !== undefined).length;
    if (operatorFieldCount !== 0 && operatorFieldCount !== operatorFields.length) {
      context.addIssue({
        code: "custom",
        message: "Authenticated browser handoff operator identity must include user id, email, and role."
      });
    }
    if (input.status === "ACCEPTED" && operatorFieldCount !== operatorFields.length) {
      context.addIssue({
        code: "custom",
        message: "Accepting a browser handoff requires authenticated operator identity."
      });
    }
  });

export const browserHandoffRequestResponseSchema = z.object({
  handoff: browserHandoffRequestSchema.nullable()
});

export const browserTimelineEventTypeSchema = z.enum([
  "NAVIGATION",
  "INPUT",
  "CONSOLE",
  "NETWORK",
  "FRAME",
  "MARKER",
  "ERROR"
]);
export const browserTimelineEventSummarySchema = z.object({
  eventId: idSchema,
  sessionId: idSchema,
  pageId: z.string().min(1).max(200).nullable(),
  sequence: z.number().int().min(0),
  type: browserTimelineEventTypeSchema,
  level: z.enum(["DEBUG", "INFO", "WARN", "ERROR"]),
  message: z.string().min(1).max(2000),
  frameIndex: z.number().int().min(0).nullable(),
  metadata: z.record(z.string(), z.unknown()).default({}),
  occurredAt: isoDateTimeSchema
});

export const browserDiagnosticsResponseSchema = z.object({
  sessionId: idSchema,
  events: z.array(browserTimelineEventSummarySchema).max(1000)
});

export const browserRecordingFrameSummarySchema = z.object({
  index: z.number().int().min(0),
  segmentSequence: z.number().int().min(0),
  segmentFrameIndex: z.number().int().min(0),
  capturedAt: isoDateTimeSchema,
  elapsedMs: z.number().int().min(0).max(1_800_000)
});

export const browserCaptureTimelineResponseSchema = z.object({
  jobId: idSchema,
  sessionId: idSchema,
  durationMs: z.number().int().min(0).max(1_800_000),
  frameCount: z.number().int().min(0),
  segmentCount: z.number().int().min(0).max(10_000),
  frames: z.array(browserRecordingFrameSummarySchema).max(100_000),
  events: z.array(browserTimelineEventSummarySchema).max(1000)
});

export const browserFrameSchema = z.object({
  sessionId: idSchema,
  paneId: idSchema,
  roomId: idSchema,
  status: browserSessionStatusSchema,
  viewport: browserSessionViewportSchema,
  currentUrl: z.string().url().nullable(),
  title: z.string().max(500).nullable(),
  screenshotDataUrl: z.string().startsWith("data:image/png;base64,").max(10 * 1024 * 1024).nullable(), // format: mime
  capturedAt: isoDateTimeSchema
});

export const browserFrameTokenSchema = z.object({
  paneId: idSchema,
  sessionId: idSchema,
  token: z.string().min(24).max(512),
  expiresAt: isoDateTimeSchema
});

export const browserStreamTicketResponseSchema = z
  .object({
    websocket: browserFrameTokenSchema
  })
  .strict();

export const browserStreamWebSocketClientMessageSchema = z.union([
  z.object({ type: z.literal("frameAck") }).strict(),
  z.object({ type: z.literal("input"), requestId: requestIdSchema, input: browserRuntimeInputSchema }).strict()
]);

export const browserStreamInputAckSchema = z.discriminatedUnion("ok", [
  z
    .object({
      type: z.literal("inputAck"),
      requestId: requestIdSchema,
      ok: z.literal(true),
      serverDurationMs: z.number().int().min(0).max(300_000)
    })
    .strict(),
  z
    .object({
      type: z.literal("inputAck"),
      requestId: requestIdSchema,
      ok: z.literal(false),
      serverDurationMs: z.number().int().min(0).max(300_000),
      error: z
        .object({
          code: z.string().min(1).max(80).regex(/^[A-Z0-9_]+$/),
          message: z.string().min(1).max(500)
        })
        .strict()
    })
    .strict()
]);

export const browserStreamWebSocketServerMessageSchema = z.union([
  z.object({ type: z.literal("viewport"), dimensions: browserViewportDimensionsSchema }).strict(),
  z
    .object({
      type: z.literal("ready"),
      paneId: idSchema,
      sessionId: idSchema,
      streamId: idSchema,
      encoding: z.literal("image/jpeg"),
      requestedMode: browserStreamModeSchema,
      resolvedMode: browserResolvedStreamModeSchema,
      framesPerSecond: z.number().int().min(0).max(60)
    })
    .strict(),
  browserStreamInputAckSchema,
  z
    .object({
      type: z.literal("audioReady"),
      paneId: idSchema,
      sessionId: idSchema,
      streamId: idSchema,
      encoding: z.literal("pcm_s16le"),
      sampleRate: z.number().int().min(8000).max(192000),
      channels: z.number().int().min(1).max(2)
    })
    .strict(),
  z
    .object({
      type: z.literal("error"),
      code: z.string().min(1).max(80).regex(/^[A-Z0-9_]+$/),
      message: z.string().min(1).max(500)
    })
    .strict()
]);

export const paneBrowserSessionResponseSchema = z.object({
  viewportDimensions: browserViewportDimensionsSchema.optional(),
  session: paneBrowserSessionSchema,
  frame: browserFrameSchema.nullable(),
  websocket: browserFrameTokenSchema.nullable()
});

export const browserBookmarkSchema = z.object({
  id: z.string().min(1).max(120),
  title: z.string().min(1).max(300),
  url: z.string().url(),
  addedAt: isoDateTimeSchema.nullable()
});

export const browserBookmarkListResponseSchema = z.object({
  sessionId: idSchema,
  paneId: idSchema,
  roomId: idSchema,
  bookmarks: z.array(browserBookmarkSchema).max(1000)
});

export const browserBookmarkImportResponseSchema = browserBookmarkListResponseSchema.extend({
  importedCount: z.number().int().min(0).max(500),
  skippedCount: z.number().int().min(0).max(10000)
});

export const createBrowserBookmarkInputSchema = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  url: z.string().trim().url().optional()
});

export const openBrowserBookmarkInputSchema = z.object({
  bookmarkId: z.string().trim().min(1).max(120)
});

const browserActionBaseSchema = z.object({
  sessionId: idSchema.optional()
});

export const browserNavigateInputSchema = browserActionBaseSchema.extend({
  url: z.string().trim().url()
});

export const browserSetViewportInputSchema = browserActionBaseSchema.extend({
  dimensions: browserViewportDimensionsSchema.optional(),
  viewport: browserSessionViewportSchema
});

export const browserToolActionInputSchema = z.discriminatedUnion("type", [
  browserActionBaseSchema.extend({
    type: z.literal("navigate"),
    url: z.string().trim().url()
  }),
  browserActionBaseSchema.extend({
    type: z.literal("screenshot")
  }),
  browserActionBaseSchema.extend({
    type: z.literal("extract_text")
  }),
  browserActionBaseSchema.extend({
    type: z.literal("click"),
    x: z.number().min(0).max(10000),
    y: z.number().min(0).max(10000)
  }),
  browserActionBaseSchema.extend({
    type: z.literal("type"),
    text: z.string().min(1).max(4000)
  }),
  browserActionBaseSchema.extend({
    type: z.literal("scroll"),
    deltaX: z.number().min(-10000).max(10000).default(0),
    deltaY: z.number().min(-10000).max(10000),
    // A point (both): the wheel scrolls what is under it, a drawer or an inner panel; without one, the page (scrollBrowserPage).
    x: z.number().min(0).max(10000).optional(),
    y: z.number().min(0).max(10000).optional()
  }),
  browserActionBaseSchema.extend({
    type: z.literal("set_viewport"),
    viewport: browserSessionViewportSchema
  }),
  // A key press: submit a form (Enter), move between controls (Tab, Shift+Tab), clear a field (Control+A, Backspace) or pick a
  // native dropdown option (arrows, Enter: the open list is not in any frame, so clicks cannot reach it); returns no page content.
  browserActionBaseSchema.extend({
    type: z.literal("press"),
    key: z.enum(["Enter", "Tab", "Shift+Tab", "Backspace", "Delete", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "Space", "Control+A"])
  }),
  // A screenshot with every form field, text area and editable area drawn as dots (the pane that filled a Vault page sees it).
  browserActionBaseSchema.extend({
    type: z.literal("masked_screenshot")
  }),
  browserActionBaseSchema.extend({
    type: z.literal("diagnostics"),
    includeNetwork: z.boolean().default(true),
    limit: z.number().int().min(1).max(500).default(100)
  }),
  browserActionBaseSchema.extend({
    type: z.literal("record"),
    durationMs: z.number().int().min(250).max(1_800_000).default(3_000),
    intervalMs: z.number().int().min(40).max(4_000).default(500),
    format: z.enum(["frames", "gif", "webm", "both"]).default("both")
  }),
  // The operator's live view only (option D, plan clipboard:gHaiX_8yanVA): Chrome draws an open native dropdown in a popup
  // no frame shows, so the view asks for it (`browserSelectStateSchema` as text) and draws its own list; the pick goes as keys.
  browserActionBaseSchema.extend({
    type: z.literal("select_state")
  }),
  browserActionBaseSchema.extend({
    type: z.literal("select_choose"),
    index: z.number().int().min(0).max(499)
  })
]);

/** An open native dropdown: its box in viewport pixels, option labels, disabled indexes, and whether labels were left out. */
export const browserSelectStateSchema = z.object({
  selectedIndex: z.number().int().min(-1),
  box: z.object({ x: z.number(), y: z.number(), width: z.number().min(0), height: z.number().min(0) }),
  labels: z.array(z.string().max(80)).max(500),
  disabled: z.array(z.number().int().min(0)).max(500),
  truncated: z.boolean()
});

export const browserToolActionTypeSchema = z.enum([
  "navigate",
  "screenshot",
  "extract_text",
  "click",
  "type",
  "scroll",
  "set_viewport",
  "press",
  "masked_screenshot",
  "diagnostics",
  "record",
  "select_state",
  "select_choose"
]);

export const browserToolActionResultSchema = z.object({
  session: paneBrowserSessionSchema,
  frame: browserFrameSchema.nullable(),
  text: z.string().max(20000).nullable().optional()
});

export const spaceBrowserToolIdSchema = z.enum([
  "browser:navigate",
  "browser:screenshot",
  "browser:extract_text",
  "browser:click",
  "browser:type",
  "browser:scroll",
  "browser:set_viewport",
  "browser:press",
  "browser:masked_screenshot",
  "browser:diagnostics",
  "browser:record"
]);

function expectedBrowserToolIdForAction(type: z.infer<typeof browserToolActionTypeSchema>): z.infer<typeof spaceBrowserToolIdSchema> | null {
  switch (type) {
    case "navigate":
      return "browser:navigate";
    case "screenshot":
      return "browser:screenshot";
    case "extract_text":
      return "browser:extract_text";
    case "click":
      return "browser:click";
    case "type":
      return "browser:type";
    case "scroll":
      return "browser:scroll";
    case "set_viewport":
      return "browser:set_viewport";
    case "press":
      return "browser:press";
    case "masked_screenshot":
      return "browser:masked_screenshot";
    case "diagnostics":
      return "browser:diagnostics";
    case "record":
      return "browser:record";
    // The live view's own dropdown list: no agent tool.
    case "select_state":
    case "select_choose":
      return null;
  }
}

export const spaceAgentBrowserActionRequestSchema = z
  .object({
    toolId: spaceBrowserToolIdSchema,
    targetPaneId: idSchema,
    action: browserToolActionInputSchema
  })
  .superRefine(toolIdMatchesAction("browser", expectedBrowserToolIdForAction));

export const spaceAgentBrowserActionEnvelopeSchema = z.object({
  version: z.literal(1),
  actions: z.array(spaceAgentBrowserActionRequestSchema).min(1).max(3)
});

export const spaceAgentBrowserActionBridgeRequestSchema = z.object({
  roomId: idSchema,
  agentPaneId: idSchema,
  agentSessionId: idSchema,
  roomAgentMissionId: idSchema.optional(),
  selectedToolIds: z.array(spaceBrowserToolIdSchema).max(50),
  actions: z.array(spaceAgentBrowserActionRequestSchema).min(1).max(3)
});

export const spaceAgentBrowserActionObservationSchema = z.object({
  sessionId: idSchema,
  paneId: idSchema,
  roomId: idSchema,
  actionType: browserToolActionTypeSchema,
  viewport: browserSessionViewportSchema,
  currentUrl: z.string().url().nullable(),
  title: z.string().max(500).nullable(),
  text: z.string().max(5000).nullable(),
  capturedAt: isoDateTimeSchema.nullable()
});

export const spaceAgentBrowserActionExecutionResultSchema = z.object({
  request: spaceAgentBrowserActionRequestSchema,
  status: z.enum(["EXECUTED", "BLOCKED", "FAILED"]),
  statusReason: z.string().min(1).max(500),
  observation: spaceAgentBrowserActionObservationSchema.nullable()
});

export const spaceAgentBrowserActionBridgeResponseSchema = z.object({
  results: z.array(spaceAgentBrowserActionExecutionResultSchema).max(3)
});

export const spaceCliBrowserSessionSummarySchema = z.object({
  signin: z.custom<SiteSignin>().nullable().optional(),
  /** The Google account the page's site wants (its sign-in recipe) and the account the tab runs in, in one line. */
  signinAccount: z.string().max(1000).nullable().optional(),
  /** Each tab with the Google account it runs in (operator nous_msg:05e5af9f81ec45caa1f50f1b), for an ADMIN's Google account panes. */
  tabAccounts: z.array(z.object({ pageId: z.string().max(200), isActive: z.boolean(), google: z.string().max(400) })).max(100).optional(),
  sessionId: idSchema,
  paneId: idSchema,
  roomId: idSchema,
  agentNumber: z.number().int().min(1).max(99),
  viewport: browserSessionViewportSchema,
  streamMode: browserStreamModeSchema.default("AUTO"),
  resolvedStreamMode: browserResolvedStreamModeSchema.default("PREVIEW"),
  controlState: browserControlStateSchema.default("UNCONTROLLED"),
  activePageId: z.string().max(200).nullable().default(null),
  pageCount: z.number().int().min(0).max(100).default(0),
  status: browserSessionStatusSchema,
  currentUrl: z.string().url().nullable(),
  title: z.string().max(500).nullable(),
  lastFrameAt: isoDateTimeSchema.nullable()
});

export const spaceCliBrowserContextResponseSchema = z.object({
  roomId: idSchema,
  cliPaneId: idSchema,
  cliSessionId: idSchema,
  browserSessions: z.array(spaceCliBrowserSessionSummarySchema).max(50),
  /** The room owner's Settings → Workspace → Rooms browser limits, read at this call. */
  limits: z.object({ browserPanesPerRoom: z.number().int(), openBrowserPanes: z.number().int(), tabsPerBrowser: z.number().int(), note: z.string() }).optional()
});

export const spaceCliBrowserSessionStartRequestSchema = z.object({
  targetPaneId: idSchema.optional(),
  /** Operator 14/12: always a new Browser pane (within Browser panes per room), so each subagent of one CLI pane gets its own. */
  newPane: z.boolean().optional(),
  /** Operator 14/12: a subagent's own tab, placed by Space in a Subagent Browser or a new one (browser-slot.ts); the answer's slot names it. */
  slot: z.boolean().optional(),
  /** With slot: an own browser (own cookies and sign-ins), e.g. a different account on the same site. */
  isolate: z.boolean().optional(),
  viewport: browserSessionViewportSchema.default("desktop"),
  streamMode: browserStreamModeSchema.default("AUTO"),
  targetUrl: z.string().trim().url().optional()
});

export const spaceCliBrowserSessionStartResponseSchema = z.object({
  session: spaceCliBrowserSessionSummarySchema,
  slot: z.object({ paneId: idSchema, pageId: z.string().min(1).max(200), placement: z.enum(["tab", "browser"]), reason: z.string().max(400) }).optional()
});

export const spaceCliBrowserActionBridgeRequestSchema = z.object({
  actions: z.array(spaceAgentBrowserActionRequestSchema).min(1).max(3),
  /** The tab these actions run in (space_browser_tabs): it is made active first, alone on its pane (operator 14/12, subagents' own tabs). */
  pageId: z.string().min(1).max(200).optional(),
  /** The operator's explicit order (its Nous message id) to open a reset page at a site whose stored sign-in works (nous_msg:fe72e061). */
  operatorOrder: z.string().regex(/^nous_msg:[A-Za-z0-9_-]{6,80}$/).optional()
});

export const spaceCliBrowserActionBridgeResponseSchema = spaceAgentBrowserActionBridgeResponseSchema;

const spaceCliBrowserJobCommandSchema = (type: "CAPTURE_STATUS" | "STOP_CAPTURE" | "CANCEL_CAPTURE") =>
  z.object({ type: z.literal(type), jobId: idSchema }).strict();
const spaceCliBrowserArtifactCommandSchema = (type: "PIN_ARTIFACT" | "UNPIN_ARTIFACT") =>
  z.object({ type: z.literal(type), artifactId: idSchema }).strict();

export const spaceTextCaptchaCommandSchema = z.object({
  type: z.literal("TEXT_CAPTCHA"),
  action: z.enum(["inspect", "answer"]).default("inspect"),
  pageId: z.string().min(1).max(200).optional(),
  checkpoint: z.string().uuid().optional(),
  // Same text transport budget as browser:type; letters/digits only, never keys or scripts.
  answer: z.string().min(1).max(4000).regex(/^[a-zA-Z0-9]+$/).optional()
}).strict().superRefine((value, ctx) => {
  if (value.action === "answer" ? !value.answer || !value.checkpoint : value.answer !== undefined || value.checkpoint !== undefined) {
    ctx.addIssue({ code: "custom", message: "answer requires the latest checkpoint and letters/digits; inspect takes neither." });
  }
});

// One fixed Alibaba Cloud slider ("Please slide to verify") attempt; no selectors, URLs or page content in or out.
export const spaceSliderCaptchaCommandSchema = z.object({
  type: z.literal("SLIDER_CAPTCHA"),
  pageId: z.string().min(1).max(200).optional()
}).strict();

// One fixed NetEase Yidun audio CAPTCHA operation (operator 16/11); no selectors, URLs, transcripts or page content in or out.
export const spaceAudioCaptchaCommandSchema = z.object({
  type: z.literal("AUDIO_CAPTCHA"),
  pageId: z.string().min(1).max(200).optional()
}).strict();

export const spaceCliBrowserCommandSchema = z.discriminatedUnion("type", [
  spaceTextCaptchaCommandSchema,
  spaceSliderCaptchaCommandSchema,
  spaceAudioCaptchaCommandSchema,
  z.object({
    type: z.literal("DEVTOOLS"),
    includeNetwork: z.boolean().default(true),
    limit: z.number().int().min(1).max(500).default(100)
  }).strict(),
  z.object({ type: z.literal("LIST_PAGES") }).strict(),
  z.object({
    type: z.literal("CREATE_PAGE"),
    url: z.string().trim().url().optional(),
    activate: z.boolean().default(true)
  }).strict(),
  z.object({ type: z.literal("ACTIVATE_PAGE"), pageId: z.string().trim().min(1).max(200) }).strict(),
  z.object({ type: z.literal("CLOSE_PAGE"), pageId: z.string().trim().min(1).max(200) }).strict(),
  z.object({ type: z.literal("SET_STREAM_MODE"), streamMode: browserStreamModeSchema }).strict(),
  z.object({
    type: z.literal("START_CAPTURE"),
    kind: z.enum(["SCREENSHOT", "RECORDING"]),
    durationMs: z.number().int().min(250).max(1_800_000).optional()
  }).strict(),
  spaceCliBrowserJobCommandSchema("CAPTURE_STATUS"),
  spaceCliBrowserJobCommandSchema("STOP_CAPTURE"),
  spaceCliBrowserJobCommandSchema("CANCEL_CAPTURE"),
  z.object({ type: z.literal("LIST_ARTIFACTS") }).strict(),
  spaceCliBrowserArtifactCommandSchema("PIN_ARTIFACT"),
  spaceCliBrowserArtifactCommandSchema("UNPIN_ARTIFACT"),
  z.object({
    type: z.literal("REQUEST_HANDOFF"),
    triedStored: z.boolean().optional(),
    /** The operator's explicit order (nous_msg id) for a reset or recovery handoff at a site whose stored sign-in works. */
    operatorOrder: z.string().regex(/^nous_msg:[A-Za-z0-9_-]{6,80}$/).optional(),
    kind: z.enum(["CAPTCHA", "LOGIN", "MFA", "OTHER"]),
    reason: z.string().trim().min(1).max(500),
    /** Operator 12/12 (stage 6): the job that waits on the handoff; required, here or as a purpose clause of the reason (PURPOSE_MISSING). */
    purpose: z.string().trim().min(10).max(200).optional()
  }).strict(),
  z.object({ type: z.literal("HANDOFF_STATUS") }).strict(),
  // Withdraws the agent's own request that no operator has taken yet (a wait that timed out, a wrong page).
  z.object({ type: z.literal("CANCEL_HANDOFF") }).strict(),
  // Takes the pane browser back from an operator who has not touched it for BROWSER_CONTROL_AGENT_RECLAIM_IDLE_MS (2 minutes).
  z.object({ type: z.literal("RECLAIM_CONTROL") }).strict(),
  // The room owner's saved Google sign-ins, as in the Browser pane's account menu.
  z.object({ type: z.literal("LIST_ACCOUNTS") }).strict(),
  z.object({
    type: z.literal("SELECT_ACCOUNT"),
    profileId: z.string().trim().min(1).max(200).nullable(),
    signIn: z.boolean().optional()
  }).strict(),
  // The pane browser's network route (plan clipboard:iLvBs5eOMZjF): a running browser restarts on it.
  z.object({ type: z.literal("SET_ROUTE"), route: freelanceEgressRouteSchema }).strict(),
  // The pane's own files into the active tab's file input (31/10): it writes into the page and reads nothing back, so the pane
  // holding a Vault fence may upload a CV after the password fill. No selector: a match count would be a read of the page.
  z.object({
    type: z.literal("UPLOAD_FILE"),
    paths: z.array(z.string().trim().min(1).max(1024)).min(1).max(10),
    index: z.number().int().min(0).max(99).optional()
  }).strict(),
  // A masked readout of the active tab (7/11 Oracle): path, title and visible messages, never a field; fenced pages too (browser-page-readout.ts).
  z.object({ type: z.literal("PAGE_READOUT") }).strict(),
  // The visible form controls of the active tab instead of a whole-page snapshot (browser-page-readout.ts pageForms); refused on fenced pages.
  z.object({ type: z.literal("PAGE_FORMS") }).strict()
]);

export const spaceCliBrowserCommandRequestSchema = z.object({
  targetPaneId: idSchema,
  /** As in the action bridge: the tab the command runs in, made active first. */
  pageId: z.string().min(1).max(200).optional(),
  command: spaceCliBrowserCommandSchema
}).strict();

export const browserFrameWebSocketServerMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("ready"),
    paneId: idSchema,
    sessionId: idSchema
  }),
  z.object({
    type: z.literal("frame"),
    frame: browserFrameSchema
  }),
  z.object({
    type: z.literal("status"),
    status: browserSessionStatusSchema,
    statusReason: z.string().min(1).max(500).nullable().optional()
  }),
  z.object({
    type: z.literal("error"),
    code: z.string().min(1).max(80),
    message: z.string().min(1).max(500)
  })
]);

export const spaceAgentSessionRecordSchema = z.object({
  dotId: dotIdSchema.nullable().optional(),
  sessionId: idSchema,
  paneId: idSchema,
  roomId: idSchema,
  source: z.literal("SPACE").default("SPACE"),
  status: agentPaneBindingStatusSchema,
  title: z.string().min(1).max(160),
  threadId: z.string().min(1).max(200).nullable(),
  selectedProviderId: z.string().min(1).max(120).nullable(),
  selectedModelId: z.string().min(1).max(160).nullable(),
  selectedModelConfigId: agentModelConfigIdSchema.nullable(),
  selectedProviderName: z.string().min(1).max(160).nullable(),
  selectedModelName: z.string().min(1).max(160).nullable(),
  selectedReasoningKey: z.string().min(1).max(80).nullable(),
  selectedToolIds: z.array(z.string().min(1).max(160)).max(50).nullable().default(null),
  permissionMode: permissionModeSchema.nullable().default(null),
  collaborationMode: collaborationModeSchema.nullable().default(null),
  isActive: z.boolean(),
  lastSyncedAt: isoDateTimeSchema.nullable(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema
});

export const createSpaceAgentSessionInputSchema = spaceAgentSessionRecordSchema
  .omit({
    source: true,
    threadId: true,
    status: true,
    isActive: true,
    lastSyncedAt: true,
    createdAt: true,
    updatedAt: true
  })
  .extend({
    sessionId: idSchema.optional(),
    threadId: z.string().min(1).max(200).nullable().optional(),
    permissionMode: permissionModeSchema.nullable().optional(),
    collaborationMode: collaborationModeSchema.optional(),
    status: agentPaneBindingStatusSchema.optional(),
    isActive: z.boolean().optional(),
    lastSyncedAt: isoDateTimeSchema.nullable().optional()
  });

export const updateSpaceAgentSessionInputSchema = z
  .object({
    paneId: idSchema.optional(),
    roomId: idSchema.optional(),
    status: agentPaneBindingStatusSchema.optional(),
    title: z.string().trim().min(1).max(160).optional(),
    threadId: z.string().trim().min(1).max(200).nullable().optional(),
    selectedProviderId: z.string().trim().min(1).max(120).nullable().optional(),
    selectedModelId: z.string().trim().min(1).max(160).nullable().optional(),
    selectedModelConfigId: agentModelConfigIdSchema.nullable().optional(),
    selectedProviderName: z.string().trim().min(1).max(160).nullable().optional(),
    selectedModelName: z.string().trim().min(1).max(160).nullable().optional(),
    selectedReasoningKey: z.string().trim().min(1).max(80).nullable().optional(),
    selectedToolIds: z.array(z.string().trim().min(1).max(160)).max(50).nullable().optional(),
    permissionMode: permissionModeSchema.nullable().optional(),
    collaborationMode: collaborationModeSchema.optional(),
    isActive: z.boolean().optional(),
    lastSyncedAt: isoDateTimeSchema.nullable().optional()
  })
  .refine(...atLeastOneField("Space agent session update must include at least one field."));

export const spaceAgentMessageRecordSchema = z.object({
  dotId: dotIdSchema.nullable().optional(),
  messageId: idSchema,
  sessionId: idSchema,
  runId: idSchema.nullable(),
  role: agentPaneMessageRoleSchema,
  content: z.string(),
  status: agentPaneMessageStatusSchema,
  clientRequestId: requestIdSchema.nullable().optional(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema
});

export const createSpaceAgentMessageInputSchema = spaceAgentMessageRecordSchema
  .omit({
    clientRequestId: true,
    dotId: true,
    messageId: true,
    createdAt: true,
    updatedAt: true
  })
  .extend({
    messageId: idSchema.optional(),
    runId: idSchema.nullable().optional(),
    status: agentPaneMessageStatusSchema.optional()
  });

export const updateSpaceAgentMessageInputSchema = z
  .object({
    runId: idSchema.nullable().optional(),
    content: z.string().optional(),
    status: agentPaneMessageStatusSchema.optional()
  })
  .refine(...atLeastOneField("Space agent message update must include at least one field."));

export const spaceAgentRunRecordSchema = z.object({
  dotId: dotIdSchema.nullable().optional(),
  ledger: agentRunLedgerSchema.nullable().optional(),
  clientRequestId: requestIdSchema.optional(),
  requestFingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  execution: agentRunExecutionContextSchema.nullable().optional(),
  runtimeModelAtStart: z.string().min(1).max(200).nullable().optional(),
  startedAt: isoDateTimeSchema.nullable().optional(),
  runId: idSchema,
  sessionId: idSchema,
  paneId: idSchema,
  roomId: idSchema,
  workflowId: idSchema,
  temporalRunId: z.string().min(1).max(160).nullable(),
  codexThreadId: z.string().min(1).max(200).nullable(),
  codexTurnId: z.string().min(1).max(200).nullable(),
  status: spaceAgentRunRecordStatusSchema,
  promptMessageId: idSchema,
  responseMessageId: idSchema,
  errorCode: z.string().min(1).max(160).nullable(),
  errorMessage: z.string().min(1).max(1000).nullable(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  completedAt: isoDateTimeSchema.nullable()
});

export const createSpaceAgentRunInputSchema = spaceAgentRunRecordSchema
  .omit({
    dotId: true,
    ledger: true,
    startedAt: true,
    runtimeModelAtStart: true,
    runId: true,
    temporalRunId: true,
    codexThreadId: true,
    codexTurnId: true,
    errorCode: true,
    errorMessage: true,
    createdAt: true,
    updatedAt: true,
    completedAt: true
  })
  .extend({
    runId: idSchema.optional(),
    temporalRunId: z.string().min(1).max(160).nullable().optional(),
    codexThreadId: z.string().min(1).max(200).nullable().optional(),
    codexTurnId: z.string().min(1).max(200).nullable().optional(),
    errorCode: z.string().min(1).max(160).nullable().optional(),
    errorMessage: z.string().min(1).max(1000).nullable().optional(),
    completedAt: isoDateTimeSchema.nullable().optional()
  });

export const updateSpaceAgentRunInputSchema = z
  .object({
    evaluation: agentRunEvaluationSchema.optional(),
    usage: agentRunMeasuredUsageSchema.optional(),
    cost: agentRunCostSchema.optional(),
    runtimeModelAtStart: z.string().min(1).max(200).nullable().optional(),
    temporalRunId: z.string().min(1).max(160).nullable().optional(),
    codexThreadId: z.string().min(1).max(200).nullable().optional(),
    codexTurnId: z.string().min(1).max(200).nullable().optional(),
    status: spaceAgentRunRecordStatusSchema.optional(),
    errorCode: z.string().min(1).max(160).nullable().optional(),
    errorMessage: z.string().min(1).max(1000).nullable().optional(),
    completedAt: isoDateTimeSchema.nullable().optional()
  })
  .refine(...atLeastOneField("Space agent run update must include at least one field."));

export const coderAgentProxyResourceSchema = z.enum([
  "chat",
  "chat-messages",
  "chat-prompts",
  "chat-stream",
  "chat-watch",
  "chat-queue",
  "chat-title",
  "chat-files",
  "chat-model-configs",
  "chat-provider-configs",
  "mcp-server-configs"
]);

export const coderAgentProxyMethodSchema = z.enum(["GET", "POST", "PATCH", "DELETE"]);

export const coderAgentProxyRequestSchema = z.object({
  resource: coderAgentProxyResourceSchema,
  method: coderAgentProxyMethodSchema,
  chatId: z.string().trim().min(1).max(200).optional(),
  queuedMessageId: z.coerce.number().int().positive().optional(),
  messageId: z.coerce.number().int().positive().optional(),
  query: z.record(z.string(), z.union([z.string().max(500), z.number(), z.boolean()])).default({}),
  body: z.unknown().optional()
});

export const providerSchema = z.object({
  id: z.string().min(1).max(120),
  displayName: z.string().min(1).max(120),
  type: z.enum(["SPACE_GATEWAY", "CODEX_LB", "OPENAI", "ANTHROPIC", "LOCAL", "CUSTOM"]),
  status: integrationStatusSchema,
  statusReason: z.string().max(500).nullable(),
  healthCheckedAt: isoDateTimeSchema.nullable(),
  maskedKeyPrefix: z.string().max(24).nullable(),
  baseUrl: z.string().url().nullable(),
  routeProfile: z.enum(["headroom", "direct-primary", "direct-auto", "direct-fallback", "openai-direct", "custom"]).nullable().default(null),
  backingProviderId: z.string().min(1).max(120).nullable().default(null),
  credentialRef: z.string().max(500).nullable().default(null),
  isBuiltIn: z.boolean().default(false)
});

export const providerSettingsSchema = z.object({
  defaultProviderId: z.string().min(1).max(120),
  titleGenerationModelId: z.string().min(1).max(160).nullable().default(null),
  titleGenerationReasoningEffort: reasoningEffortSchema.default("low"),
  updatedAt: isoDateTimeSchema
});

export const updateProviderSettingsInputSchema = z
  .object({
    defaultProviderId: z.string().trim().min(1).max(120).optional(),
    titleGenerationModelId: z.string().trim().min(1).max(160).nullable().optional(),
    titleGenerationReasoningEffort: reasoningEffortSchema.optional()
  })
  .refine(...atLeastOneField("Provider settings update must include at least one field."));

export const voiceTranscriptionMaxBytes = 25 * 1024 * 1024;
// Legacy ids remain accepted for a short compatibility window so an already-open
// browser tab can finish negotiating after the server upgrade. Settings only
// advertise gpt-live-transcribe and the API normalizes every request to it.
export const voiceTranscriptionModelSchema = z.enum([
  "gpt-transcribe",
  "gpt-live-transcribe",
  "gpt-4o-transcribe",
  "gpt-4o-mini-transcribe",
  "gpt-live-1.1",
  "gpt-live-1",
  "gpt-live-1-mini",
  "gpt-realtime-whisper",
  "whisper-1",
  "local-qwen3-greek",
  "local-sensevoice-small",
  "gemini-4-live",
  "gemini-3.8-live",
  "gemini-3.8-live-extended-thinking",
  "gemini-3.1-flash-live-preview",
  "gemini-2.5-flash-native-audio-latest",
  "gemini-2.5-flash",
  // gemini-2.0-flash-exp and amazon.nova-sonic-v1:0 are retired upstream; kept so saved settings still parse.
  "gemini-2.0-flash-exp",
  "amazon.nova-2-5-sonic",
  "amazon.nova-2-sonic-v1:0",
  "amazon.nova-sonic-v1:0"
]);
export const voiceModelVoiceSchema = z.enum([
  "alloy",
  "ash",
  "ballad",
  "coral",
  "echo",
  "sage",
  "shimmer",
  "bossa",
  "tempo",
  "marin",
  "cedar",
  "gleam",
  "Aoede",
  "Charon",
  "Fenrir",
  "Kore",
  "Puck",
  "en-US-Jenny",
  "Matthew",
  "Ruth",
  "Stephen",
  "Tiffany",
  "default"
]);
export const voiceTranscriptionLanguageSchema = z.enum(["auto", "el", "en"]);
export const voiceTranscriptionDelaySchema = z.enum(["minimal", "low", "medium", "high", "xhigh"]);
export const liveAudioProviderIdSchema = z.enum(["openai", "google", "amazon", "local", "vercel", "fish", "livekit", "cartesia", "murf", "assemblyai"]);

export const voiceTranscriptionSettingsSchema = z.object({
  enabled: z.boolean(),
  statusReason: z.string().min(1).max(500),
  defaultProvider: liveAudioProviderIdSchema.optional(),
  providerOptions: z.array(liveAudioProviderIdSchema).optional(),
  defaultModel: voiceTranscriptionModelSchema,
  modelOptions: z.array(voiceTranscriptionModelSchema).min(1).max(20),
  defaultVoice: voiceModelVoiceSchema.optional(),
  voiceOptions: z.array(voiceModelVoiceSchema).min(1).max(20).optional(),
  defaultLanguage: voiceTranscriptionLanguageSchema,
  languageOptions: z.array(voiceTranscriptionLanguageSchema).min(1).max(10),
  defaultDelay: voiceTranscriptionDelaySchema,
  delayOptions: z.array(voiceTranscriptionDelaySchema).min(1).max(10),
  maxBytes: z.number().int().min(1).max(voiceTranscriptionMaxBytes),
  maxDurationMs: z.number().int().min(1000).max(5 * 60 * 1000),
  updatedAt: isoDateTimeSchema
});

export const voiceTranscriptionRequestFieldsSchema = z.object({
  model: voiceTranscriptionModelSchema.optional(),
  language: voiceTranscriptionLanguageSchema.default("auto")
});

export const voiceTranscriptionResponseSchema = z.object({
  text: z.string().max(20000),
  model: voiceTranscriptionModelSchema,
  language: voiceTranscriptionLanguageSchema,
  durationMs: z.number().int().min(0),
  byteSize: z.number().int().min(1).max(voiceTranscriptionMaxBytes),
  mimeType: z.string().min(1).max(120)
});

export const openAiModelsResponseSchema = z.object({
  models: z.array(z.string().min(1).max(120)).min(1).max(500)
});


const voiceSessionDescriptionSchema = z.string()
  .min(32)
  .max(100000)
  .refine((value) => value.trim().length >= 32, "Session description is invalid.");

export const voiceRealtimeSessionRequestSchema = z.object({
  provider: liveAudioProviderIdSchema.optional().default("openai"),
  transport: z.enum(["webrtc", "websocket"]).optional(),
  offerSdp: voiceSessionDescriptionSchema.optional(),
  model: z.string().trim().min(1).max(120).optional(),
  language: voiceTranscriptionLanguageSchema.default("auto"),
  delay: voiceTranscriptionDelaySchema.optional(),
  voice: voiceModelVoiceSchema.optional(),
  opening: z.string().max(500).optional(),
  prompt: z.string().max(40000).optional(),
  delegatedModel: z.string().max(120).optional(),
  delegatedType: z.enum(["responses", "client"]).optional(),
  delegatedReasoningEffort: z.enum(["minimal", "low", "medium", "high", "xhigh"]).optional(),
  delegatedWebSearch: z.boolean().optional(),
  delegatedPrompt: z.string().max(40000).optional(),
  tools: z.array(z.record(z.string(), z.unknown())).optional()
});

export const voiceRealtimeSessionResponseSchema = z.object({
  protocol: z.enum(["gpt-live", "openai-realtime", "openai-transcription", "gateway-realtime", "google-live", "fish-cascade", "grant-cascade"]).optional(),
  answerSdp: voiceSessionDescriptionSchema.optional(),
  websocketUrl: z.string().optional(),
  sessionId: z.string().optional(),
  provider: liveAudioProviderIdSchema.optional(),
  model: z.string().optional(),
  delegatedModel: z.string().optional(),
  /** Models Space used instead of the selected ones because those did not work. */
  fallbacks: z.array(z.object({
    kind: z.enum(["voice", "delegated"]),
    requested: z.string(),
    used: z.string(),
    reason: z.string()
  })).optional(),
  token: z.string().optional(),
  expiresAt: z.number().optional()
});

export const voiceRealtimeDelegateRequestSchema = z.object({
  query: z.string().min(1).max(5000),
  roomId: z.string().max(120).optional(),
  tools: z.array(z.record(z.string(), z.unknown())).optional()
});

export const voiceRealtimeDelegateResponseSchema = z.object({
  toolCall: z.object({
    name: z.string(),
    args: z.record(z.string(), z.unknown())
  }).nullable(),
  message: z.string().nullable(),
  telemetry: z.object({
    provider: z.enum(["gateway", "google", "vercel", "openai"]).nullable(),
    model: z.string().nullable(),
    latencyMs: z.number().int().min(0),
    attempt: z.number().int().min(0),
    estimatedCostUsd: z.number().nonnegative().nullable(),
    routing: z.enum(["delegate", "jev-read"]).optional()
  }).optional()
});

export const voiceRealtimeHistoryItemSchema = z.object({
  id: z.string().optional(),
  role: z.enum(["user", "assistant", "system", "tool"]),
  text: z.string(),
  timestamp: z.string(),
  createdAtMs: z.number().optional(),
  toolName: z.string().optional(),
  toolArgs: z.string().optional(),
  toolOutput: z.string().optional()
});

export const voiceRealtimeHistoryResponseSchema = z.object({
  ok: z.boolean(),
  roomId: z.string().optional(),
  items: z.array(voiceRealtimeHistoryItemSchema)
});

export const createProviderInputSchema = z.object({
  id: z.string().trim().min(1).max(120).regex(/^[a-zA-Z0-9._:-]+$/),
  displayName: z.string().trim().min(1).max(120),
  type: z.enum(["SPACE_GATEWAY", "CODEX_LB", "OPENAI", "ANTHROPIC", "LOCAL", "CUSTOM"]).default("CUSTOM"),
  baseUrl: z.string().trim().url().nullable().optional(),
  routeProfile: providerSchema.shape.routeProfile.optional(),
  backingProviderId: z.string().trim().min(1).max(120).nullable().optional(),
  credentialRef: z.string().trim().max(500).nullable().optional()
});

export const updateProviderInputSchema = z
  .object({
    displayName: z.string().trim().min(1).max(120).optional(),
    type: z.enum(["SPACE_GATEWAY", "CODEX_LB", "OPENAI", "ANTHROPIC", "LOCAL", "CUSTOM"]).optional(),
    baseUrl: z.string().trim().url().nullable().optional(),
    routeProfile: providerSchema.shape.routeProfile.optional(),
    backingProviderId: z.string().trim().min(1).max(120).nullable().optional(),
    credentialRef: z.string().trim().max(500).nullable().optional()
  })
  .refine(...atLeastOneField("Provider update must include at least one field."));

export const modelSchema = z.object({
  id: z.string().min(1).max(160),
  providerId: z.string().min(1).max(120),
  runtimeId: z.string().min(1).max(160).nullable().optional(),
  displayName: z.string().min(1).max(160),
  status: integrationStatusSchema,
  contextWindow: z.number().int().positive().nullable(),
  supportsTools: z.boolean(),
  supportsVision: z.boolean(),
  supportsRealtime: z.boolean(),
  supportsReasoning: z.boolean(),
  defaultReasoningEffort: z.enum(["none", "minimal", "low", "medium", "high", "xhigh"]).nullable()
});

export const providerValidationResultSchema = z.object({
  providerId: z.string().min(1).max(120),
  status: integrationStatusSchema,
  code: z.enum(["MISSING_CONFIG", "KEY_NAME_NOT_DEDICATED", "KEY_FILE_UNREADABLE", "SMOKE_FAILED", "VERIFIED"]),
  statusReason: z.string().min(1).max(500),
  checkedAt: isoDateTimeSchema,
  maskedKeyPrefix: z.string().max(24).nullable(),
  credentialLabel: z.string().max(160).nullable(),
  modelCount: z.number().int().min(0).nullable(),
  models: z.array(modelSchema).max(200).optional()
});

export const codexAppServerTransportSchema = z.enum(["stdio", "unix", "websocket", "off"]);
export const codexAppServerStatusValueSchema = z.enum(["DISABLED", "READY", "ERROR"]);
export const codexAppServerReasonCodeSchema = z.enum([
  "DISABLED_BY_DEFAULT",
  "TRANSPORT_OFF",
  "CONFIG_SAFE",
  "INVALID_COMMAND",
  "INVALID_TRANSPORT",
  "HOME_PATH_NOT_ABSOLUTE",
  "KEY_FILE_PATH_NOT_ABSOLUTE",
  "KEY_FILE_UNREADABLE",
  "KEY_FILE_EMPTY",
  "SOCKET_PATH_NOT_ABSOLUTE",
  "WEBSOCKET_URL_REQUIRED",
  "WEBSOCKET_URL_INVALID",
  "WEBSOCKET_NON_LOOPBACK_FORBIDDEN"
]);

export const codexAppServerSchemaManifestSchema = z.object({
  schemaVersion: z.literal(1),
  codexCliVersion: z.string().min(1).max(120),
  generatedAt: isoDateTimeSchema,
  jsonSchemaFileCount: z.number().int().min(1),
  typeScriptFileCount: z.number().int().min(1),
  jsonSchemaBundleSha256: z.string().regex(/^[a-f0-9]{64}$/),
  typeScriptIndexSha256: z.string().regex(/^[a-f0-9]{64}$/)
});

export const codexAppServerStatusSchema = z.object({
  id: z.literal("codex-app-server"),
  status: codexAppServerStatusValueSchema,
  reasonCode: codexAppServerReasonCodeSchema,
  statusReason: z.string().min(1).max(500),
  transport: codexAppServerTransportSchema,
  command: z.string().min(1).max(500).nullable(),
  socketPath: z.string().min(1).max(500).nullable(),
  websocketUrl: z.string().url().nullable(),
  schemasGenerated: z.boolean(),
  schemaManifest: codexAppServerSchemaManifestSchema.nullable().default(null),
  lastCheckedAt: isoDateTimeSchema
});

export const codexAppServerHandshakeResultSchema = z.object({
  id: z.literal("codex-app-server"),
  status: z.enum(["DISABLED", "ERROR", "VERIFIED"]),
  code: z.enum([
    "ADAPTER_DISABLED",
    "CONFIG_UNSAFE",
    "SCHEMAS_MISSING",
    "STDIO_SPAWN_NOT_ENABLED",
    "TRANSPORT_NOT_IMPLEMENTED",
    "HANDSHAKE_FAILED",
    "HANDSHAKE_OK"
  ]),
  message: z.string().min(1).max(500),
  transport: codexAppServerTransportSchema,
  startedAt: isoDateTimeSchema,
  finishedAt: isoDateTimeSchema,
  durationMs: z.number().int().min(0),
  serverInfo: z.record(z.string(), z.unknown()).nullable().default(null)
});

export const codexAppServerHandshakeCheckSchema = codexAppServerHandshakeResultSchema.extend({
  checkId: idSchema,
  traceId: requestIdSchema,
  actorUserId: idSchema.nullable(),
  schemasGenerated: z.boolean(),
  schemaManifest: codexAppServerSchemaManifestSchema.nullable().default(null),
  checkedAt: isoDateTimeSchema
});

export const codexAppServerTurnSmokeInputSchema = z.object({
  prompt: z.string().trim().min(1).max(500).default("Reply with exactly: space-ok"),
  model: z.string().trim().min(1).max(160).optional()
});

export const codexAppServerTurnStatusSchema = z.enum(["completed", "interrupted", "failed", "inProgress"]);

export const codexAppServerTurnSmokeResultSchema = z.object({
  id: z.literal("codex-app-server"),
  status: z.enum(["DISABLED", "ERROR", "VERIFIED"]),
  code: z.enum([
    "ADAPTER_DISABLED",
    "CONFIG_UNSAFE",
    "SCHEMAS_MISSING",
    "STDIO_SPAWN_NOT_ENABLED",
    "TURN_SMOKE_NOT_ENABLED",
    "TRANSPORT_NOT_IMPLEMENTED",
    "THREAD_START_FAILED",
    "TURN_START_FAILED",
    "TURN_COMPLETION_FAILED",
    "TURN_COMPLETED"
  ]),
  message: z.string().min(1).max(500),
  transport: codexAppServerTransportSchema,
  startedAt: isoDateTimeSchema,
  finishedAt: isoDateTimeSchema,
  durationMs: z.number().int().min(0),
  threadId: z.string().min(1).max(200).nullable(),
  turnId: z.string().min(1).max(200).nullable(),
  turnStatus: codexAppServerTurnStatusSchema.nullable(),
  notificationCount: z.number().int().min(0),
  completedNotificationSeen: z.boolean()
});

export const codexAppServerTurnSmokeCheckSchema = codexAppServerTurnSmokeResultSchema.extend({
  checkId: idSchema,
  traceId: requestIdSchema,
  actorUserId: idSchema.nullable(),
  schemasGenerated: z.boolean(),
  schemaManifest: codexAppServerSchemaManifestSchema.nullable().default(null),
  model: z.string().max(160).nullable(),
  checkedAt: isoDateTimeSchema
});

export const codexHistoryItemSchema = z.object({
  id: z.string().min(1).max(200),
  rolloutPath: z.string().min(1).max(1000).nullable(),
  title: z.string().min(1).max(300),
  preview: z.string().max(2000),
  model: z.string().min(1).max(160).nullable(),
  reasoningEffort: reasoningEffortSchema.nullable(),
  cwd: z.string().min(1).max(1000).nullable(),
  archived: z.boolean(),
  source: z.string().min(1).max(120).nullable(),
  modelProvider: z.string().min(1).max(120).nullable(),
  threadSource: z.string().min(1).max(120).nullable(),
  firstUserMessage: z.string().max(2000),
  updatedAt: isoDateTimeSchema.nullable(),
  recencyAt: isoDateTimeSchema.nullable()
});

export const codexHistoryResponseSchema = z.object({
  data: z.array(codexHistoryItemSchema).max(100),
  totalItems: z.number().int().min(0),
  visibleItems: z.number().int().min(0),
  pagination: paginationSchema.optional(),
  checkedAt: isoDateTimeSchema
});

export const cliTaskHistoryItemSchema = z.object({
  id: idSchema,
  taskId: idSchema,
  revisionId: idSchema,
  title: z.string().min(1).max(300),
  runtimeId: z.string().min(1).max(160),
  providerId: z.string().min(1).max(120),
  providerLabel: z.string().min(1).max(160),
  modelProvider: z.string().min(1).max(120),
  preview: z.string().max(2000),
  firstUserMessage: z.string().max(2000),
  cwd: z.string().min(1).max(1000).nullable(),
  model: z.string().min(1).max(160).nullable(),
  reasoningEffort: cliReasoningEffortSchema.nullable(),
  updatedAt: isoDateTimeSchema,
  recencyAt: isoDateTimeSchema,
  archived: z.literal(false),
  source: z.literal("space"),
  threadSource: z.string().min(1).max(160),
  rolloutPath: z.null()
});

export const cliTaskHistoryResponseSchema = z.object({
  threads: z.array(cliTaskHistoryItemSchema).max(100),
  total: z.number().int().min(0),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1).max(100)
});

export const agentSessionOpenerSchema = z.enum(["operator", "nous", "copilot"]);
export type AgentSessionOpener = z.infer<typeof agentSessionOpenerSchema>;

export const agentSessionHistoryItemSchema = z.object({
  id: z.string().min(1).max(200),
  kind: z.enum(["codex", "cli"]),
  threadId: z.string().min(1).max(200).nullable().default(null),
  taskId: z.string().min(1).max(200).nullable().default(null),
  title: z.string().min(1).max(300),
  preview: z.string().max(2000),
  providerLabel: z.string().min(1).max(160),
  model: z.string().min(1).max(160).nullable(),
  modelProvider: z.string().min(1).max(120).nullable(),
  cwd: z.string().min(1).max(1000).nullable(),
  source: z.string().min(1).max(120).nullable(),
  threadSource: z.string().min(1).max(160).nullable(),
  firstUserMessage: z.string().max(2000),
  archived: z.boolean(),
  updatedAt: isoDateTimeSchema.nullable(),
  recencyAt: isoDateTimeSchema.nullable(),
  status: z.enum(["active", "completed"]).default("completed"),
  isCompleted: z.boolean().default(true),
  /** Space CLI sessions only: the room the pane is in, whether the pane is closed and who opened it. */
  roomId: idSchema.nullable().default(null),
  paneClosed: z.boolean().default(false),
  openedBy: agentSessionOpenerSchema.nullable().default(null)
});

export const agentSessionIntervalSchema = z.enum(["all", "today", "24h", "3d", "7d"]);
export type AgentSessionInterval = z.infer<typeof agentSessionIntervalSchema>;

export const agentSessionStatusFilterSchema = z.enum(["all", "active", "completed", "closed"]);
export type AgentSessionStatusFilter = z.infer<typeof agentSessionStatusFilterSchema>;

export const agentSessionHistoryResponseSchema = z.object({
  data: z.array(agentSessionHistoryItemSchema).max(100),
  totalItems: z.number().int().min(0),
  visibleItems: z.number().int().min(0),
  checkedAt: isoDateTimeSchema
});

export const agentSessionHistoryQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(100).optional(),
    includeArchived: z
      .union([z.boolean(), z.enum(["true", "false"])])
      .default(false)
      .transform((value) => value === true || value === "true"),
    q: z.string().max(300).optional(),
    interval: agentSessionIntervalSchema.optional().default("all"),
    status: agentSessionStatusFilterSchema.optional().default("all"),
    roomId: idSchema.optional(),
    openedBy: agentSessionOpenerSchema.optional()
  })
  .strict()
  .transform((input) => ({
    page: input.page ?? 1,
    pageSize: input.pageSize ?? 50,
    includeArchived: input.includeArchived,
    q: input.q?.trim() || undefined,
    interval: input.interval ?? "all",
    status: input.status ?? "all",
    roomId: input.roomId,
    openedBy: input.openedBy
  }));

export const codexThreadPresentationSchema = z.enum(["raw", "chat"]);
export const codexThreadQuerySchema = z.object({
  presentation: codexThreadPresentationSchema.default("raw")
});

export const codexThreadItemSchema = z.object({
  id: z.string().min(1).max(200),
  kind: z.enum(["metadata", "message", "event", "reasoning", "tool_call", "tool_result"]),
  role: z.enum(["user", "assistant", "system", "tool"]).nullable(),
  content: z.string(),
  toolName: z.string().min(1).max(200).nullable().default(null),
  rawType: z.string().min(1).max(120).nullable().default(null),
  /** The exit code a command's output names. */
  exitCode: z.number().int().optional(),
  createdAt: isoDateTimeSchema.nullable()
});

export const codexThreadResponseSchema = z.object({
  thread: codexHistoryItemSchema,
  items: z.array(codexThreadItemSchema).max(1000),
  checkedAt: isoDateTimeSchema
});

export const cliTaskResumeModeSchema = z.enum(["NATIVE_RESUME", "CROSS_RUNTIME_SHARE", "SPACE_FALLBACK"]);

export const resumePaneCliSessionResponseSchema = paneCliSessionResponseSchema.extend({
  pane: paneSchema,
  mode: cliTaskResumeModeSchema,
  focusExisting: z.boolean().optional()
});

export const codexEnvironmentLbUsageSchema = z.object({
  allAccountsRemainingPercent: z.number().min(0).max(100).nullable(),
  activeAccountsRemainingPercent: z.number().min(0).max(100).nullable(),
  routeMode: z.enum(["direct", "headroom"]).nullable(),
  routeTargetMode: z.enum(["primary", "fallback", "auto"]).nullable(),
  upstream: z.string().min(1).max(160).nullable(),
  source: z.string().min(1).max(200).nullable(),
  error: z.string().min(1).max(500).nullable(),
  checkedAt: isoDateTimeSchema
});

export const codexEnvironmentSpaceStatsSchema = z.object({
  roomCount: z.number().int().min(0),
  agentPaneCount: z.number().int().min(0),
  activeAgentPaneCount: z.number().int().min(0),
  cliPaneCount: z.number().int().min(0),
  chatPaneCount: z.number().int().min(0),
  browserPaneCount: z.number().int().min(0),
  checkedAt: isoDateTimeSchema
});

const nullableUsagePercentSchema = z.number().min(0).max(100).nullable();
const nullableByteCountSchema = z.number().int().min(0).nullable();

export const codexEnvironmentHostStatsSchema = z.object({
  cliSessions: z.object({
    active: z.number().int().min(0),
    attached: z.number().int().min(0),
    detached: z.number().int().min(0),
    status: z.enum(["OK", "PARTIAL"])
  }),
  cpu: z.object({
    usagePercent: nullableUsagePercentSchema,
    coreCount: z.number().int().min(1).nullable()
  }),
  memory: z.object({
    usedBytes: nullableByteCountSchema,
    totalBytes: nullableByteCountSchema,
    usagePercent: nullableUsagePercentSchema
  }),
  swap: z.object({
    usedBytes: nullableByteCountSchema,
    totalBytes: nullableByteCountSchema,
    usagePercent: nullableUsagePercentSchema
  }),
  apiStartedAt: isoDateTimeSchema,
  sampledAt: isoDateTimeSchema
});

export const codexEnvironmentSchema = z.object({
  codexHome: z.string().min(1).max(1000),
  stateDbPath: z.string().min(1).max(1000),
  isCodexEnabled: z.boolean().optional(),
  /** False while the native pane agent runtime is off (e.g. SPACE_AGENT_PANE_ENABLED unset on a public install): Create hides the chat pane. */
  isChatPaneReady: z.boolean().optional(),
  config: z.object({
    modelProvider: z.string().min(1).max(120).nullable(),
    model: z.string().min(1).max(160).nullable(),
    reasoningEffort: reasoningEffortSchema.nullable()
  }),
  mcpServers: z.array(z.string().min(1).max(160)).max(200),
  skillCount: z.number().int().min(0),
  pluginCount: z.number().int().min(0),
  memories: z.object({
    generateMemories: z.boolean().nullable(),
    useMemories: z.boolean().nullable()
  }),
  features: z.object({
    plugins: z.boolean().nullable(),
    memories: z.boolean().nullable()
  }),
  lbUsage: codexEnvironmentLbUsageSchema.optional(),
  spaceStats: codexEnvironmentSpaceStatsSchema.optional(),
  hostStats: codexEnvironmentHostStatsSchema.optional(),
  checkedAt: isoDateTimeSchema
});

const nullableToolbarPercentSchema = z.number().min(0).max(100).nullable();
// subscriptionQuotaAtReset's answer on the usage routes (plan clipboard:FDitYcI63D9R: the Nous app shows the pickers' figure).
const quotaAtResetSchema = z.object({
  scope: z.string().max(40).nullable(),
  percent: z.number().min(0).max(100),
  /** The share free now (quotaLeftAtReset, 7/11); optional so an API from before it still parses. */
  now: z.number().min(0).max(100).optional(),
  accounts: z.number().int().min(1),
  resetAt: isoDateTimeSchema,
  points: z.number(),
  pace: z.enum(["AHEAD", "ON", "UNDER"]),
  /** Codex weekly reset credits left in the pool: each one more fresh week (`quotaResetCredits`, operator 2/11 15:38 BKK). */
  resetCredits: z.object({ credits: z.number().int().min(1), accounts: z.number().int().min(1), weekPercent: z.number().min(0) }).strict().optional()
}).strict();
const toolbarByteCountSchema = z.number().int().min(0);

export const codexUsageAccountSchema = z
  .object({
    id: z.string().min(1).max(160),
    label: z.string().min(1).max(200),
    fiveHourRemainingPercent: nullableToolbarPercentSchema,
    weeklyRemainingPercent: nullableToolbarPercentSchema,
    fiveHourResetAt: isoDateTimeSchema.nullable().optional(),
    weeklyResetAt: isoDateTimeSchema.nullable().optional(),
    sampledAt: isoDateTimeSchema.nullable(),
    planType: z.string().max(60).nullable().optional(),
    /** Weekly reset credits left (the "Resets N" button): each one is a fresh week for the account (operator 2/11 15:38 BKK). */
    resetCredits: z.number().int().min(0).nullable().optional()
  })
  .strict();

export const codexUsageAccountListSchema = z
  .object({
    data: z.array(codexUsageAccountSchema),
    pagination: paginationSchema,
    source: z.string().min(1).max(160),
    isStale: z.boolean(),
    error: z.string().min(1).max(500).nullable(),
    checkedAt: isoDateTimeSchema,
    atReset: z.array(quotaAtResetSchema).max(2).optional()
  })
  .strict();

export const antigravityUsageGroupSchema = z
  .object({
    displayName: z.string().min(1).max(120),
    description: z.string().max(500).nullable().optional(),
    fiveHourRemainingPercent: nullableToolbarPercentSchema,
    fiveHourResetAt: isoDateTimeSchema.nullable().optional(),
    weeklyRemainingPercent: nullableToolbarPercentSchema,
    weeklyResetAt: isoDateTimeSchema.nullable().optional()
  })
  .strict();

export const antigravityUsageAccountSchema = z
  .object({
    id: z.string().min(1).max(160),
    label: z.string().min(1).max(200),
    email: z.string().email().nullable(),
    tier: z.string().max(120).nullable().optional(),
    status: z.enum(["CONNECTED", "UNLICENSED", "EXPIRED", "ERROR"]),
    gemini: antigravityUsageGroupSchema,
    claude: antigravityUsageGroupSchema,
    // Every quota group Google reports for a connected account, in Google's order ("gemini", "claude", then Google's own bucket id,
    // e.g. "gemini-argon-wtu" for Gemini 4 Argon). Absent for an account Google did not answer for; a group Google drops is not listed.
    groups: z.array(antigravityUsageGroupSchema.extend({ id: z.string().min(1).max(120) })).optional(),
    // Why Space Gateway keeps an `outOfRotation` account out (operator 30/11: show it next to the account).
    gatewayStatus: z.enum(["PAUSED", "DEACTIVATED", "REAUTH_REQUIRED"]).optional(),
    sampledAt: isoDateTimeSchema.nullable()
  })
  .strict();

export const antigravityUsageAccountListSchema = z
  .object({
    data: z.array(antigravityUsageAccountSchema).max(100),
    outOfRotation: z.array(antigravityUsageAccountSchema).max(100).optional(),
    // Gateway membership and its per-group readings. Omitted when the inventory could not be read.
    gatewayAccounts: z.array(antigravityUsageAccountSchema.extend({ profileId: cliAccountProfileIdSchema.optional() })).optional(),
    pagination: paginationSchema,
    source: z.string().min(1).max(160),
    isStale: z.boolean(),
    error: z.string().min(1).max(500).nullable(),
    checkedAt: isoDateTimeSchema,
    atReset: z.array(quotaAtResetSchema).max(2).optional()
  })

// One Claude account Space Gateway routes to, as the gateway holds it: a limited account counts as
// used up until the gateway releases it.
export const claudeGatewayPoolAccountSchema = z
  .object({
    label: z.string().min(1).max(120),
    signInRequired: z.boolean(),
    fiveHourRemainingPercent: nullableToolbarPercentSchema,
    fiveHourResetAt: isoDateTimeSchema.nullable(),
    weeklyRemainingPercent: nullableToolbarPercentSchema,
    weeklyResetAt: isoDateTimeSchema.nullable(),
    /** Reset credits that give a fresh week (`gatewayWeekResetCredits`). */
    resetCredits: z.number().int().min(0).optional()
  })
  .strict();

export const claudeUsageAccountSchema = z
  .object({
    id: cliAccountProfileIdSchema,
    label: z.string().min(1).max(200),
    email: z.string().email().nullable(),
    plan: z.string().max(120).nullable(),
    // GATEWAY: requests go through Space Gateway, which picks one of its pooled Claude accounts. NOT_CONNECTED with
    // figures: the profile has no sign-in, and they are Space Gateway's sample of the account its .claude.json names.
    status: z.enum(["CONNECTED", "NOT_CONNECTED", "EXPIRED", "API_KEY", "GATEWAY", "ERROR"]),
    fiveHourRemainingPercent: nullableToolbarPercentSchema,
    fiveHourResetAt: isoDateTimeSchema.nullable(),
    weeklyRemainingPercent: nullableToolbarPercentSchema,
    weeklyResetAt: isoDateTimeSchema.nullable(),
    weeklyScope: z.string().max(60).nullable(),
    sampledAt: isoDateTimeSchema.nullable(),
    // GATEWAY only: the accounts the gateway routes to (paused and deactivated ones excluded); absent when unknown.
    pool: z.array(claudeGatewayPoolAccountSchema).optional(),
    // The Space Gateway account holding this profile's e-mail (the Resources "Resets N" button spends on it) and its
    // reset credits that give a fresh week (`gatewayWeekResetCredits`, operator nous_msg:2cdc2f9a); absent when the gateway holds none.
    gatewayAccountId: z.string().nullable().optional(),
    resetCredits: z.number().int().min(0).nullable().optional(),
    // API_KEY only: whether the key answered Anthropic's free model list (null: not reachable), and whether Space Gateway
    // holds a Claude API key as its fallback for when every pooled account is out of quota; absent when unknown.
    apiKeyVerified: z.boolean().nullable().optional(),
    gatewayFallback: z.enum(["ON", "OFF", "NOT_ADDED"]).optional(),
    // API_KEY only: what Space Gateway sent through the key so far (none while a subscription account could serve).
    apiKeyUsage: z.object({
      requests: z.number().int().min(0),
      costUsd: z.number().min(0),
      lastUsedAt: isoDateTimeSchema.nullable(),
      // Latest completed gateway request in the last five minutes. Last use alone also includes failed requests.
      lastRequest: z.object({ at: isoDateTimeSchema, succeeded: z.boolean() }).strict().nullable().optional()
    }).strict().optional(),
    // API_KEY only: this UTC month's Anthropic bill (the Admin API key's reports, today's estimate until Anthropic posts it;
    // null without an admin key) and the monthly budget set in Space Gateway (null: not set).
    apiKeyMonth: z.object({
      spentUsd: z.number().min(0).nullable(),
      budgetUsd: z.number().positive().nullable()
    }).strict().optional()
  })
  .strict();

export const claudeUsageAccountListSchema = z
  .object({
    data: z.array(claudeUsageAccountSchema),
    pagination: paginationSchema,
    source: z.string().min(1).max(160),
    isStale: z.boolean(),
    error: z.string().min(1).max(500).nullable(),
    checkedAt: isoDateTimeSchema,
    atReset: z.array(quotaAtResetSchema).max(2).optional()
  })
  .strict();

export const apiProviderAccountSchema = z
  .object({
    id: z.string().min(1).max(160),
    providerId: z.string().min(1).max(100),
    label: z.string().min(1).max(200),
    status: z.enum(["CONNECTED", "EXHAUSTED", "ERROR", "UNCONFIGURED"]),
    balance: z.string().max(100).nullable().optional(),
    currency: z.string().max(20).nullable().optional(),
    usage: z.string().max(100).nullable().optional(),
    limit: z.string().max(100).nullable().optional(),
    remainingPercent: nullableToolbarPercentSchema.optional(),
    detail: z.string().max(500).nullable().optional(),
    models: z.array(z.string()).optional(),
    /** A provider-wide balance from its own billing (Azure's shared sponsorship credit), never the row's own estimated balance. */
    sharedBalance: gatewaySharedCreditSchema.optional(),
    /** The Gateway accounts behind a pooled provider row (Azure OpenAI: one per resource, paused ones included); a balance, when present, is from that member’s billing profile. */
    pooledAccounts: z.array(z.object({ label: z.string().min(1).max(200), accountId: z.string().regex(/^gw_account:[0-9a-f]{32}$/).optional(), status: z.enum(["CONNECTED", "EXHAUSTED", "ERROR", "PAUSED"]), credit: gatewaySharedCreditSchema.optional() }).strict()).optional(),
    sampledAt: isoDateTimeSchema.nullable()
  })
  .strict();

export const apiProviderAccountListSchema = z
  .object({
    data: z.array(apiProviderAccountSchema).max(100),
    pagination: paginationSchema,
    source: z.string().min(1).max(160),
    isStale: z.boolean(),
    error: z.string().min(1).max(500).nullable(),
    checkedAt: isoDateTimeSchema
  })
  .strict();


export const codexResetCreditAvailabilityAccountSchema = z
  .object({
    accountId: z.string().min(1).max(160),
    /** Week resets (Claude: weekly and full grants only); `grants` names every Claude grant by kind. */
    availableCreditCount: z.number().int().min(0).max(100).nullable(),
    grants: z.array(z.object({ kind: z.enum(["session", "weekly", "fable", "full"]), left: z.number().int().min(0) }).strict()).optional()
  })
  .strict();

export const codexResetCreditAvailabilitySchema = z
  .object({
    data: z.array(codexResetCreditAvailabilityAccountSchema),
    source: z.literal("space-gateway"),
    isStale: z.boolean(),
    error: z.string().min(1).max(500).nullable(),
    checkedAt: isoDateTimeSchema
  })
  .strict();

export const codexResetCreditRedemptionInputSchema = z
  .object({
    idempotencyKey: z.string().uuid()
  })
  .strict();

export const codexResetCreditRedemptionOutcomeSchema = z.enum([
  "RESET",
  "ALREADY_REDEEMED",
  "NOTHING_TO_RESET",
  "NO_CREDIT"
]);

export const codexResetCreditRedemptionResponseSchema = z
  .object({
    accountId: z.string().min(1).max(160),
    outcome: codexResetCreditRedemptionOutcomeSchema,
    completedAt: isoDateTimeSchema,
    /** The windows the provider says it cleared (Claude: "five_hour", "seven_day", ...); absent when it names none. */
    windowsReset: z.array(z.string().min(1).max(60)).optional()
  })
  .strict();

export const cliSessionDetailSchema = z
  .object({
    sessionId: idSchema,
    hostId: z.enum(["main", "root"]),
    runtimeId: z.string().min(1).max(160),
    roomId: idSchema,
    paneId: idSchema,
    pid: z.number().int().positive(),
    status: z.literal("RUNNING"),
    attachmentCount: z.number().int().min(0),
    startedAt: isoDateTimeSchema,
    detachedAt: isoDateTimeSchema.nullable(),
    rssBytes: toolbarByteCountSchema,
    cleanupEligible: z.boolean()
  })
  .strict();

export const cliSessionStatsSchema = z
  .object({
    summary: z
      .object({
        running: z.number().int().min(0),
        attached: z.number().int().min(0),
        detached: z.number().int().min(0),
        cleanupEligible: z.number().int().min(0)
      })
      .strict(),
    sessions: z.array(cliSessionDetailSchema).max(500),
    sampledAt: isoDateTimeSchema
  })
  .strict();

export const cliSessionReapResponseSchema = z
  .object({
    status: z.enum(["COMPLETED", "PARTIAL", "NOOP"]),
    killedSessionIds: z.array(idSchema).max(500),
    skippedCount: z.number().int().min(0),
    estimatedReclaimedBytes: toolbarByteCountSchema,
    completedAt: isoDateTimeSchema
  })
  .strict();

export const hostMemorySummarySchema = z
  .object({
    totalBytes: toolbarByteCountSchema,
    usedBytes: toolbarByteCountSchema,
    availableBytes: toolbarByteCountSchema,
    usagePercent: z.number().min(0).max(100),
    pageCacheBytes: toolbarByteCountSchema,
    reclaimableBytes: toolbarByteCountSchema
  })
  .strict();

export const hostMemoryProcessSchema = z
  .object({
    pid: z.number().int().positive(),
    name: z.string().min(1).max(120),
    taskTitle: z.string().min(1).max(120).nullable(),
    rssBytes: toolbarByteCountSchema,
    cpuPercent: nullableToolbarPercentSchema,
    state: z.string().min(1).max(16),
    isSpaceManaged: z.boolean(),
    cleanupEligible: z.boolean()
  })
  .strict();

export const hostMemoryDetailsSchema = z
  .object({
    memory: hostMemorySummarySchema,
    swap: z
      .object({
        totalBytes: toolbarByteCountSchema,
        usedBytes: toolbarByteCountSchema,
        usagePercent: z.number().min(0).max(100)
      })
      .strict(),
    pressure: z
      .object({
        isUnderPressure: z.boolean(),
        availablePercent: z.number().min(0).max(100),
        canDropPageCache: z.boolean()
      })
      .strict(),
    topProcesses: z.array(hostMemoryProcessSchema).max(10),
    topCpuProcesses: z.array(hostMemoryProcessSchema).max(10),
    sampledAt: isoDateTimeSchema
  })
  .strict();

export const toolbarModelStatsModelSchema = z
  .object({
    modelId: z.string().min(1),
    providerId: z.string().min(1),
    source: z.string().min(1),
    turns: z.number().int().min(0),
    avgTtftMs: z.number().nullable(),
    avgTokPerSec: z.number().nullable(),
    avgDurationMs: z.number().nullable(),
    tokensIn: z.number().int().min(0),
    tokensOut: z.number().int().min(0),
    tokensReasoning: z.number().int().min(0)
  })
  .strict();

export const toolbarModelStatsSchema = z
  .object({
    windowMinutes: z.number().int().min(1).max(1440),
    sampledAt: isoDateTimeSchema,
    models: z.array(toolbarModelStatsModelSchema),
    sources: z.array(z.string().min(1)),
    errors: z.array(z.string())
  })
  .strict();

export const systemAnalyticsRangeSchema = z.enum(["10m", "1h", "24h", "7d", "30d"]);

export const systemAnalyticsCoverageSchema = z.enum(["NATIVE", "SESSION_ONLY", "UNAVAILABLE"]);

export const systemAnalyticsBackfillSchema = z
  .object({
    status: z.enum(["PENDING", "RUNNING", "COMPLETE", "PARTIAL", "FAILED"]),
    earliestAt: isoDateTimeSchema.nullable(),
    latestAt: isoDateTimeSchema.nullable(),
    errors: z.array(z.string().min(1).max(500)).max(20)
  })
  .strict();

export const systemAnalyticsModelSchema = z
  .object({
    providerId: z.string().min(1).max(120),
    modelId: z.string().min(1).max(160),
    runtimeIds: z.array(z.string().min(1).max(160)).max(cliToggleRuntimeIds.length),
    coverage: systemAnalyticsCoverageSchema,
    activeSessions: z.number().int().min(0),
    activeTurns: z.number().int().min(0),
    completedTurns: z.number().int().min(0),
    abortedTurns: z.number().int().min(0),
    tokensIn: toolbarByteCountSchema.nullable(),
    tokensOut: toolbarByteCountSchema.nullable(),
    tokensReasoning: toolbarByteCountSchema.nullable(),
    avgTtftMs: z.number().min(0).nullable(),
    avgDurationMs: z.number().min(0).nullable(),
    avgTokPerSec: z.number().min(0).nullable(),
    firstActivityAt: isoDateTimeSchema.nullable(),
    lastActivityAt: isoDateTimeSchema.nullable(),
    /** What the tokens would cost on the provider's API; null when none of them has a price. */
    costUsd: z.number().min(0).nullable().optional(),
    /** Turns with tokens but no known price (left out of costUsd). */
    unpricedTurns: z.number().int().min(0).optional()
  })
  .strict();

export const systemAnalyticsProviderSchema = z
  .object({
    providerId: z.string().min(1).max(120),
    modelCount: z.number().int().min(0),
    activeSessions: z.number().int().min(0),
    completedTurns: z.number().int().min(0),
    tokensIn: toolbarByteCountSchema.nullable(),
    tokensOut: toolbarByteCountSchema.nullable(),
    lastActivityAt: isoDateTimeSchema.nullable(),
    costUsd: z.number().min(0).nullable().optional()
  })
  .strict();

/** Token usage page filter: everything, only Space Gateway traffic, or only CLIs talking to their provider directly. */
export const systemAnalyticsTokenRouteSchema = z.enum(["all", "gateway", "direct"]);

export const systemAnalyticsTokenTotalsSchema = z
  .object({
    tokensIn: toolbarByteCountSchema,
    tokensOut: toolbarByteCountSchema,
    tokensReasoning: toolbarByteCountSchema,
    costUsd: z.number().min(0),
    unpricedTurns: z.number().int().min(0)
  })
  .strict();

/** One account's tokens: a Space Gateway account, or a CLI profile on a direct account (`cli:<runtime>/<profile>`). */
export const systemAnalyticsTokenAccountSchema = systemAnalyticsTokenTotalsSchema
  .extend({
    accountKey: z.string().min(1).max(200),
    label: z.string().min(1).max(200),
    route: z.enum(["GATEWAY", "DIRECT"]),
    /** The account's week (Space Gateway subscription accounts): `gatewayWeekPace`, null without a live 7-day window. */
    weeklyPace: z.object({
      usedPercent: z.number().min(0).max(100).nullable(),
      passedPercent: z.number().min(0).max(100),
      points: z.number().min(-100).max(100).nullable(),
      resetAt: z.string().min(1).max(40),
      pace: z.enum(["AHEAD", "ON", "UNDER"]).nullable()
    }).strict().nullable().optional(),
    models: z.array(z.object({
      providerId: z.string().min(1).max(120),
      modelId: z.string().min(1).max(160),
      tokensIn: toolbarByteCountSchema,
      tokensOut: toolbarByteCountSchema,
      costUsd: z.number().min(0)
    }).strict()).max(50)
  })
  .strict();

export const systemAnalyticsModelsResponseSchema = z
  .object({
    range: systemAnalyticsRangeSchema,
    sampledAt: isoDateTimeSchema,
    providers: z.array(systemAnalyticsProviderSchema),
    models: z.array(systemAnalyticsModelSchema),
    backfill: systemAnalyticsBackfillSchema,
    route: systemAnalyticsTokenRouteSchema.optional(),
    /** Totals through Space Gateway and direct, whatever the filter. */
    routes: z.object({ gateway: systemAnalyticsTokenTotalsSchema, direct: systemAnalyticsTokenTotalsSchema }).strict().optional(),
    accounts: z.array(systemAnalyticsTokenAccountSchema).optional(),
    /** Tokens per time bucket over the period, through Space Gateway and direct (the route filter applies). */
    timeline: z.object({
      bucketSeconds: z.number().int().min(60).max(86_400),
      points: z.array(z.object({
        at: isoDateTimeSchema,
        gatewayTokens: toolbarByteCountSchema,
        directTokens: toolbarByteCountSchema,
        costUsd: z.number().min(0)
      }).strict()).max(60)
    }).strict().optional(),
    /** What the period's tokens are: input read from the prompt cache, written to it, fresh input, and output. */
    composition: z.object({
      cacheRead: toolbarByteCountSchema,
      cacheWrite: toolbarByteCountSchema,
      freshInput: toolbarByteCountSchema,
      output: toolbarByteCountSchema
    }).strict().optional()
  })
  .strict();

export const systemAnalyticsSeriesPointSchema = z
  .object({
    at: isoDateTimeSchema,
    min: z.number().min(0),
    avg: z.number().min(0),
    max: z.number().min(0)
  })
  .strict();

export const systemAnalyticsSeriesSchema = z
  .object({
    id: z.string().min(1).max(160),
    label: z.string().min(1).max(160),
    unit: z.enum(["PERCENT", "BYTES", "COUNT"]),
    points: z.array(systemAnalyticsSeriesPointSchema).max(720)
  })
  .strict();

export const systemAnalyticsResourceEntitySchema = z
  .object({
    entityType: z.enum(["CLI_SESSION", "SHARED_RUNTIME"]),
    entityId: z.string().min(1).max(200),
    roomId: idSchema.nullable(),
    roomName: z.string().min(1).max(120).nullable(),
    paneId: idSchema.nullable(),
    paneTitle: z.string().min(1).max(120).nullable(),
    sessionId: idSchema.nullable(),
    runtimeId: z.string().min(1).max(160).nullable(),
    runtimeName: z.string().min(1).max(160).nullable(),
    providerId: z.string().min(1).max(120).nullable(),
    modelId: z.string().min(1).max(160).nullable(),
    processCount: z.number().int().min(0),
    cpuOneCorePercent: z.number().min(0),
    cpuHostPercent: z.number().min(0).max(100),
    rssBytes: toolbarByteCountSchema,
    avgCpuOneCorePercent: z.number().min(0),
    maxCpuOneCorePercent: z.number().min(0),
    avgRssBytes: toolbarByteCountSchema,
    maxRssBytes: toolbarByteCountSchema
  })
  .strict();

export const systemAnalyticsResourcesResponseSchema = z
  .object({
    range: systemAnalyticsRangeSchema,
    sampledAt: isoDateTimeSchema,
    current: z
      .object({
        cpuUsagePercent: z.number().min(0).max(100),
        coreCount: z.number().int().positive(),
        memoryTotalBytes: toolbarByteCountSchema,
        memoryUsedBytes: toolbarByteCountSchema,
        memoryAvailableBytes: toolbarByteCountSchema,
        memoryUsagePercent: z.number().min(0).max(100),
        swapTotalBytes: toolbarByteCountSchema,
        swapUsedBytes: toolbarByteCountSchema,
        swapUsagePercent: z.number().min(0).max(100),
        pageCacheBytes: toolbarByteCountSchema,
        pressure: z.boolean()
      })
      .strict(),
    series: z.array(systemAnalyticsSeriesSchema).max(12),
    entities: z.array(systemAnalyticsResourceEntitySchema),
    backfill: systemAnalyticsBackfillSchema
  })
  .strict();

export const systemAnalyticsProcessSchema = z
  .object({
    pid: z.number().int().positive(),
    parentPid: z.number().int().min(0),
    name: z.string().min(1).max(120),
    state: z.string().min(1).max(16),
    threadCount: z.number().int().min(0),
    uptimeSeconds: z.number().int().min(0),
    rssBytes: toolbarByteCountSchema,
    virtualBytes: toolbarByteCountSchema,
    swapBytes: toolbarByteCountSchema,
    cpuOneCorePercent: z.number().min(0),
    cpuHostPercent: z.number().min(0).max(100),
    ownership: z.enum(["SPACE_CLI", "SPACE_SHARED", "OTHER"]),
    roomName: z.string().min(1).max(120).nullable(),
    paneTitle: z.string().min(1).max(120).nullable(),
    runtimeId: z.string().min(1).max(160).nullable(),
    sessionId: idSchema.nullable()
  })
  .strict();

export const systemAnalyticsProcessesResponseSchema = z
  .object({
    data: z.array(systemAnalyticsProcessSchema),
    pagination: paginationSchema,
    sampledAt: isoDateTimeSchema
  })
  .strict();

export const systemAnalyticsCliSessionSchema = z
  .object({
    sessionId: idSchema,
    roomId: idSchema,
    roomName: z.string().min(1).max(120),
    paneId: idSchema,
    paneTitle: z.string().min(1).max(120),
    runtimeId: z.string().min(1).max(160),
    runtimeName: z.string().min(1).max(160),
    providerId: z.string().min(1).max(120),
    modelId: z.string().min(1).max(160).nullable(),
    reasoningEffort: cliReasoningEffortSchema,
    status: paneCliSessionStatusSchema,
    attachmentCount: z.number().int().min(0),
    cleanupEligible: z.boolean(),
    processCount: z.number().int().min(0),
    pid: z.number().int().positive().nullable(),
    rssBytes: toolbarByteCountSchema,
    cpuOneCorePercent: z.number().min(0),
    startedAt: isoDateTimeSchema,
    detachedAt: isoDateTimeSchema.nullable(),
    endedAt: isoDateTimeSchema.nullable(),
    durationSeconds: z.number().int().min(0),
    avgRssBytes: toolbarByteCountSchema,
    maxRssBytes: toolbarByteCountSchema,
    avgCpuOneCorePercent: z.number().min(0),
    maxCpuOneCorePercent: z.number().min(0)
  })
  .strict();

export const systemAnalyticsCliSessionsResponseSchema = z
  .object({
    range: systemAnalyticsRangeSchema,
    sampledAt: isoDateTimeSchema,
    summary: z
      .object({
        running: z.number().int().min(0),
        attached: z.number().int().min(0),
        detached: z.number().int().min(0),
        cleanupEligible: z.number().int().min(0)
      })
      .strict(),
    sessions: z.array(systemAnalyticsCliSessionSchema),
    backfill: systemAnalyticsBackfillSchema
  })
  .strict();

const installTextSchema = z.string().max(64).nullable();

/** One public installation whose owner turned telemetry on, built from the spaceapp.dev install pings. */
export const systemAnalyticsInstallSchema = z
  .object({
    installId: z.string().min(1).max(64),
    linked: z.boolean(),
    internal: z.boolean(),
    firstSeenAt: isoDateTimeSchema,
    lastSeenAt: isoDateTimeSchema,
    status: z.enum(["STARTED", "COMPLETED", "FAILED"]),
    failedStage: installTextSchema,
    durationSeconds: z.number().int().min(0).nullable(),
    country: installTextSchema,
    os: installTextSchema,
    osVersion: installTextSchema,
    arch: installTextSchema,
    cpus: z.number().int().min(0).nullable(),
    ramGb: z.number().int().min(0).nullable(),
    profile: installTextSchema,
    access: installTextSchema,
    version: installTextSchema,
    screen: installTextSchema,
    dpr: installTextSchema,
    browser: installTextSchema,
    lang: installTextSchema,
    firstCli: installTextSchema,
    /** run-spaceapp install --ref: the channel code the site's copy button took from utm_source (opted-in install_started only). */
    ref: installTextSchema,
    setupCompletedAt: isoDateTimeSchema.nullable(),
    firstAnswerAt: isoDateTimeSchema.nullable(),
    lastActiveAt: isoDateTimeSchema.nullable(),
    activeDays: z.number().int().min(0)
  })
  .strict();

export const systemAnalyticsInstallsResponseSchema = z
  .object({
    available: z.boolean(),
    updatedAt: isoDateTimeSchema.nullable(),
    summary: z
      .object({
        installs: z.number().int().min(0),
        completed: z.number().int().min(0),
        failed: z.number().int().min(0),
        setupCompleted: z.number().int().min(0),
        firstCli: z.number().int().min(0),
        firstAnswer: z.number().int().min(0),
        active7d: z.number().int().min(0),
        internal: z.number().int().min(0)
      })
      .strict(),
    installs: z.array(systemAnalyticsInstallSchema)
  })
  .strict();

export const systemAnalyticsOverviewResponseSchema = z
  .object({
    range: systemAnalyticsRangeSchema,
    sampledAt: isoDateTimeSchema,
    modelCount: z.number().int().min(0),
    providerCount: z.number().int().min(0),
    runningCliSessions: z.number().int().min(0),
    cpuUsagePercent: z.number().min(0).max(100),
    memoryUsagePercent: z.number().min(0).max(100),
    swapUsagePercent: z.number().min(0).max(100),
    topEntities: z.array(systemAnalyticsResourceEntitySchema).max(10),
    backfill: systemAnalyticsBackfillSchema
  })
  .strict();

export const memoryReclaimResponseSchema = z
  .object({
    status: z.enum(["COMPLETED", "PARTIAL", "NOOP"]),
    cli: z
      .object({
        killedSessionIds: z.array(idSchema).max(500),
        estimatedReclaimedBytes: toolbarByteCountSchema,
        /** Detached CLIs left running because their pane is still open. */
        protectedSessionCount: z.number().int().min(0).optional()
      })
      .strict(),
    kernelCache: z
      .object({
        status: z.enum(["CLEARED", "SKIPPED_LOW_PRESSURE", "SKIPPED_SMALL_CACHE", "SKIPPED_COOLDOWN", "FAILED"]),
        reclaimedBytes: toolbarByteCountSchema,
        message: z.string().min(1).max(500).nullable()
      })
      .strict(),
    before: hostMemorySummarySchema,
    after: hostMemorySummarySchema,
    completedAt: isoDateTimeSchema
  })
  .strict();

export const opencodeBenchNetworkStatusSchema = z.enum(["ONLINE", "DEGRADED", "OFFLINE", "UNKNOWN"]);

export const opencodeBenchModelSchema = z
  .object({
    providerId: z.string().min(1).max(120),
    modelId: z.string().min(1).max(160),
    displayName: z.string().min(1).max(240),
    baseUrl: z.string().min(1).max(500),
    family: z.string().min(1).max(160).nullable(),
    costFree: z.boolean(),
    costInput: z.number().nullable(),
    costOutput: z.number().nullable(),
    vision: z.boolean(),
    toolcall: z.boolean(),
    reasoning: z.boolean(),
    contextLimit: z.number().int().positive().nullable(),
    status: z.string().min(1).max(40),
    networkStatus: opencodeBenchNetworkStatusSchema,
    networkLatencyMs: z.number().int().min(0).nullable(),
    networkScore: z.number().min(0).max(100),
    speedScore: z.number().min(0).max(100).nullable(),
    visionScore: z.number().min(0).max(100).nullable(),
    codingScore: z.number().min(0).max(100).nullable(),
    avgTtftMs: z.number().min(0).nullable(),
    avgDurationMs: z.number().min(0).nullable(),
    avgTokPerSec: z.number().min(0).nullable(),
    completedTurns: z.number().int().min(0),
    abortedTurns: z.number().int().min(0),
    coverage: systemAnalyticsCoverageSchema,
    rankVision: z.number().int().positive().nullable(),
    rankCoding: z.number().int().positive().nullable(),
    lastRefreshedAt: isoDateTimeSchema
  })
  .strict();

export const opencodeBenchResponseSchema = z
  .object({
    sampledAt: isoDateTimeSchema,
    range: systemAnalyticsRangeSchema,
    providers: z.array(z.enum(["opencode", "opencode-go", "openrouter"])).max(3),
    totalModels: z.number().int().min(0),
    visionModels: z.number().int().min(0),
    codingModels: z.number().int().min(0),
    bestVision: opencodeBenchModelSchema.nullable(),
    bestCoding: opencodeBenchModelSchema.nullable(),
    mostReliable: opencodeBenchModelSchema.nullable(),
    models: z.array(opencodeBenchModelSchema).max(500),
    methodology: z.string().min(1).max(2000),
    notices: z.array(z.string().min(1).max(500)).max(20)
  })
  .strict();

export const providerSwitchTargetSchema = z
  .object({
    providerId: z.string().min(1).max(120),
    displayName: z.string().min(1).max(120),
    isCurrent: z.boolean(),
    canSwitch: z.boolean(),
    health: z.enum(["HEALTHY", "DEGRADED", "UNAVAILABLE", "UNKNOWN"]),
    reason: z.string().min(1).max(500).nullable()
  })
  .strict();

export const providerSwitchTargetsSchema = z
  .object({
    data: z.array(providerSwitchTargetSchema).max(100),
    pagination: paginationSchema,
    checkedAt: isoDateTimeSchema
  })
  .strict();

export const providerSwitchRequestSchema = z.object({ providerId: z.string().trim().min(1).max(120) }).strict();

export const providerSwitchResponseSchema = z
  .object({
    status: z.enum(["SWITCHED", "NOOP"]),
    previousProviderId: z.string().min(1).max(120),
    currentProviderId: z.string().min(1).max(120),
    routeMode: z.enum(["direct", "headroom"]).nullable(),
    routeTargetMode: z.enum(["primary", "fallback", "auto"]).nullable(),
    switchedAt: isoDateTimeSchema
  })
  .strict();

export const codexLbSpeedTierSchema = z.enum(["STANDARD", "FAST"]);

export const codexLbSpeedDefaultUpdateRequestSchema = z
  .object({
    tier: codexLbSpeedTierSchema
  })
  .strict();

export const codexLbSpeedDefaultsResponseSchema = z
  .object({
    models: z
      .array(
        z
          .object({
            modelId: cliModelIdentifierSchema,
            displayName: z.string().trim().min(1).max(240),
            tier: codexLbSpeedTierSchema
          })
          .strict()
      )
      .min(1)
      .max(5_000),
    updatedAt: isoDateTimeSchema.nullable(),
    checkedAt: isoDateTimeSchema
  })
  .strict();

const codexHistoryPurgeCountSchema = z.number().int().min(0).max(1_000_000);

const codexHistoryPurgeCountsSchema = z
  .object({
    threads: codexHistoryPurgeCountSchema,
    cliTasks: codexHistoryPurgeCountSchema.default(0),
    indexEntries: codexHistoryPurgeCountSchema,
    rolloutFiles: codexHistoryPurgeCountSchema,
    shellSnapshots: codexHistoryPurgeCountSchema
  })
  .strict();

const hasCodexHistoryPurgeTargets = (counts: z.infer<typeof codexHistoryPurgeCountsSchema>) =>
  Object.values(counts).some((count) => count > 0);

export const codexHistoryPurgePreviewRequestSchema = z.object({}).strict();

export const codexHistoryPurgePreviewResponseSchema = z
  .object({
    status: z.enum(["READY", "NOOP"]),
    previewId: z.string().uuid(),
    candidates: codexHistoryPurgeCountsSchema,
    protectedThreads: codexHistoryPurgeCountSchema,
    expiresAt: isoDateTimeSchema,
    checkedAt: isoDateTimeSchema
  })
  .strict()
  .superRefine(noopExactlyWhenEmpty((response) => hasCodexHistoryPurgeTargets(response.candidates), "READY previews require candidates and NOOP previews require zero candidates."));

export const codexHistoryPurgeExecuteRequestSchema = z
  .object({
    previewId: z.string().uuid(),
    confirmation: z.literal("PURGE HISTORY")
  })
  .strict();

export const codexHistoryPurgeResponseSchema = z
  .object({
    status: z.enum(["COMPLETED", "NOOP"]),
    previewId: z.string().uuid(),
    backupId: z.string().uuid(),
    purged: codexHistoryPurgeCountsSchema,
    protectedThreads: codexHistoryPurgeCountSchema,
    newlyProtectedThreads: codexHistoryPurgeCountSchema,
    completedAt: isoDateTimeSchema
  })
  .strict()
  .superRefine(noopExactlyWhenEmpty((response) => hasCodexHistoryPurgeTargets(response.purged), "COMPLETED purges require removed history and NOOP purges require zero removals."));

const cliSessionCleanupBytesSchema = z.number().int().min(0).max(1_000_000_000_000);
const cliSessionCleanupCountSchema = codexHistoryPurgeCountSchema;

export const cliSessionCleanupCliIdSchema = z.enum([
  "kimi",
  "grok",
  "claude-space",
  "claude",
  "copilot",
  "cursor",
  "qwen",
  "gemini",
  "deepseek"
]);

export const cliSessionCleanupStoreSchema = z.object({
  cli: cliSessionCleanupCliIdSchema,
  entries: cliSessionCleanupCountSchema,
  bytes: cliSessionCleanupBytesSchema
}).strict();

export const cliSessionCleanupCodexPreviewSchema = z.object({
  status: z.enum(["READY", "NOOP", "UNAVAILABLE"]),
  previewId: z.string().uuid().nullable(),
  threads: cliSessionCleanupCountSchema,
  indexEntries: cliSessionCleanupCountSchema,
  rolloutFiles: cliSessionCleanupCountSchema,
  shellSnapshots: cliSessionCleanupCountSchema
}).strict();

export const cliSessionCleanupCodexCleanedSchema = z.object({
  status: z.enum(["COMPLETED", "NOOP", "SKIPPED"]),
  threads: cliSessionCleanupCountSchema,
  indexEntries: cliSessionCleanupCountSchema,
  rolloutFiles: cliSessionCleanupCountSchema,
  shellSnapshots: cliSessionCleanupCountSchema
}).strict();

const cliSessionCleanupCountsSchema = z.object({
  opencode: z.object({
    sessions: cliSessionCleanupCountSchema,
    newSessionSessions: cliSessionCleanupCountSchema,
    emptySessions: cliSessionCleanupCountSchema,
    mappingFiles: cliSessionCleanupCountSchema
  }).strict(),
  opencodeTmp: z.object({
    entries: cliSessionCleanupCountSchema,
    bytes: cliSessionCleanupBytesSchema
  }).strict(),
  codex: cliSessionCleanupCodexPreviewSchema,
  codexOrphans: z.object({
    rolloutFiles: cliSessionCleanupCountSchema,
    bytes: cliSessionCleanupBytesSchema
  }).strict(),
  codexPaneHomes: z.object({
    dirs: cliSessionCleanupCountSchema,
    bytes: cliSessionCleanupBytesSchema
  }).strict(),
  cliStores: z.array(cliSessionCleanupStoreSchema),
  totalBytes: cliSessionCleanupBytesSchema
}).strict();

// Previews count what cleanup would remove and cleanups what they removed: the same fields, only codex differs in its status.
const hasCliSessionCleanupTargets = (counts: Omit<z.infer<typeof cliSessionCleanupCountsSchema>, "codex" | "totalBytes"> & { codex: { threads: number } }): boolean =>
  counts.opencode.sessions > 0 ||
  counts.opencode.mappingFiles > 0 ||
  counts.opencodeTmp.entries > 0 ||
  counts.codex.threads > 0 ||
  counts.codexOrphans.rolloutFiles > 0 ||
  counts.codexPaneHomes.dirs > 0 ||
  counts.cliStores.some((store) => store.entries > 0);

export const cliSessionCleanupPreviewRequestSchema = z.object({}).strict();

export const cliSessionCleanupPreviewResponseSchema = z
  .object({
    status: z.enum(["READY", "NOOP"]),
    previewId: z.string().uuid(),
    counts: cliSessionCleanupCountsSchema,
    checkedAt: isoDateTimeSchema
  })
  .strict()
  .superRefine(noopExactlyWhenEmpty((response) => hasCliSessionCleanupTargets(response.counts), "READY previews require targets and NOOP previews require zero targets."));

export const cliSessionCleanupExecuteRequestSchema = z.object({
  previewId: z.string().uuid(),
  confirmation: z.literal("CLEAN CLI SESSIONS")
}).strict();

export const cliSessionCleanupResponseSchema = z
  .object({
    status: z.enum(["COMPLETED", "NOOP", "PARTIAL"]),
    previewId: z.string().uuid(),
    cleaned: z.object({
      opencode: z.object({
        sessions: cliSessionCleanupCountSchema,
        newSessionSessions: cliSessionCleanupCountSchema,
        emptySessions: cliSessionCleanupCountSchema,
        mappingFiles: cliSessionCleanupCountSchema
      }).strict(),
      opencodeTmp: z.object({
        entries: cliSessionCleanupCountSchema,
        bytes: cliSessionCleanupBytesSchema
      }).strict(),
      codex: cliSessionCleanupCodexCleanedSchema,
      codexOrphans: z.object({
        rolloutFiles: cliSessionCleanupCountSchema,
        bytes: cliSessionCleanupBytesSchema
      }).strict(),
      codexPaneHomes: z.object({
        dirs: cliSessionCleanupCountSchema,
        bytes: cliSessionCleanupBytesSchema
      }).strict(),
      cliStores: z.array(cliSessionCleanupStoreSchema)
    }).strict(),
    totalBytes: cliSessionCleanupBytesSchema,
    failures: z.array(z.string().min(1).max(500)).max(20),
    completedAt: isoDateTimeSchema
  })
  .strict()
  .superRefine(noopExactlyWhenEmpty((response) => hasCliSessionCleanupTargets(response.cleaned), "NOOP cleanups require zero removals and non-NOOP cleanups require removals."));

export const systemServiceUnitSchema = z.object({
  unit: z.string().min(1).max(300),
  description: z.string().max(400).nullable(),
  type: z.enum(["service", "timer"]),
  loadState: z.string().min(1).max(80),
  activeState: z.string().min(1).max(80),
  subState: z.string().min(1).max(80),
  unitFileState: z.string().max(80).nullable(),
  /** Last start: a running service's last restart, a one-shot's last run. */
  lastStartedAt: z.string().datetime().nullable().optional(),
  /** Restarts systemd did on its own after a crash since the last manual start. */
  automaticRestarts: z.number().int().min(0).optional(),
  timerActivates: z.string().min(1).max(300).nullable(),
  timerNextElapse: z.string().datetime().nullable(),
  timerLastTrigger: z.string().datetime().nullable()
}).strict();

export const systemServicesResponseSchema = z.object({
  units: z.array(systemServiceUnitSchema).max(1000),
  summary: z.object({
    total: z.number().int().min(0),
    active: z.number().int().min(0),
    inactive: z.number().int().min(0),
    failed: z.number().int().min(0),
    services: z.number().int().min(0),
    timers: z.number().int().min(0),
    enabled: z.number().int().min(0),
    disabled: z.number().int().min(0)
  }).strict(),
  sampledAt: isoDateTimeSchema
}).strict();

export type SystemServiceUnit = z.infer<typeof systemServiceUnitSchema>;
export type SystemServicesResponse = z.infer<typeof systemServicesResponseSchema>;

export const serviceRestartScopeSchema = z.literal("CORE");
export const serviceRestartRequestSchema = z.object({
  scope: serviceRestartScopeSchema
}).strict();
export const serviceRestartResponseSchema = z.object({
  status: z.literal("ACCEPTED"),
  scope: serviceRestartScopeSchema,
  services: z.tuple([
    z.literal("space-worker.service"),
    z.literal("space-api.service"),
    z.literal("space-web.service")
  ]),
  requestedAt: isoDateTimeSchema,
  cooldownUntil: isoDateTimeSchema,
  apiStartedAt: isoDateTimeSchema
});

export const adminOperationTypeSchema = z.enum([
  "CLI_MAINTENANCE_PLAN",
  "CLI_MAINTENANCE_APPLY",
  "CLI_MAINTENANCE_CHECK",
  "CLI_MAINTENANCE_UPDATE",
  "CLI_MAINTENANCE_REPAIR",
  "SPACE_RELEASE"
]);
export const adminOperationStatusSchema = z.enum(["QUEUED", "RUNNING", "SUCCEEDED", "PARTIAL", "FAILED"]);
export const adminOperationRunSchema = z
  .object({
    id: idSchema,
    operationType: adminOperationTypeSchema,
    status: adminOperationStatusSchema,
    actorUserId: idSchema.nullable(),
    summary: z.string().trim().min(1).max(1000),
    result: z.record(z.string(), z.unknown()).default({}),
    createdAt: isoDateTimeSchema,
    startedAt: isoDateTimeSchema.nullable(),
    finishedAt: isoDateTimeSchema.nullable(),
    updatedAt: isoDateTimeSchema
  })
  .strict();

export const createAdminOperationRunInputSchema = z
  .object({
    operationType: adminOperationTypeSchema,
    actorUserId: idSchema.nullable(),
    summary: z.string().trim().min(1).max(1000),
    result: z.record(z.string(), z.unknown()).optional()
  })
  .strict();

export const updateAdminOperationRunInputSchema = z
  .object({
    status: adminOperationStatusSchema.optional(),
    summary: z.string().trim().min(1).max(1000).optional(),
    result: z.record(z.string(), z.unknown()).optional(),
    startedAt: isoDateTimeSchema.nullable().optional(),
    finishedAt: isoDateTimeSchema.nullable().optional()
  })
  .strict()
  .refine(...atLeastOneField("An admin operation update must change at least one field."));

export const cliMaintenanceRequestSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("CHECK") }).strict(),
  z.object({ mode: z.literal("REPAIR") }).strict(),
  z
    .object({
      mode: z.literal("UPDATE"),
      confirmation: z.literal("UPDATE ALL CLI APPS")
    })
    .strict()
]);

export const cliMaintenanceCheckStatusSchema = z.enum(["PASS", "WARN", "FAIL", "SKIPPED"]);
export const cliMaintenancePhaseSchema = z.enum([
  "DISCOVER",
  "CHECK",
  "PLAN",
  "CONFIG_REPAIR",
  "STAGE",
  "VERIFY",
  "ACTIVATE",
  "POST_CHECK",
  "ROLLBACK",
  "AUTH_HANDOFF",
  "COMPLETE"
]);
export const cliMaintenanceEventStateSchema = z.enum([
  "STARTED",
  "PROGRESS",
  "SUCCEEDED",
  "WARNING",
  "FAILED",
  "SKIPPED",
  "RETRYING"
]);
export const cliMaintenanceSeveritySchema = z.enum(["INFO", "WARN", "ERROR"]);
export const cliMaintenanceRuntimeOutcomeSchema = z.enum([
  "HEALTHY",
  "REPAIRED",
  "DEGRADED",
  "ACTION_REQUIRED",
  "FAILED_ROLLED_BACK",
  "FAILED_UNSAFE"
]);
export const cliMaintenanceRollbackSchema = z
  .object({
    performed: z.boolean(),
    verified: z.boolean(),
    summary: z.string().trim().min(1).max(1000)
  })
  .strict();
export const cliMaintenanceDiagnosticsSchema = z
  .record(z.string().trim().min(1).max(80), z.unknown())
  .superRefine((value, context) => {
    let serialized: string;
    try {
      serialized = JSON.stringify(value);
    } catch {
      context.addIssue({
        code: "custom",
        message: "CLI maintenance diagnostics must be JSON serializable."
      });
      return;
    }
    if (serialized.length > 16_384) {
      context.addIssue({
        code: "too_big",
        origin: "string",
        maximum: 16_384,
        inclusive: true,
        message: "CLI maintenance diagnostics exceed the safe persistence limit."
      });
    }
  });
const cliMaintenanceVersionSchema = z.string().trim().min(1).max(160).nullable();
export const createCliMaintenanceEventInputSchema = z
  .object({
    runId: idSchema,
    runtimeId: cliToggleRuntimeIdSchema.nullable(),
    phase: cliMaintenancePhaseSchema,
    state: cliMaintenanceEventStateSchema,
    severity: cliMaintenanceSeveritySchema,
    code: z.string().trim().min(1).max(80).regex(/^[A-Z0-9_]+$/),
    message: z.string().trim().min(1).max(1000),
    attempt: z.number().int().min(1).max(10),
    installedVersion: cliMaintenanceVersionSchema,
    availableVersion: cliMaintenanceVersionSchema,
    targetVersion: cliMaintenanceVersionSchema,
    durationMs: z.number().int().min(0).max(3_600_000).nullable(),
    outcome: cliMaintenanceRuntimeOutcomeSchema.nullable(),
    rollback: cliMaintenanceRollbackSchema.nullable(),
    diagnostics: cliMaintenanceDiagnosticsSchema.default({})
  })
  .strict();
export const cliMaintenanceEventSchema = createCliMaintenanceEventInputSchema
  .extend({
    id: idSchema,
    sequence: z.number().int().min(1),
    createdAt: isoDateTimeSchema
  })
  .strict();

export const cliMaintenanceAuthHandoffStatusSchema = z.enum([
  "PENDING",
  "OPENED",
  "COMPLETED",
  "FAILED",
  "CANCELLED"
]);
export const createCliMaintenanceAuthHandoffInputSchema = z
  .object({
    runId: idSchema,
    runtimeId: cliToggleRuntimeIdSchema,
    roomId: idSchema.nullable()
  })
  .strict();
export const updateCliMaintenanceAuthHandoffInputSchema = z
  .object({
    status: cliMaintenanceAuthHandoffStatusSchema.optional(),
    roomId: idSchema.nullable().optional(),
    attemptCount: z.number().int().min(0).max(10).optional(),
    safeErrorCode: z.string().trim().min(1).max(80).regex(/^[A-Z0-9_]+$/).nullable().optional()
  })
  .strict()
  .refine(...atLeastOneField("A CLI auth handoff update must change at least one field."));
export const cliMaintenanceAuthHandoffSchema = z
  .object({
    id: idSchema,
    runId: idSchema,
    runtimeId: cliToggleRuntimeIdSchema,
    roomId: idSchema.nullable(),
    status: cliMaintenanceAuthHandoffStatusSchema,
    attemptCount: z.number().int().min(0).max(10),
    safeErrorCode: z.string().trim().min(1).max(80).regex(/^[A-Z0-9_]+$/).nullable(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
    completedAt: isoDateTimeSchema.nullable()
  })
  .strict();

export const cliMaintenanceRuntimeResultSchema = z
  .object({
    runtimeId: cliToggleRuntimeIdSchema,
    displayName: z.string().trim().min(1).max(160),
    installedVersion: z.string().trim().min(1).max(160).nullable(),
    availableVersion: z.string().trim().min(1).max(160).nullable(),
    status: cliMaintenanceCheckStatusSchema,
    code: z.string().trim().min(1).max(80).regex(/^[A-Z0-9_]+$/),
    summary: z.string().trim().min(1).max(1000),
    checks: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(120),
            status: cliMaintenanceCheckStatusSchema,
            code: z.string().trim().min(1).max(80).regex(/^[A-Z0-9_]+$/),
            summary: z.string().trim().min(1).max(1000),
            durationMs: z.number().int().min(0).max(3_600_000)
          })
          .strict()
      )
      .max(32),
    outcome: z.string().trim().min(1).max(80).optional(),
    authRequired: z.boolean().optional(),
    rollback: z
      .object({
        performed: z.boolean(),
        verified: z.boolean(),
        summary: z.string().trim().max(1000)
      })
      .nullable()
      .optional()
  })
  .strict();

// ---- Custom-aware update-all (server action: "Update all CLI types") ----
// The procedure enumerates every CLI type (including ones that are not enabled
// in the UI), detects the custom procedures attached to each, shows a message
// for the ones that carry customs, then performs a guarded bulk update that
// preserves those customs. Phase 2 adds upgrade + reinstall of the custom.
export const cliUpdateAllCustomProcedureKindSchema = z.enum([
  "script",
  "config",
  "mcp",
  "binary",
  "package",
  "patch"
]);
export const cliUpdateAllCustomProcedureSchema = z
  .object({
    kind: cliUpdateAllCustomProcedureKindSchema,
    path: z.string().trim().min(1).max(512),
    label: z.string().trim().min(1).max(240),
    present: z.boolean()
  })
  .strict();
export const cliUpdateAllEndpointSchema = z
  .object({
    key: z.string().trim().min(1).max(80),
    cliType: z.string().trim().min(1).max(80).regex(/^cli:[A-Za-z0-9_.-]+$/),
    displayName: z.string().trim().min(1).max(160),
    managed: z.boolean(),
    updateKind: z.string().trim().min(1).max(80),
    enabled: z.boolean(),
    hasCustom: z.boolean(),
    custom: z.array(cliUpdateAllCustomProcedureSchema).max(64),
    installedVersion: z.string().trim().min(1).max(160).nullable().optional(),
    availableVersion: z.string().trim().min(1).max(160).nullable().optional(),
    updateAvailable: z.boolean().optional(),
    /** A newer version exists that the update never installs until a reviewed Space change ships. */
    updateHeld: z.boolean().optional()
  })
  .strict();
export const cliUpdateAllDetectionSchema = z
  .object({
    schemaVersion: z.literal("space.cli-update-all.detection.v1"),
    detectedAt: isoDateTimeSchema,
    cliTypes: z.array(cliUpdateAllEndpointSchema).min(1).max(64)
  })
  .strict();
export const cliUpdateAllReinstallResultSchema = z
  .object({
    path: z.string().trim().min(1).max(512),
    kind: z.string().trim().min(1).max(40),
    status: cliMaintenanceCheckStatusSchema,
    code: z.string().trim().min(1).max(80).regex(/^[A-Z0-9_]+$/),
    message: z.string().trim().min(1).max(1000),
    errorMessage: z.string().trim().min(1).max(1000).optional()
  })
  .strict();
export const cliUpdateAllResultSchema = z
  .object({
    mode: z.literal("UPDATE_ALL"),
    overallStatus: cliMaintenanceCheckStatusSchema,
    scope: z.union([z.array(z.string().trim().min(1).max(80)).max(64), z.literal("all")]),
    reinstall: z.boolean(),
    runtimes: z
      .array(
        cliMaintenanceRuntimeResultSchema
          .extend({
            // DeepSeek Harness (update key "harness", b77fa171da) is updated by update-all but is no CLI toggle; without it every all-CLI result failed to parse.
            runtimeId: z.union([cliToggleRuntimeIdSchema, z.literal("cli:harness")]),
            customPreserved: z.boolean(),
            customReinstalled: z.boolean().optional(),
            reinstallResults: z.array(cliUpdateAllReinstallResultSchema).max(64).optional(),
            errorMessage: z.string().trim().min(1).max(1000).optional()
          })
          .strict()
      )
      .max(64),
    customSummary: z
      .array(
        z
          .object({
            key: z.string().trim().min(1).max(80),
            hasCustom: z.boolean(),
            custom: z.array(cliUpdateAllCustomProcedureSchema).max(64)
          })
          .strict()
      )
      .max(64)
      .optional(),
    startedAt: isoDateTimeSchema.nullable(),
    finishedAt: isoDateTimeSchema
  })
  .strict();
export const cliUpdateAllRequestSchema = z
  .object({
    keys: z
      .array(z.enum([
        "codex",
        "claude",
        "gemini",
        "opencode",
        "qwen",
        "kimi",
        "grok",
        "deepseek",
        "cursor",
        "copilot",
        "hermes",
        "harness"
      ]))
      .max(13)
      .optional(),
    reinstall: z.boolean().optional()
  })
  .strict();

export const sourceControlProviderSchema = z.enum(["gitea", "github"]);
export const sourceControlConnectionStatusSchema = z.enum(["DISCONNECTED", "CONNECTED", "ERROR"]);
export const sourceControlVerificationCodeSchema = z.enum([
  "NOT_VERIFIED",
  "VERIFIED",
  "INVALID_TOKEN",
  "INSUFFICIENT_PERMISSION",
  "PROVIDER_UNAVAILABLE"
]);
export const sourceControlConnectionSchema = z
  .object({
    provider: sourceControlProviderSchema,
    repositoryOwner: z.string().trim().min(1).max(160).regex(/^[A-Za-z0-9_.-]+$/),
    repositoryName: z.string().trim().min(1).max(240).regex(/^[A-Za-z0-9_.-]+$/),
    accountLogin: z.string().trim().min(1).max(160).nullable(),
    status: sourceControlConnectionStatusSchema,
    secretConfigured: z.boolean(),
    lastVerifiedAt: isoDateTimeSchema.nullable(),
    lastVerificationCode: sourceControlVerificationCodeSchema,
    updatedAt: isoDateTimeSchema
  })
  .strict();

export const updateSourceControlConnectionInputSchema = z
  .object({
    token: z.string().trim().min(20).max(512).regex(/^[A-Za-z0-9._-]+$/)
  })
  .strict();

export const releaseTagSchema = z
  .string()
  .trim()
  .min(12)
  .max(32)
  .regex(/^v20\d{2}\.(?:0[1-9]|1[0-2])\.(?:0[1-9]|[12]\d|3[01])\.[1-9]\d*$/);
export const releaseNotesSchema = z
  .string()
  .trim()
  .min(1)
  .max(20_000)
  // eslint-disable-next-line no-control-regex -- rejects control characters on purpose
  .refine((value) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value), "Release notes contain control characters.");
export const gitCommitShaSchema = z.string().regex(/^[0-9a-f]{40}$/);
export const releasePreviewSchema = z
  .object({
    id: idSchema,
    tag: releaseTagSchema,
    notes: releaseNotesSchema,
    sourceCommit: gitCommitShaSchema,
    previousTag: releaseTagSchema.nullable(),
    remoteMainCommits: z
      .object({
        gitea: gitCommitShaSchema,
        github: gitCommitShaSchema
      })
      .strict(),
    expiresAt: isoDateTimeSchema,
    createdAt: isoDateTimeSchema
  })
  .strict();

export const createReleasePreviewInputSchema = z
  .object({
    tag: releaseTagSchema.optional(),
    notes: releaseNotesSchema.optional()
  })
  .strict();

export const createReleaseRequestSchema = z
  .object({
    previewId: idSchema,
    tag: releaseTagSchema,
    notes: releaseNotesSchema,
    confirmation: z.string().min(1).max(64)
  })
  .strict()
  .superRefine((input, context) => {
    if (input.confirmation !== "PUBLISH") {
      context.addIssue({
        code: "custom",
        path: ["confirmation"],
        message: "Release confirmation must exactly match PUBLISH."
      });
    }
  });

export const eventSchema = z.object({
  id: idSchema,
  roomId: idSchema.nullable(),
  paneId: idSchema.nullable(),
  turnId: idSchema.nullable(),
  workflowId: idSchema.nullable().default(null),
  traceId: requestIdSchema,
  type: eventTypeSchema,
  // Technical: the shared event stream carries a 1,000-character preview; the record it names keeps the whole message.
  message: z.preprocess((value) => typeof value === "string" && value.length > 1000 ? `${value.slice(0, 999)}…` : value, z.string().min(1).max(1000)),
  payload: z.record(z.string(), z.unknown()).default({}),
  createdAt: isoDateTimeSchema
});

export const auditEventSchema = z.object({
  id: idSchema,
  actorUserId: idSchema.nullable(),
  traceId: requestIdSchema,
  action: z.string().min(1).max(160),
  targetType: z.string().min(1).max(80),
  targetId: z.string().min(1).max(160).nullable(),
  metadata: z.record(z.string(), z.unknown()).default({}),
  createdAt: isoDateTimeSchema
});

export const createAuditEventInputSchema = z.object({
  actorUserId: idSchema.nullable(),
  traceId: requestIdSchema,
  action: z.string().min(1).max(160),
  targetType: z.string().min(1).max(80),
  targetId: z.string().min(1).max(160).nullable().default(null),
  metadata: z.record(z.string(), z.unknown()).default({})
});

export const capabilitySchema = z.object({
  id: z.string().min(1).max(160),
  kind: z.enum(["PROVIDER", "MODEL", "MCP_SERVER", "MCP_TOOL", "SKILL", "MEMORY_SCOPE", "BROWSER_POOL"]),
  displayName: z.string().min(1).max(160),
  status: integrationStatusSchema,
  statusReason: z.string().max(500).nullable(),
  requiresApproval: z.boolean()
});

export const observabilityDurationSummarySchema = z.object({
  count: z.number().int().min(0),
  min: z.number().min(0).nullable(),
  max: z.number().min(0).nullable(),
  average: z.number().min(0).nullable(),
  p50: z.number().min(0).nullable(),
  p95: z.number().min(0).nullable(),
  p99: z.number().min(0).nullable()
});

export const observabilityEndpointMetricSchema = z.object({
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]),
  route: z.string().min(1).max(240),
  statusClass: z.enum(["1xx", "2xx", "3xx", "4xx", "5xx"]),
  requestCount: z.number().int().min(0),
  errorCount: z.number().int().min(0),
  durationMs: observabilityDurationSummarySchema,
  lastSeenAt: isoDateTimeSchema.nullable()
});

export const observabilitySnapshotSchema = z.object({
  service: z.literal("space-api"),
  generatedAt: isoDateTimeSchema,
  runtime: z.object({
    startedAt: isoDateTimeSchema,
    uptimeSeconds: z.number().int().min(0),
    nodeVersion: z.string().min(1).max(80),
    pid: z.number().int().positive(),
    memory: z.object({
      rssBytes: z.number().int().min(0),
      heapUsedBytes: z.number().int().min(0),
      heapTotalBytes: z.number().int().min(0),
      externalBytes: z.number().int().min(0),
      arrayBuffersBytes: z.number().int().min(0)
    })
  }),
  totals: z.object({
    requestCount: z.number().int().min(0),
    errorCount: z.number().int().min(0),
    errorRate: z.number().min(0).max(1),
    p50Ms: z.number().min(0).nullable(),
    p95Ms: z.number().min(0).nullable(),
    p99Ms: z.number().min(0).nullable()
  }),
  endpoints: z.array(observabilityEndpointMetricSchema).max(50)
});

export const workerReadinessStatusSchema = z.enum(["RUNNING", "NO_POLLERS", "ERROR"]);

export const workerReadinessSchema = z.object({
  id: z.literal("space-worker"),
  status: workerReadinessStatusSchema,
  statusReason: z.string().min(1).max(1000),
  address: z.string().min(1).max(200),
  namespace: z.string().min(1).max(160),
  taskQueue: z.string().min(1).max(160),
  reachable: z.boolean(),
  workflowPollerCount: z.number().int().min(0),
  activityPollerCount: z.number().int().min(0),
  pollerCount: z.number().int().min(0),
  workflowBacklogCount: z.number().int().min(0).nullable(),
  activityBacklogCount: z.number().int().min(0).nullable(),
  // Additive: Temporal's approximate age of the oldest queued task.
  workflowBacklogAgeSeconds: z.number().min(0).nullable().optional(),
  activityBacklogAgeSeconds: z.number().min(0).nullable().optional(),
  pollerIdentities: z.array(z.string().min(1).max(240)).max(20),
  lastPollerAccessAt: isoDateTimeSchema.nullable(),
  checkedAt: isoDateTimeSchema
});

export const storageReadinessStatusSchema = z.enum(["VERIFIED", "WARN", "BLOCKED"]);

export const storageReadinessMountSchema = z.object({
  path: z.string().min(1).max(500),
  deviceId: z.string().min(1).max(120),
  sizeBytes: z.number().int().min(0),
  availableBytes: z.number().int().min(0),
  usedPercent: z.number().min(0).max(100)
});

export const storageReadinessSchema = z.object({
  id: z.literal("space-storage"),
  status: storageReadinessStatusSchema,
  statusReason: z.string().min(1).max(1000),
  root: storageReadinessMountSchema,
  app: storageReadinessMountSchema,
  dedicatedAppVolume: z.boolean(),
  minimumRecommendedFreeBytes: z.number().int().positive(),
  checkedAt: isoDateTimeSchema
});

export const mcpRiskLevelSchema = z.enum(["R0", "R1", "R2", "R3", "R4"]);
export const mcpTransportSchema = z.enum(["stdio", "http"]);
export const mcpApprovalModeSchema = z.enum(["DISABLED", "ALWAYS_ASK", "ALLOWLISTED"]);

const mcpServerConfigIdSchema = z.string().min(1).max(160).regex(/^[a-zA-Z0-9._:-]+$/);

export const mcpServerConfigSchema = z
  .object({
    id: mcpServerConfigIdSchema,
    displayName: z.string().trim().min(1).max(160),
    transport: mcpTransportSchema,
    command: z.string().trim().min(1).max(500).optional(),
    args: z.array(z.string().max(500)).max(50).default([]),
    url: z.string().trim().url().max(1000).optional(),
    enabled: z.boolean().default(false)
  })
  .superRefine((config, ctx) => {
    if (config.transport === "stdio" && !config.command) {
      ctx.addIssue({ code: "custom", path: ["command"], message: "stdio MCP server config requires command." });
    }
    if (config.transport === "http") {
      if (!config.url) {
        ctx.addIssue({ code: "custom", path: ["url"], message: "http MCP server config requires url." });
        return;
      }
      const protocol = new URL(config.url).protocol;
      if (protocol !== "http:" && protocol !== "https:") {
        ctx.addIssue({ code: "custom", path: ["url"], message: "http MCP server config requires http or https URL." });
      }
    }
  });

export const mcpServerConfigListSchema = z
  .array(mcpServerConfigSchema)
  .max(50)
  .superRefine((configs, ctx) => {
    const seenIds = new Set<string>();
    configs.forEach((config, index) => {
      if (seenIds.has(config.id)) {
        ctx.addIssue({ code: "custom", path: [index, "id"], message: "MCP server config ids must be unique." });
      }
      seenIds.add(config.id);
    });
  });

export const mcpDiscoverySmokeCodeSchema = z.enum([
  "CONFIG_INVALID",
  "DISCOVERY_SMOKE_DISABLED",
  "NO_CONFIGURED_SERVERS",
  "DISCOVERY_NOT_IMPLEMENTED",
  "DISCOVERY_FAILED",
  "DISCOVERY_OK"
]);

export const mcpGatewayStatusSchema = z.object({
  id: z.literal("mcp-gateway"),
  status: integrationStatusSchema,
  statusReason: z.string().min(1).max(500),
  targetSpecVersion: z.string().min(1).max(40),
  approvalMode: mcpApprovalModeSchema,
  serverCount: z.number().int().min(0),
  toolCount: z.number().int().min(0),
  lastDiscoveryAt: isoDateTimeSchema.nullable()
});

export const mcpServerSchema = z.object({
  id: z.string().min(1).max(160),
  displayName: z.string().min(1).max(160),
  transport: mcpTransportSchema,
  status: integrationStatusSchema,
  statusReason: z.string().min(1).max(500),
  schemaVersion: z.string().min(1).max(40),
  configHash: z.string().min(1).max(128),
  toolCount: z.number().int().min(0),
  lastDiscoveredAt: isoDateTimeSchema.nullable()
});

export const mcpToolSchema = z.object({
  id: z.string().min(1).max(200),
  serverId: z.string().min(1).max(160),
  name: z.string().min(1).max(160),
  riskLevel: mcpRiskLevelSchema,
  schemaHash: z.string().min(1).max(128),
  approvalRequired: z.boolean(),
  status: integrationStatusSchema,
  statusReason: z.string().min(1).max(500)
});

const capabilityBridgeStatusSchema = z.enum(["VERIFIED", "ENABLED", "DISABLED", "WARN", "ERROR"]);
// format: secret-redaction
const capabilityBridgeSensitivePattern = /api[_-]?key|secret|password|token/gi;
const capabilityBridgeTextSchema = (maxLength: number) =>
  z
    .string()
    .min(1)
    .max(maxLength)
    .transform((value) => value.replace(capabilityBridgeSensitivePattern, "[REDACTED]"));

export const spaceCapabilitySourceSchema = z.object({
  id: z.string().min(1).max(160),
  label: capabilityBridgeTextSchema(160),
  status: capabilityBridgeStatusSchema,
  statusReason: capabilityBridgeTextSchema(500),
  lastCheckedAt: isoDateTimeSchema.nullable().default(null)
});

export const spaceCapabilityMcpServerSchema = z.object({
  id: z.string().min(1).max(160),
  displayName: capabilityBridgeTextSchema(160),
  transport: mcpTransportSchema,
  status: integrationStatusSchema,
  statusReason: capabilityBridgeTextSchema(500)
});

export const spaceCapabilitySkillSchema = z.object({
  id: z.string().min(1).max(160),
  displayName: capabilityBridgeTextSchema(160),
  source: z.enum(["STATIC", "CODEX_SKILL", "OPERATOR_PROPOSAL"]),
  status: integrationStatusSchema,
  statusReason: capabilityBridgeTextSchema(500).nullable().default(null),
  contentHash: z.string().min(1).max(128)
});

export const spaceCapabilityMemorySchema = z.object({
  canonicalIndexPath: z.string().min(1).max(500),
  currentMonthPath: z.string().min(1).max(500),
  status: integrationStatusSchema,
  statusReason: capabilityBridgeTextSchema(500)
});

export const spaceCapabilityVsCodeExtensionSchema = z.object({
  id: z.string().min(1).max(200),
  displayName: capabilityBridgeTextSchema(200),
  version: z.string().min(1).max(80).nullable().default(null),
  commandCount: z.number().int().min(0).max(1000),
  status: integrationStatusSchema,
  statusReason: capabilityBridgeTextSchema(500)
});

export const spaceCapabilityCliRuntimeSchema = z.object({
  id: z.string().min(1).max(160),
  displayName: capabilityBridgeTextSchema(160),
  status: agentRuntimeStatusSchema,
  statusReason: capabilityBridgeTextSchema(500)
});

export const spaceCapabilityCodexLbRouteSchema = z.object({
  status: integrationStatusSchema,
  mode: z.string().min(1).max(80).nullable(),
  selectedAt: z.string().min(1).max(80).nullable(),
  activeUpstreams: z.array(z.string().min(1).max(120)).max(20)
});

export const spaceCapabilityGateSchema = z.object({
  id: z.string().min(1).max(160),
  status: capabilityBridgeStatusSchema,
  statusReason: capabilityBridgeTextSchema(500)
});

export const spaceCapabilitySnapshotSchema = z.object({
  id: z.literal("space-capability-snapshot"),
  generatedAt: isoDateTimeSchema,
  status: integrationStatusSchema,
  statusReason: capabilityBridgeTextSchema(500),
  sources: z.array(spaceCapabilitySourceSchema).max(50),
  mcpServers: z.array(spaceCapabilityMcpServerSchema).max(100),
  skills: z.array(spaceCapabilitySkillSchema),
  memory: spaceCapabilityMemorySchema,
  vscode: z.object({
    extensions: z.array(spaceCapabilityVsCodeExtensionSchema).max(200)
  }),
  cliRuntimes: z.array(spaceCapabilityCliRuntimeSchema).max(50),
  codexLbRoute: spaceCapabilityCodexLbRouteSchema,
  gates: z.array(spaceCapabilityGateSchema).max(50)
});

export const paneCapabilityExecutionSchema = z.enum(["force_on", "default_on", "selectable", "metadata_only", "blocked"]);

export const paneCapabilityItemSchema = z.object({
  id: z.string().min(1).max(200),
  label: z.string().min(1).max(200),
  status: capabilityBridgeStatusSchema,
  statusReason: z.string().min(1).max(500),
  execution: paneCapabilityExecutionSchema,
  requiresApproval: z.boolean()
});

export const paneCapabilityGroupSchema = z.object({
  id: z.string().min(1).max(160),
  label: z.string().min(1).max(160),
  status: capabilityBridgeStatusSchema,
  statusReason: z.string().min(1).max(500),
  items: z.array(paneCapabilityItemSchema).max(200)
});

export const paneCapabilityMatrixSchema = z.object({
  paneId: idSchema,
  paneMode: paneModeSchema,
  generatedAt: isoDateTimeSchema,
  groups: z.array(paneCapabilityGroupSchema).min(1).max(20)
});

export const mcpDiscoverySmokeResultSchema = z.object({
  id: z.literal("mcp-gateway"),
  status: integrationStatusSchema,
  code: mcpDiscoverySmokeCodeSchema,
  message: z.string().min(1).max(1000),
  targetSpecVersion: z.string().min(1).max(40),
  discoveryEnabled: z.boolean(),
  serverCount: z.number().int().min(0),
  toolCount: z.number().int().min(0),
  startedAt: isoDateTimeSchema,
  finishedAt: isoDateTimeSchema,
  durationMs: z.number().int().min(0)
});

export const mcpDiscoverySmokeCheckSchema = mcpDiscoverySmokeResultSchema.extend({
  checkId: idSchema,
  traceId: requestIdSchema,
  actorUserId: idSchema.nullable(),
  checkedAt: isoDateTimeSchema
});

const mcpToolPolicyReasonCodes = [
  "GATEWAY_DISABLED",
  "SERVER_NOT_VERIFIED",
  "TOOL_NOT_VERIFIED",
  "SCHEMA_HASH_INVALID",
  "GATEWAY_ALWAYS_ASK",
  "SCHEMA_HASH_NOT_ALLOWLISTED",
  "RISK_APPROVAL_REQUIRED",
  "TOOL_APPROVAL_REQUIRED",
  "SCHEMA_HASH_ALLOWLISTED"
] as const;

export const mcpToolPolicyReasonCodeSchema = z.enum(mcpToolPolicyReasonCodes);

export const mcpToolPolicyDecisionKindSchema = z.enum(["BLOCKED", "REQUIRES_APPROVAL", "ALLOWED"]);

export const mcpToolPolicyDecisionSchema = z.object({
  decision: mcpToolPolicyDecisionKindSchema,
  reasonCode: mcpToolPolicyReasonCodeSchema,
  approvalRequired: z.boolean(),
  canExecuteWithoutApproval: z.boolean()
});

export const mcpToolArgumentsSchema = z
  .record(z.string().min(1).max(120), z.unknown())
  .default({})
  .superRefine(boundedJsonRecord("MCP tool arguments", "support"));

export const createMcpToolExecutionInputSchema = z.object({
  roomId: idSchema.nullable().optional(),
  paneId: idSchema.nullable().optional(),
  toolId: z.string().trim().min(1).max(220),
  arguments: mcpToolArgumentsSchema,
  approvalReason: z.string().trim().min(5).max(500).optional()
});

export const mcpToolExecutionStatusSchema = z.enum(["BLOCKED", "APPROVAL_REQUIRED", "EXECUTED", "FAILED"]);

export const mcpToolExecutionCodeSchema = z.enum([
  ...mcpToolPolicyReasonCodes,
  "TOOL_NOT_FOUND",
  "SERVER_NOT_FOUND",
  "SERVER_CONFIG_MISSING",
  "TRANSPORT_NOT_SUPPORTED",
  "EXECUTION_FAILED",
  "TOOL_EXECUTION_OK",
  "TOOL_RETURNED_ERROR"
]);

export const mcpToolExecutionResultSchema = z.object({
  id: z.literal("mcp-gateway"),
  executionId: idSchema,
  status: mcpToolExecutionStatusSchema,
  code: mcpToolExecutionCodeSchema,
  message: z.string().min(1).max(1000),
  toolId: z.string().min(1).max(220),
  serverId: z.string().min(1).max(160).nullable(),
  toolName: z.string().min(1).max(160).nullable(),
  startedAt: isoDateTimeSchema,
  finishedAt: isoDateTimeSchema,
  durationMs: z.number().int().min(0),
  policy: mcpToolPolicyDecisionSchema.nullable(),
  approved: z.boolean(),
  artifact: z.lazy(() => artifactSchema).nullable()
});

export const spaceAgentMcpExecuteActionSchema = z.object({
  type: z.literal("execute"),
  arguments: mcpToolArgumentsSchema
});

export const spaceAgentMcpActionRequestSchema = z.object({
  toolId: z.string().trim().min(1).max(220),
  action: spaceAgentMcpExecuteActionSchema
});

export const spaceAgentMcpActionEnvelopeSchema = z.object({
  version: z.literal(1),
  actions: z.array(spaceAgentMcpActionRequestSchema).min(1).max(3)
});

export const spaceAgentMcpActionBridgeRequestSchema = z.object({
  roomId: idSchema,
  agentPaneId: idSchema,
  agentSessionId: idSchema,
  selectedToolIds: z.array(z.string().trim().min(1).max(220)).max(50),
  actions: z.array(spaceAgentMcpActionRequestSchema).min(1).max(3)
});

export const spaceAgentMcpActionBridgeObservationSchema = z.object({
  executionId: idSchema,
  status: mcpToolExecutionStatusSchema,
  code: mcpToolExecutionCodeSchema,
  message: z.string().min(1).max(1000),
  toolId: z.string().min(1).max(220),
  serverId: z.string().min(1).max(160).nullable(),
  toolName: z.string().min(1).max(160).nullable(),
  approved: z.boolean(),
  policyDecision: mcpToolPolicyDecisionKindSchema.nullable(),
  policyReasonCode: mcpToolPolicyReasonCodeSchema.nullable(),
  artifactId: idSchema.nullable(),
  artifactKind: artifactKindSchema.nullable(),
  artifactMimeType: z.string().min(1).max(120).nullable(),
  artifactStorageUri: z.string().min(1).max(1000).nullable(),
  durationMs: z.number().int().min(0)
});

export const spaceAgentMcpActionBridgeResultSchema = z.object({
  request: spaceAgentMcpActionRequestSchema,
  status: mcpToolExecutionStatusSchema,
  statusReason: z.string().min(1).max(1000),
  observation: spaceAgentMcpActionBridgeObservationSchema.nullable()
});

export const spaceAgentMcpActionBridgeResponseSchema = z.object({
  id: z.literal("space-agent-mcp-action-bridge"),
  results: z.array(spaceAgentMcpActionBridgeResultSchema).min(1).max(3)
});

export const workflowRunSchema = z.object({
  workflowId: idSchema,
  runId: z.string().min(1).max(160).nullable(),
  type: z.enum(["AGENT_TURN", "TOOL_APPROVAL", "BROWSER_TASK", "SWARM_MISSION", "REVIEW_AND_SHIP", "MEMORY_CONSOLIDATION", "WORKSPACE_CLEANUP"]),
  taskQueue: z.string().min(1).max(160),
  status: workflowStatusSchema,
  roomId: idSchema.nullable(),
  paneId: idSchema.nullable(),
  traceId: requestIdSchema,
  startedAt: isoDateTimeSchema,
  closedAt: isoDateTimeSchema.nullable()
});

export const turnSchema = z.object({
  id: idSchema,
  roomId: idSchema,
  paneId: idSchema.nullable(),
  workflowId: idSchema.nullable(),
  providerId: z.string().max(120).nullable(),
  modelId: z.string().max(160).nullable(),
  status: turnStatusSchema,
  prompt: z.string().max(4000).nullable().default(null),
  promptHash: z.string().regex(/^[a-f0-9]{64}$/),
  artifactIds: z.array(idSchema).max(8).default([]),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema
});

export const turnRuntimeSchema = z.enum(["DUMMY_TEMPORAL", "CODEX_APP_SERVER"]);
export const imageArtifactMimeTypeSchema = z.enum(["image/png", "image/jpeg", "image/webp"]);
export const userUploadArtifactSourceSchema = z.enum(["USER_UPLOAD", "CLIPBOARD", "DROP", "SCREEN_CAPTURE", "LIVE_RECORDING"]);
export const imageArtifactMaxBytes = 10 * 1024 * 1024;

export const artifactSchema = z.object({
  id: idSchema,
  roomId: idSchema.nullable(),
  paneId: idSchema.nullable(),
  turnId: idSchema.nullable(),
  workflowId: idSchema.nullable(),
  kind: artifactKindSchema,
  mimeType: z.string().min(1).max(120),
  storageUri: z.string().min(1).max(1000),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  byteSize: z.number().int().min(0),
  metadata: z.record(z.string(), z.unknown()).default({}),
  expiresAt: isoDateTimeSchema.nullable().default(null),
  pinnedAt: isoDateTimeSchema.nullable().default(null),
  deletedAt: isoDateTimeSchema.nullable().default(null),
  createdAt: isoDateTimeSchema
});

export const artifactCollectionSchema = z.enum(["ROOM_MEDIA", "AGENT_FILES"]);

const roomMediaBrowserKinds = new Set<z.infer<typeof artifactKindSchema>>(["IMAGE", "SCREENSHOT", "VIDEO"]);

export function isRoomMediaArtifact(artifact: z.infer<typeof artifactSchema>): boolean {
  if (artifact.storageUri.startsWith("space-artifact://user-uploads/")) return true;
  if (artifact.storageUri.startsWith("space-artifact://cli-uploads/")) return true;
  return artifact.storageUri.startsWith("space-artifact://browser-evidence/") && roomMediaBrowserKinds.has(artifact.kind);
}

export function isAgentFileArtifact(artifact: z.infer<typeof artifactSchema>): boolean {
  return artifact.storageUri.startsWith("space-artifact://agent-files/");
}

export const deleteRoomMediaResponseSchema = z
  .object({
    ok: z.boolean(),
    roomId: idSchema,
    matchedCount: z.number().int().min(0),
    deletedCount: z.number().int().min(0),
    failedCount: z.number().int().min(0),
    failedArtifactIds: z.array(idSchema)
  })
  .superRefine(deletionCountsAddUp({
    matched: "Matched media count must equal deleted plus failed counts.",
    failed: "Failed media count must equal the failed artifact ID count.",
    ok: "Room media deletion is successful only when no artifacts failed."
  }));

export const deleteRoomAgentFilesResponseSchema = z
  .object({
    ok: z.boolean(),
    roomId: idSchema,
    matchedCount: z.number().int().min(0),
    deletedCount: z.number().int().min(0),
    failedCount: z.number().int().min(0),
    failedArtifactIds: z.array(idSchema)
  })
  .superRefine(deletionCountsAddUp({
    matched: "Matched agent files must equal deleted plus failed counts.",
    failed: "Failed agent file count must equal the failed artifact ID count.",
    ok: "Room agent file deletion is successful only when no artifacts failed."
  }));

const artifactMetadataInputSchema = z
  .record(z.string().min(1).max(120), z.unknown())
  .default({})
  .superRefine(boundedJsonRecord("Artifact metadata", "supports"));

export const createArtifactInputSchema = z.object({
  roomId: idSchema.nullable().optional(),
  paneId: idSchema.nullable().optional(),
  turnId: idSchema.nullable().optional(),
  workflowId: idSchema.nullable().optional(),
  kind: artifactKindSchema,
  mimeType: z.string().trim().min(1).max(120),
  storageUri: z.string().trim().min(1).max(1000),
  sha256: z.string().trim().regex(/^[a-f0-9]{64}$/),
  byteSize: z.coerce.number().int().min(0).max(10_000_000_000),
  metadata: artifactMetadataInputSchema,
  expiresAt: isoDateTimeSchema.nullable().optional(),
  pinnedAt: isoDateTimeSchema.nullable().optional(),
  deletedAt: isoDateTimeSchema.nullable().optional()
});

export const listArtifactsQuerySchema = paginationRequestSchema.extend({
  roomId: idSchema.optional(),
  paneId: idSchema.optional(),
  workflowId: idSchema.optional(),
  kind: artifactKindSchema.optional(),
  collection: artifactCollectionSchema.optional()
});

export const updateArtifactRetentionInputSchema = z
  .object({
    expiresAt: isoDateTimeSchema.nullable().optional(),
    pinnedAt: isoDateTimeSchema.nullable().optional(),
    deletedAt: isoDateTimeSchema.nullable().optional()
  })
  .refine(...atLeastOneField("Artifact retention update must include at least one field."));

export const dummyTurnInputSchema = z.object({
  roomId: idSchema,
  paneId: idSchema,
  // Technical: a turn travels as one Temporal payload (2 MB; until 31/10 the prompt held 16,000 characters).
  prompt: z.string().trim().min(1).max(1_000_000),
  artifactIds: z.array(idSchema).max(turnArtifactMaxCount).default([]),
  providerId: z.string().trim().max(120).nullable().optional(),
  providerSessionId: z.string().trim().min(1).max(200).optional(),
  modelId: z.string().trim().min(1).max(160).nullable().optional(),
  reasoningEffort: cliReasoningEffortSchema.nullable().optional(),
  agentSessionId: idSchema.optional(),
  agentRunId: idSchema.optional(),
  roomAgentMissionId: idSchema.optional(),
  roomAgentOperatorRequest: z.string().trim().min(1).max(4000).optional(),
  roomAgentContinuation: z.object({
    sourceRunId: idSchema,
    generation: z.number().int().min(1).max(16)
  }).optional(),
  agentUserMessageId: idSchema.optional(),
  agentAssistantMessageId: idSchema.optional(),
  agentThreadId: z.string().trim().min(1).max(200).nullable().optional(),
  operatorUserId: idSchema.optional(),
  selectedToolIds: z.array(z.string().trim().min(1).max(160)).max(50).optional(),
  permissionMode: permissionModeSchema.nullable().default(null),
  collaborationMode: collaborationModeSchema.default("default"),
  traceId: requestIdSchema,
  // Optional W3C trace context of the originating request (additive; see
  // docs/quality/observability.md). Never part of a workflow id.
  traceparent: traceparentSchema.optional(),
  // Space Dots Stage 3 (additive): a gateway-enabled native Chat turn.
  dotId: dotIdSchema.optional(),
  toolGateway: z.literal("space-dot-tools-v1").optional(),
  /** Where a Claude Code turn calls the gateway; a Codex turn has it in the thread. */
  toolGatewayMcpUrl: z.string().url().optional(),
  developerContext: z.string().trim().min(1).max(16000).optional(),
  // Stage 4: work the Dot proposed itself runs read-only, whatever the session's mode.
  dotWorkMode: z.literal("PROACTIVE").optional()
});

export const roomAgentSupervisorQueueItemSchema = z.object({
  missionId: idSchema,
  turn: dummyTurnInputSchema
});

export const roomAgentSupervisorInputSchema = z
  .object({
    roomId: idSchema,
    pending: z.array(roomAgentSupervisorQueueItemSchema).max(100).default([]),
    monitoringMissionIds: z.array(idSchema).max(100).default([]),
    interrupted: z.array(z.object({
      item: roomAgentSupervisorQueueItemSchema,
      reason: z.string().min(1).max(500)
    })).max(100).default([]),
    processedCount: z.number().int().min(0).default(0)
  })
  .superRefine((input, context) => {
    input.pending.forEach((item, index) => {
      if (item.turn.roomId !== input.roomId) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["pending", index, "turn", "roomId"],
          message: "Queued room-agent turns must belong to the supervisor room."
        });
      }
    });
  });

export const roomAgentSupervisorStopSignalSchema = z.object({
  missionId: idSchema.nullable().default(null),
  reason: z.string().trim().min(1).max(500)
});

export const createTurnInputSchema = z.object({
  roomId: idSchema,
  paneId: idSchema,
  prompt: z.string().trim().min(1).max(4000),
  artifactIds: z.array(idSchema).max(turnArtifactMaxCount).default([]),
  runtime: turnRuntimeSchema.default("DUMMY_TEMPORAL")
});

export const turnStartResultSchema = z.object({
  workflowId: idSchema,
  runId: z.string().min(1).max(160).nullable(),
  roomId: idSchema,
  paneId: idSchema,
  traceId: requestIdSchema,
  status: z.literal("QUEUED"),
  runtime: turnRuntimeSchema.default("DUMMY_TEMPORAL"),
  artifactIds: z.array(idSchema).max(turnArtifactMaxCount).default([]),
  turnId: idSchema.optional()
});

export const listTurnsQuerySchema = paginationRequestSchema.extend({
  roomId: idSchema.optional()
});

export const dummyTurnResultSchema = z.object({
  workflowId: idSchema,
  roomId: idSchema,
  paneId: idSchema,
  traceId: requestIdSchema,
  status: z.literal("COMPLETED"),
  message: z.string().min(1).max(1000)
});

export const roomAgentTurnOutcomeSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("VERIFIED"),
    pendingActionIds: z.array(idSchema).max(64).optional(),
    executedActionCount: z.number().int().min(1).max(100),
    statusReason: z.string().min(1).max(1000)
  }),
  z.object({
    status: z.literal("UNVERIFIED"),
    executedActionCount: z.number().int().min(0).max(100),
    statusReason: z.string().min(1).max(1000)
  })
]);

export const turnWorkflowResultSchema = z.object({
  workflowId: idSchema,
  roomId: idSchema,
  paneId: idSchema,
  traceId: requestIdSchema,
  status: z.enum(["COMPLETED", "FAILED", "CANCELLED"]),
  message: z.string().min(1).max(1000),
  roomAgentOutcome: roomAgentTurnOutcomeSchema.optional()
});

export const memoryScopeSchema = z.enum(["ROOM", "PROJECT", "SYSTEM"]);
export const memorySearchModeSchema = z.enum(["keyword", "semantic"]);
export const memoryTagSchema = z.string()
  .trim()
  .min(1)
  .max(48)
  .regex(
    /^[\p{L}\p{N}](?:[\p{L}\p{N}._-]| [\p{L}\p{N}._-])*$/u,
    "Memory tags may contain letters, numbers, single spaces, dots, underscores, and hyphens."
  );
export const memoryTagsSchema = z.array(memoryTagSchema)
  .max(12)
  .superRefine((tags, ctx) => {
    const seen = new Set<string>();
    tags.forEach((tag, index) => {
      const normalized = tag.toLowerCase();
      if (seen.has(normalized)) {
        ctx.addIssue({ code: "custom", path: [index], message: "Memory tags must be unique regardless of case." });
      }
      seen.add(normalized);
    });
  });

const memorySearchLaneSchema = z.object({
  status: integrationStatusSchema,
  statusReason: z.string().min(1).max(500),
  checkedAt: isoDateTimeSchema.nullable()
});

export const memorySearchStatusSchema = z.object({
  mode: memorySearchModeSchema,
  keyword: memorySearchLaneSchema,
  semantic: memorySearchLaneSchema
});

export const memoryEmbeddingSmokeCodeSchema = z.enum([
  "EMBEDDING_SMOKE_DISABLED",
  "RUNTIME_STORE_NOT_POSTGRES",
  "PGVECTOR_UNAVAILABLE",
  "EMBEDDING_PROVIDER_MISSING",
  "EMBEDDING_PROVIDER_UNVERIFIED",
  "EMBEDDING_PROVIDER_UNSUPPORTED",
  "EMBEDDING_KEY_NAME_NOT_DEDICATED",
  "EMBEDDING_CREDENTIAL_MISSING",
  "EMBEDDING_KEY_FILE_UNREADABLE",
  "EMBEDDING_PROVIDER_CONFIG_INVALID",
  "EMBEDDING_PROVIDER_SMOKE_FAILED",
  "EMBEDDING_PROVIDER_RESPONSE_INVALID",
  "EMBEDDING_DIMENSIONS_MISMATCH",
  "EMBEDDING_SMOKE_OK"
]);

export const memoryEmbeddingSmokeResultSchema = z.object({
  id: z.literal("memory-embedding-smoke"),
  status: integrationStatusSchema,
  code: memoryEmbeddingSmokeCodeSchema,
  message: z.string().min(1).max(1000),
  smokeEnabled: z.boolean(),
  provider: z.string().min(1).max(160).nullable(),
  model: z.string().min(1).max(160).nullable(),
  dimensions: z.number().int().positive().max(4096),
  pgvectorReady: z.boolean(),
  embeddingProviderReady: z.boolean(),
  startedAt: isoDateTimeSchema,
  finishedAt: isoDateTimeSchema,
  durationMs: z.number().int().min(0)
});

export const memoryEmbeddingSmokeCheckSchema = memoryEmbeddingSmokeResultSchema.extend({
  checkId: idSchema,
  traceId: requestIdSchema,
  actorUserId: idSchema.nullable(),
  checkedAt: isoDateTimeSchema
});

export const memoryVectorReadinessCodeSchema = z.enum([
  "VECTOR_STORE_NOT_POSTGRES",
  "PGVECTOR_EXTENSION_MISSING",
  "MEMORY_EMBEDDING_COLUMN_MISSING",
  "MEMORY_EMBEDDING_DIMENSIONS_MISMATCH",
  "MEMORY_VECTOR_INDEX_MISSING",
  "MEMORY_VECTOR_READY"
]);

export const memoryVectorReadinessSchema = z.object({
  id: z.literal("memory-vector-readiness"),
  status: integrationStatusSchema,
  code: memoryVectorReadinessCodeSchema,
  message: z.string().min(1).max(1000),
  runtimeStore: z.enum(["memory", "postgres"]),
  extensionInstalled: z.boolean(),
  extensionVersion: z.string().min(1).max(80).nullable(),
  embeddingColumnReady: z.boolean(),
  embeddingDimensions: z.number().int().positive().max(4096).nullable(),
  expectedDimensions: z.number().int().positive().max(4096),
  vectorIndexReady: z.boolean(),
  checkedAt: isoDateTimeSchema
});

// A memory's body is whole, any length (operator 31/10 «Βγάλε όλα τα όρια»: until then saves were cut at 10,000 characters).
export const memoryEntrySchema = z.object({
  id: idSchema,
  scope: memoryScopeSchema,
  roomId: idSchema.nullable(),
  title: z.string().min(1).max(160),
  body: z.string().min(1),
  provenance: z.string().min(1).max(500),
  createdAt: isoDateTimeSchema
});

export const memoryGraphNodeTypeSchema = z.enum(["SOURCE", "SECTION", "MEMORY", "ROOM", "PROVENANCE", "TOPIC", "CACHE_RECORD"]);
export const memoryGraphEdgeTypeSchema = z.enum([
  "CONTAINS",
  "BELONGS_TO_ROOM",
  "DERIVED_FROM",
  "TAGGED_WITH",
  "SEMANTICALLY_RELATED",
  "CACHED_AS",
  "DUPLICATES",
  "SUPERSEDES",
  "CONFLICTS_WITH"
]);
export const memoryLifecycleStatusSchema = z.enum(["ACTIVE", "ARCHIVED"]);
export const memoryIssueTypeSchema = z.enum([
  "MISSING_TIMESTAMP",
  "INVALID_MARKER",
  "EXACT_DUPLICATE",
  "NEAR_DUPLICATE",
  "CONFLICT",
  "STALE",
  "CACHE_MISMATCH"
]);
export const memoryIssueSeveritySchema = z.enum(["INFO", "WARN", "ERROR"]);
export const memoryIssueStatusSchema = z.enum(["OPEN", "IGNORED", "RESOLVED"]);
export const memoryGraphTopicOriginSchema = z.enum(["EXPLICIT_TAG", "DERIVED_TFIDF"]);
export const memoryGraphEdgeOriginSchema = z.enum([
  "EXPLICIT_TAG",
  "DERIVED_TFIDF",
  "DETERMINISTIC_TFIDF",
  "EMBEDDING"
]);
export const memoryGraphTopicAssignmentSchema = z.object({
  label: memoryTagSchema,
  origin: memoryGraphTopicOriginSchema,
  confidence: z.number().min(0).max(1)
}).strict();

export const memoryGraphRecordSchema = z
  .object({
    id: idSchema,
    sourcePath: z.string().min(1).max(1000),
    sectionId: idSchema,
    title: z.string().min(1).max(500),
    body: z.string().min(1).max(100000),
    createdAt: isoDateTimeSchema,
    scope: memoryScopeSchema,
    roomId: idSchema.nullable(),
    provenance: z.string().min(1).max(1000),
    contentHash: z.string().regex(/^[a-f0-9]{64}$/),
    lifecycleStatus: memoryLifecycleStatusSchema,
    tags: memoryTagsSchema.optional(),
    topics: z.array(memoryGraphTopicAssignmentSchema).max(24).optional(),
    sourceStart: z.number().int().min(0).optional(),
    sourceEnd: z.number().int().min(1).optional(),
    markerId: idSchema.nullable().optional()
  })
  .superRefine((record, ctx) => {
    if ((record.sourceStart === undefined) !== (record.sourceEnd === undefined)) {
      ctx.addIssue({ code: "custom", path: ["sourceStart"], message: "Source spans require both offsets." });
    }
    if (record.sourceStart !== undefined && record.sourceEnd !== undefined && record.sourceEnd <= record.sourceStart) {
      ctx.addIssue({ code: "custom", path: ["sourceEnd"], message: "Source spans must be non-empty and ordered." });
    }
  });

const memoryGraphPositionSchema = z
  .object({
    x: z.number().finite().min(-1_000_000).max(1_000_000),
    y: z.number().finite().min(-1_000_000).max(1_000_000)
  })
  .strict();

export const memoryGraphNodePositionSchema = z
  .object({
    clustered: memoryGraphPositionSchema,
    relations: memoryGraphPositionSchema
  })
  .strict();

export const memoryGraphNodeSchema = z.object({
  id: idSchema,
  type: memoryGraphNodeTypeSchema,
  label: z.string().min(1).max(1000),
  sourcePath: z.string().min(1).max(1000).nullable(),
  recordId: idSchema.nullable(),
  clusterId: idSchema.nullable().optional(),
  cacheRecordId: idSchema.nullable().optional(),
  position: memoryGraphNodePositionSchema.optional()
});

export const memoryGraphEdgeSchema = z.object({
  id: idSchema,
  type: memoryGraphEdgeTypeSchema,
  source: idSchema,
  target: idSchema,
  origin: memoryGraphEdgeOriginSchema.optional(),
  confidence: z.number().min(0).max(1).optional(),
  evidence: z.string().min(1).max(500).optional()
}).strict().superRefine((edge, ctx) => {
  if (edge.type !== "TAGGED_WITH" && edge.type !== "SEMANTICALLY_RELATED") return;
  if (!edge.origin) ctx.addIssue({ code: "custom", path: ["origin"], message: `${edge.type} edges require an origin.` });
  if (edge.confidence === undefined) {
    ctx.addIssue({ code: "custom", path: ["confidence"], message: `${edge.type} edges require confidence.` });
  }
  if (!edge.evidence) ctx.addIssue({ code: "custom", path: ["evidence"], message: `${edge.type} edges require evidence.` });
  if (edge.type === "TAGGED_WITH" && edge.origin && !["EXPLICIT_TAG", "DERIVED_TFIDF"].includes(edge.origin)) {
    ctx.addIssue({ code: "custom", path: ["origin"], message: "TAGGED_WITH origin must describe a topic assignment." });
  }
  if (edge.type === "SEMANTICALLY_RELATED" && edge.origin && !["DETERMINISTIC_TFIDF", "EMBEDDING"].includes(edge.origin)) {
    ctx.addIssue({ code: "custom", path: ["origin"], message: "SEMANTICALLY_RELATED origin must describe a similarity method." });
  }
});

export const memoryGraphIssueSchema = z.object({
  id: idSchema,
  type: memoryIssueTypeSchema,
  severity: memoryIssueSeveritySchema,
  status: memoryIssueStatusSchema,
  confidence: z.number().min(0).max(1),
  recordId: idSchema.nullable(),
  sourcePath: z.string().min(1).max(1000),
  evidence: z.string().min(1).max(4000),
  statusReason: z.string().min(1).max(2000).nullable().optional(),
  stateVersion: z.number().int().min(1).nullable().optional(),
  stateUpdatedAt: isoDateTimeSchema.nullable().optional()
});

export const memoryGraphSummarySchema = z.object({
  sourceCount: z.number().int().min(0),
  recordCount: z.number().int().min(0),
  nodeCount: z.number().int().min(0),
  edgeCount: z.number().int().min(0),
  issueCount: z.number().int().min(0)
});

export const memoryGraphSnapshotSchema = z
  .object({
    version: z.union([z.literal(1), z.literal(2)]),
    layoutVersion: z.union([z.literal(1), z.literal(2)]).optional(),
    taxonomyVersion: z.union([z.literal(1), z.literal(2)]).optional(),
    revisionHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    generatedAt: isoDateTimeSchema,
    sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
    // No count or total-text caps (No Arbitrary Limits): 10,000 records (12/11) and then 16M characters (5/12) each failed the nightly all-months refresh.
    records: z.array(memoryGraphRecordSchema),
    nodes: z.array(memoryGraphNodeSchema),
    edges: z.array(memoryGraphEdgeSchema),
    issues: z.array(memoryGraphIssueSchema),
    summary: memoryGraphSummarySchema
  })
  .strict()
  .superRefine((snapshot, ctx) => {
    const expectedCounts = {
      recordCount: snapshot.records.length,
      nodeCount: snapshot.nodes.length,
      edgeCount: snapshot.edges.length,
      issueCount: snapshot.issues.length
    };
    for (const [field, count] of Object.entries(expectedCounts)) {
      if (snapshot.summary[field as keyof typeof expectedCounts] !== count) {
        ctx.addIssue({ code: "custom", path: ["summary", field], message: `${field} does not match snapshot contents.` });
      }
    }
    const recordIds = new Set(snapshot.records.map((record) => record.id));
    const nodeIds = new Set(snapshot.nodes.map((node) => node.id));
    const issueIds = new Set(snapshot.issues.map((issue) => issue.id));
    if (recordIds.size !== snapshot.records.length) {
      ctx.addIssue({ code: "custom", path: ["records"], message: "Snapshot record IDs must be unique." });
    }
    if (nodeIds.size !== snapshot.nodes.length) {
      ctx.addIssue({ code: "custom", path: ["nodes"], message: "Snapshot node IDs must be unique." });
    }
    if (issueIds.size !== snapshot.issues.length) {
      ctx.addIssue({ code: "custom", path: ["issues"], message: "Snapshot issue IDs must be unique." });
    }
    snapshot.nodes.forEach((node, index) => {
      if (node.recordId && !recordIds.has(node.recordId)) {
        ctx.addIssue({ code: "custom", path: ["nodes", index, "recordId"], message: "Node record reference is missing." });
      }
      if (snapshot.layoutVersion !== undefined && !node.position) {
        ctx.addIssue({ code: "custom", path: ["nodes", index, "position"], message: "Versioned layouts require every node position." });
      }
    });
    if (snapshot.version === 2) {
      if (snapshot.layoutVersion !== 2) {
        ctx.addIssue({ code: "custom", path: ["layoutVersion"], message: "Version-2 snapshots require layout version 2." });
      }
      if (snapshot.taxonomyVersion === undefined) {
        ctx.addIssue({ code: "custom", path: ["taxonomyVersion"], message: "Version-2 snapshots require a taxonomy version." });
      }
      if (!snapshot.revisionHash) {
        ctx.addIssue({ code: "custom", path: ["revisionHash"], message: "Version-2 snapshots require a revision hash." });
      }
    }
    snapshot.edges.forEach((edge, index) => {
      if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) {
        ctx.addIssue({ code: "custom", path: ["edges", index], message: "Edge endpoints must reference snapshot nodes." });
      }
    });
    snapshot.issues.forEach((issue, index) => {
      if (issue.recordId && !recordIds.has(issue.recordId)) {
        ctx.addIssue({ code: "custom", path: ["issues", index, "recordId"], message: "Issue record reference is missing." });
      }
    });
  });

// format: iso-date
export const memoryGraphMonthSchema = z.string().regex(/^(?:20\d{2}-(?:0[1-9]|1[0-2])|all)$/);

export const memoryGraphFiltersSchema = z.object({
  q: z.string().max(200).nullable(),
  nodeType: memoryGraphNodeTypeSchema.nullable(),
  scope: memoryScopeSchema.nullable().optional(),
  roomId: idSchema.nullable(),
  sourcePath: z.string().max(1000).nullable(),
  lifecycleStatus: memoryLifecycleStatusSchema.nullable(),
  relationMode: z.enum(["CLUSTERED", "RELATIONS"]).optional(),
  month: memoryGraphMonthSchema.nullable().optional()
});

export const memoryGraphPayloadSchema = z.object({
  version: z.union([z.literal(1), z.literal(2)]),
  generatedAt: isoDateTimeSchema,
  sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
  revisionHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  isStale: z.boolean(),
  summary: memoryGraphSummarySchema,
  nodes: z.array(memoryGraphNodeSchema).max(500),
  edges: z.array(memoryGraphEdgeSchema).max(2000),
  layoutVersion: z.union([z.literal(1), z.literal(2)]).optional(),
  taxonomyVersion: z.union([z.literal(1), z.literal(2)]).optional(),
  filters: memoryGraphFiltersSchema,
  months: z.array(z.string().max(7)).default([])
});

export const memoryGraphOverviewPayloadSchema = memoryGraphPayloadSchema
  .omit({ nodes: true, edges: true })
  .extend({
    nodes: z.array(memoryGraphNodeSchema).max(2000),
    edges: z.array(memoryGraphEdgeSchema).max(6000),
    totalMatchingNodes: z.number().int().min(0),
    totalMatchingEdges: z.number().int().min(0),
    truncated: z.boolean()
  });

export const memoryGraphNodeDetailSchema = z.object({
  node: memoryGraphNodeSchema,
  record: memoryGraphRecordSchema.nullable(),
  relatedNodes: z.array(memoryGraphNodeSchema),
  relatedEdges: z.array(memoryGraphEdgeSchema).default([]),
  issues: z.array(memoryGraphIssueSchema)
});

export const listMemoryGraphQuerySchema = paginationRequestSchema.extend({
  sortBy: z.enum(["label", "type"]).default("label"),
  q: z.string().trim().min(1).max(200).optional(),
  nodeType: memoryGraphNodeTypeSchema.optional(),
  scope: memoryScopeSchema.optional(),
  roomId: idSchema.optional(),
  sourcePath: z.string().trim().min(1).max(1000).optional(),
  lifecycleStatus: memoryLifecycleStatusSchema.optional(),
  month: memoryGraphMonthSchema.optional(),
  relationMode: z.enum(["CLUSTERED", "RELATIONS"]).default("RELATIONS")
});

export const listMemoryGraphOverviewQuerySchema = listMemoryGraphQuerySchema.omit({
  page: true,
  pageSize: true,
  sortBy: true,
  sortOrder: true
});

export const memoryCalendarQuerySchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100).optional(),
  month: memoryGraphMonthSchema.optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()
});

export const memoryCalendarRecordSchema = z.object({
  id: idSchema,
  title: z.string().min(1).max(500),
  createdAt: isoDateTimeSchema,
  sourcePath: z.string().min(1).max(1000).nullable(),
  excerpt: z.string().max(2000),
  tags: z.array(z.string()).default([]),
  topics: z.array(z.string()).default([]),
  charCount: z.number().int().min(0)
});

export const memoryCalendarResponseSchema = z.object({
  year: z.number().int(),
  month: z.string(),
  selectedDate: z.string().nullable().optional(),
  availableMonths: z.array(z.string()),
  availableYears: z.array(z.number().int()),
  stats: z.object({
    totalMemories: z.number().int(),
    activeDays: z.number().int(),
    yearMemories: z.number().int(),
    maxDailyCount: z.number().int()
  }),
  heatMap: z.record(z.string(), z.object({
    count: z.number().int(),
    bytes: z.number().int()
  })),
  records: z.array(memoryCalendarRecordSchema)
});

export const listMemoryIssuesQuerySchema = paginationRequestSchema.extend({
  sortBy: z.enum(["severity", "type", "status"]).default("severity"),
  type: memoryIssueTypeSchema.optional(),
  severity: memoryIssueSeveritySchema.optional(),
  status: memoryIssueStatusSchema.optional(),
  recordId: idSchema.optional()
});

export const patchMemoryIssueInputSchema = z
  .object({
    status: memoryIssueStatusSchema,
    reason: z.string().trim().min(1).max(2000).nullable().default(null),
    expectedVersion: z.number().int().min(1).optional()
  })
  .strict()
  .superRefine((input, ctx) => {
    if (input.status === "IGNORED" && input.reason === null) {
      ctx.addIssue({ code: "custom", path: ["reason"], message: "Ignored issues require an operator reason." });
    }
  });

const memoryStateHashSchema = z.string().regex(/^[a-f0-9]{64}$/);
const memoryStateMetadataSchema = z
  .record(z.string().min(1).max(200), z.unknown())
  .refine(...jsonFitsWithin(65_536, "Memory state metadata exceeds its aggregate bound."));

export const memoryCacheLinkSourceSchema = z.enum(["CANONICAL_SAVE", "EXACT_BACKFILL", "REPAIR"]);
export const memoryCacheLinkSchema = z
  .object({
    memoryRecordId: idSchema,
    canonicalMemoryId: idSchema,
    linkSource: memoryCacheLinkSourceSchema,
    linkedAt: isoDateTimeSchema
  })
  .strict();
export const linkMemoryCacheInputSchema = memoryCacheLinkSchema.omit({ linkedAt: true }).strict();
export const listMemoryCacheLinksQuerySchema = z
  .object({
    memoryRecordIds: z.array(idSchema).min(1).max(500).optional(),
    limit: z.number().int().min(1).max(500).default(500)
  })
  .strict();

export const memoryIssueStateSchema = z
  .object({
    issueId: idSchema,
    issueType: memoryIssueTypeSchema,
    recordId: idSchema.nullable(),
    sourceHash: memoryStateHashSchema,
    status: memoryIssueStatusSchema,
    reason: z.string().min(1).max(2000).nullable(),
    actorUserId: idSchema,
    version: z.number().int().min(1),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema
  })
  .strict();
export const upsertMemoryIssueStateInputSchema = z
  .object({
    issueId: idSchema,
    issueType: memoryIssueTypeSchema,
    recordId: idSchema.nullable().default(null),
    sourceHash: memoryStateHashSchema,
    status: memoryIssueStatusSchema,
    reason: z.string().trim().min(1).max(2000).nullable().default(null),
    actorUserId: idSchema,
    expectedVersion: z.number().int().min(1).optional()
  })
  .strict();
export const listMemoryIssueStatesQuerySchema = paginationRequestSchema.extend({
  pageSize: z.coerce.number().int().min(1).max(500).default(25),
  issueIds: z.array(idSchema).min(1).max(500).optional(),
  status: memoryIssueStatusSchema.optional(),
  recordId: idSchema.optional()
});

export const memoryConsolidationModeSchema = z.enum(["AUDIT", "REPAIR"]);
export const memoryConsolidationTriggerSchema = z.enum(["OPERATOR", "SCHEDULED"]);
export const memoryConsolidationStatusSchema = z.enum(["QUEUED", "RUNNING", "SUCCEEDED", "FAILED", "CANCELLED"]);
export const memoryConsolidationFindingStatusSchema = z.enum(["OPEN", "APPLIED", "SKIPPED"]);
export const memoryConsolidationOperationKindSchema = z.enum([
  "LINK_CACHE",
  "NORMALIZE_MARKER",
  "ARCHIVE_EXACT_DUPLICATE",
  "ARCHIVE_SUPERSEDED",
  "REPORT_ISSUE"
]);
export const memoryConsolidationOperationStatusSchema = z.enum(["PROPOSED", "APPLYING", "APPLIED", "SKIPPED", "FAILED"]);
export const createMemoryConsolidationInputSchema = z
  .object({ mode: memoryConsolidationModeSchema })
  .strict();

export const memoryConsolidationRunSchema = z
  .object({
    id: idSchema,
    mode: memoryConsolidationModeSchema,
    triggerKind: memoryConsolidationTriggerSchema,
    status: memoryConsolidationStatusSchema,
    workflowId: idSchema,
    dedupeKey: z.string().min(8).max(240),
    sourceHash: memoryStateHashSchema.nullable(),
    actorUserId: idSchema.nullable(),
    progressCompleted: z.number().int().min(0),
    progressTotal: z.number().int().min(0),
    findingCount: z.number().int().min(0),
    appliedOperationCount: z.number().int().min(0),
    skippedOperationCount: z.number().int().min(0),
    failedOperationCount: z.number().int().min(0),
    metrics: memoryStateMetadataSchema,
    modelId: z.string().min(1).max(240).nullable(),
    aiVerified: z.boolean(),
    aiEvidence: memoryStateMetadataSchema,
    statusReason: z.string().min(1).max(2000).nullable(),
    createdAt: isoDateTimeSchema,
    startedAt: isoDateTimeSchema.nullable(),
    completedAt: isoDateTimeSchema.nullable(),
    updatedAt: isoDateTimeSchema
  })
  .strict()
  .superRefine((run, ctx) => {
    if (run.progressCompleted > run.progressTotal) {
      ctx.addIssue({ code: "custom", path: ["progressCompleted"], message: "Completed progress cannot exceed total progress." });
    }
    operatorRunNeedsActor(run, ctx);
    if (run.status === "RUNNING" && !run.startedAt) {
      ctx.addIssue({ code: "custom", path: ["startedAt"], message: "Running consolidations require a start timestamp." });
    }
    if (["SUCCEEDED", "FAILED", "CANCELLED"].includes(run.status) && !run.completedAt) {
      ctx.addIssue({ code: "custom", path: ["completedAt"], message: "Terminal consolidations require a completion timestamp." });
    }
    if (run.status === "FAILED" && !run.statusReason) {
      ctx.addIssue({ code: "custom", path: ["statusReason"], message: "Failed consolidations require a reason." });
    }
  });

export const createMemoryConsolidationRunInputSchema = z
  .object({
    mode: memoryConsolidationModeSchema,
    triggerKind: memoryConsolidationTriggerSchema,
    workflowId: idSchema,
    dedupeKey: z.string().trim().min(8).max(240),
    sourceHash: memoryStateHashSchema.nullable().default(null),
    actorUserId: idSchema.nullable().default(null)
  })
  .strict()
  .superRefine(operatorRunNeedsActor);

export const updateMemoryConsolidationRunInputSchema = z
  .object({
    status: memoryConsolidationStatusSchema,
    sourceHash: memoryStateHashSchema.nullable().optional(),
    progressCompleted: z.number().int().min(0).optional(),
    progressTotal: z.number().int().min(0).optional(),
    findingCount: z.number().int().min(0).optional(),
    appliedOperationCount: z.number().int().min(0).optional(),
    skippedOperationCount: z.number().int().min(0).optional(),
    failedOperationCount: z.number().int().min(0).optional(),
    metrics: memoryStateMetadataSchema.optional(),
    modelId: z.string().min(1).max(240).nullable().optional(),
    aiVerified: z.boolean().optional(),
    aiEvidence: memoryStateMetadataSchema.optional(),
    statusReason: z.string().trim().min(1).max(2000).nullable().optional()
  })
  .strict();

export const memoryConsolidationFindingSchema = z
  .object({
    id: idSchema,
    runId: idSchema,
    issueId: idSchema.nullable(),
    findingType: memoryIssueTypeSchema,
    severity: memoryIssueSeveritySchema,
    status: memoryConsolidationFindingStatusSchema,
    confidence: z.number().min(0).max(1),
    recordIds: z.array(idSchema).max(100),
    sourcePath: z.string().min(1).max(1000),
    evidence: z.string().min(1).max(4000),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema
  })
  .strict();
export const createMemoryConsolidationFindingInputSchema = memoryConsolidationFindingSchema
  .omit({ id: true, status: true, createdAt: true, updatedAt: true })
  .extend({ issueId: idSchema.nullable().default(null) })
  .strict();
export const updateMemoryConsolidationFindingInputSchema = z.object({
  status: memoryConsolidationFindingStatusSchema
}).strict();

export const memoryConsolidationOperationSchema = z
  .object({
    id: idSchema,
    runId: idSchema,
    findingId: idSchema.nullable(),
    operationKind: memoryConsolidationOperationKindSchema,
    status: memoryConsolidationOperationStatusSchema,
    recordIds: z.array(idSchema).min(1).max(100),
    changeSetId: idSchema.nullable(),
    reason: z.string().min(1).max(2000),
    statusReason: z.string().min(1).max(2000).nullable(),
    createdAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema,
    appliedAt: isoDateTimeSchema.nullable()
  })
  .strict()
  .superRefine((operation, ctx) => {
    if (operation.status === "APPLIED" && !operation.appliedAt) {
      ctx.addIssue({ code: "custom", path: ["appliedAt"], message: "Applied operations require an applied timestamp." });
    }
    if (operation.status === "FAILED" && !operation.statusReason) {
      ctx.addIssue({ code: "custom", path: ["statusReason"], message: "Failed operations require a reason." });
    }
  });
export const createMemoryConsolidationOperationInputSchema = z
  .object({
    runId: idSchema,
    findingId: idSchema.nullable().default(null),
    operationKind: memoryConsolidationOperationKindSchema,
    recordIds: z.array(idSchema).min(1).max(100),
    reason: z.string().trim().min(1).max(2000)
  })
  .strict();
export const updateMemoryConsolidationOperationInputSchema = z
  .object({
    status: memoryConsolidationOperationStatusSchema,
    changeSetId: idSchema.nullable().optional(),
    statusReason: z.string().trim().min(1).max(2000).nullable().optional()
  })
  .strict();

export const memoryConsolidationScheduleSchema = z
  .object({
    status: z.enum(["SCHEDULED", "ALREADY_SCHEDULED"]),
    workflowId: idSchema,
    runId: idSchema.nullable()
  })
  .strict();
export const memoryConsolidationCommandResponseSchema = z
  .object({
    run: memoryConsolidationRunSchema,
    schedule: memoryConsolidationScheduleSchema,
    maintenanceEnabled: z.boolean(),
    mutationsEnabled: z.boolean()
  })
  .strict();
export const memoryConsolidationDetailSchema = z
  .object({
    run: memoryConsolidationRunSchema,
    findings: z.array(memoryConsolidationFindingSchema),
    operations: z.array(memoryConsolidationOperationSchema),
    maintenanceEnabled: z.boolean(),
    mutationsEnabled: z.boolean()
  })
  .strict();
export const memoryConsolidationWorkflowInputSchema = z
  .object({
    runId: idSchema,
    traceId: idSchema
  })
  .strict();

export const memoryAiAuditSuggestionSchema = z
  .object({
    issueId: idSchema,
    operationKind: memoryConsolidationOperationKindSchema,
    confidence: z.number().min(0).max(1),
    rationale: z.string().trim().min(1).max(1000)
  })
  .strict();
export const memoryAiAuditResponseSchema = z
  .object({
    suggestions: z.array(memoryAiAuditSuggestionSchema).max(100)
  })
  .strict();
export const memoryAiAuditResultSchema = z
  .object({
    status: z.enum(["DISABLED", "VERIFIED", "DEGRADED"]),
    verified: z.boolean(),
    modelId: z.string().trim().min(1).max(240).nullable(),
    suggestionCount: z.number().int().min(0).max(100),
    downgradedCount: z.number().int().min(0).max(100),
    evidence: memoryStateMetadataSchema
  })
  .strict()
  .superRefine((result, ctx) => {
    if (result.status === "VERIFIED" && (!result.verified || !result.modelId)) {
      ctx.addIssue({ code: "custom", path: ["verified"], message: "Verified AI audit results require a model." });
    }
    if (result.status !== "VERIFIED" && result.verified) {
      ctx.addIssue({ code: "custom", path: ["verified"], message: "Only VERIFIED AI audit results may set verified=true." });
    }
  });

export const memoryCommandIdempotencySchema = z
  .object({
    commandScope: z.string().min(3).max(120),
    actorKey: z.string().min(3).max(240),
    idempotencyKeyHash: memoryStateHashSchema,
    requestHash: memoryStateHashSchema,
    resourceType: z.string().min(3).max(120),
    resourceId: idSchema,
    workflowId: idSchema.nullable(),
    createdAt: isoDateTimeSchema
  })
  .strict();
export const memoryCommandIdempotencyKeySchema = z
  .string()
  .trim()
  .min(8)
  .max(200)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
export const claimMemoryCommandInputSchema = memoryCommandIdempotencySchema.omit({ createdAt: true }).strict();
export const memoryCommandClaimSchema = z.object({
  record: memoryCommandIdempotencySchema,
  created: z.boolean()
}).strict();

export const memoryChangeKindSchema = z.enum(["EDIT", "MERGE", "ARCHIVE", "ROLLBACK"]);
export const memoryChangeStatusSchema = z.enum([
  "PROPOSED",
  "APPROVED",
  "APPLYING",
  "APPLIED",
  "FAILED",
  "ROLLED_BACK",
  "REJECTED"
]);
const memoryChangeHashSchema = z.string().regex(/^[a-f0-9]{64}$/);
const memoryChangeSnapshotSchema = z.string().max(2_000_000);

const memoryNodeChangeSetBaseShape = {
  expectedContentHash: memoryChangeHashSchema,
  reason: z.string().trim().min(1).max(2000)
};
export const createMemoryNodeChangeSetInputSchema = z.discriminatedUnion("kind", [
  z.object({
    ...memoryNodeChangeSetBaseShape,
    kind: z.literal("EDIT"),
    body: z.string().min(1).max(100_000).refine((value) => !value.includes("\0"), "Memory body cannot contain null bytes.")
  }).strict(),
  z.object({
    ...memoryNodeChangeSetBaseShape,
    kind: z.literal("ARCHIVE")
  }).strict(),
  z.object({
    ...memoryNodeChangeSetBaseShape,
    kind: z.literal("MERGE"),
    targetRecordId: idSchema
  }).strict()
]);

const memoryChangeSetSummaryShape = {
  id: idSchema,
  kind: memoryChangeKindSchema,
  status: memoryChangeStatusSchema,
  sourcePath: z.string().min(1).max(1000),
  recordIds: z.array(idSchema).max(500),
  resolvesIssueIds: z.array(idSchema).max(500),
  expectedSourceHash: memoryChangeHashSchema,
  resultingSourceHash: memoryChangeHashSchema.nullable(),
  beforeContentHash: memoryChangeHashSchema,
  afterContentHash: memoryChangeHashSchema,
  reason: z.string().min(1).max(2000),
  statusReason: z.string().max(2000).nullable(),
  actorUserId: idSchema,
  traceId: idSchema,
  rollbackOfChangeSetId: idSchema.nullable(),
  rolledBackByChangeSetId: idSchema.nullable(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  appliedAt: isoDateTimeSchema.nullable(),
  failedAt: isoDateTimeSchema.nullable(),
  rolledBackAt: isoDateTimeSchema.nullable()
};

function validateMemoryChangeSetState(
  changeSet: z.infer<z.ZodObject<typeof memoryChangeSetSummaryShape>>,
  ctx: z.RefinementCtx
): void {
  fieldOnlyWhen(ctx, {
    when: changeSet.kind === "ROLLBACK", present: Boolean(changeSet.rollbackOfChangeSetId), path: "rollbackOfChangeSetId",
    required: "Rollback change sets require a target.", forbidden: "Only rollback change sets can target another change set."
  });
  if (["APPLIED", "ROLLED_BACK"].includes(changeSet.status) && (!changeSet.resultingSourceHash || !changeSet.appliedAt)) {
    ctx.addIssue({ code: "custom", path: ["status"], message: "Applied change sets require their resulting source hash and applied timestamp." });
  }
  if (changeSet.status === "FAILED" && (!changeSet.statusReason || !changeSet.failedAt)) {
    ctx.addIssue({ code: "custom", path: ["status"], message: "Failed change sets require a reason and failed timestamp." });
  }
  if (changeSet.status === "ROLLED_BACK" && (!changeSet.rolledBackByChangeSetId || !changeSet.rolledBackAt)) {
    ctx.addIssue({ code: "custom", path: ["status"], message: "Rolled-back change sets require rollback linkage and timestamp." });
  }
}

export const memoryChangeSetSummarySchema = z.object(memoryChangeSetSummaryShape).superRefine(validateMemoryChangeSetState);

export const memoryChangeSetSchema = z
  .object({
    ...memoryChangeSetSummaryShape,
    beforeSnapshot: memoryChangeSnapshotSchema,
    afterSnapshot: memoryChangeSnapshotSchema
  })
  .superRefine(validateMemoryChangeSetState);

export const createMemoryChangeSetInputSchema = z
  .object({
    kind: memoryChangeKindSchema,
    sourcePath: z.string().trim().min(1).max(1000),
    recordIds: z.array(idSchema).min(1).max(500),
    resolvesIssueIds: z.array(idSchema).max(500).default([]),
    expectedSourceHash: memoryChangeHashSchema,
    beforeContentHash: memoryChangeHashSchema,
    afterContentHash: memoryChangeHashSchema,
    beforeSnapshot: memoryChangeSnapshotSchema,
    afterSnapshot: memoryChangeSnapshotSchema,
    reason: z.string().trim().min(1).max(2000),
    actorUserId: idSchema,
    rollbackOfChangeSetId: idSchema.nullable().optional()
  })
  .strict()
  .superRefine((input, ctx) => {
    fieldOnlyWhen(ctx, {
      when: input.kind === "ROLLBACK", present: Boolean(input.rollbackOfChangeSetId), path: "rollbackOfChangeSetId",
      required: "Rollback change sets require a target.", forbidden: "Only rollback change sets can target another change set."
    });
  });

export const createMemoryRollbackInputSchema = z
  .object({
    reason: z.string().trim().min(1).max(2000)
  })
  .strict();

export const memoryChangeSetCommandInputSchema = z.object({}).strict();

export const updateMemoryChangeSetInputSchema = z
  .object({
    status: memoryChangeStatusSchema,
    resultingSourceHash: memoryChangeHashSchema.optional(),
    statusReason: z.string().trim().min(1).max(2000).optional()
  })
  .strict()
  .superRefine((input, ctx) => {
    fieldOnlyWhen(ctx, {
      when: input.status === "APPLIED", present: Boolean(input.resultingSourceHash), path: "resultingSourceHash",
      required: "Applied change sets require the resulting source hash.", forbidden: "Only applied change sets can record a resulting source hash."
    });
    if (["FAILED", "REJECTED"].includes(input.status) && !input.statusReason) {
      ctx.addIssue({ code: "custom", path: ["statusReason"], message: `${input.status} change sets require a reason.` });
    }
  });

export const listMemoryChangeSetsQuerySchema = paginationRequestSchema.extend({
  kind: memoryChangeKindSchema.optional(),
  status: memoryChangeStatusSchema.optional(),
  sourcePath: z.string().trim().min(1).max(1000).optional(),
  recordId: idSchema.optional(),
  issueId: idSchema.optional(),
  rollbackOfChangeSetId: idSchema.optional()
});

export const memoryMaintenanceInputSchema = z.object({
  scheduledAt: isoDateTimeSchema,
  traceId: idSchema
});

export const memoryMaintenanceResultSchema = z.object({
  status: z.enum(["REFRESHED", "UNCHANGED"]),
  generatedAt: isoDateTimeSchema,
  sourceHash: memoryChangeHashSchema,
  previousSourceHash: memoryChangeHashSchema.nullable(),
  summary: memoryGraphSummarySchema,
  durationMs: z.number().int().min(0).max(3_600_000)
});

export const memoryMutationJournalPhaseSchema = z.enum(["PREPARED", "WRITTEN"]);

export const memoryMutationJournalSchema = z
  .object({
    version: z.literal(1),
    phase: memoryMutationJournalPhaseSchema,
    changeSetId: idSchema,
    sourcePath: z.string().min(1).max(1000),
    expectedSourceHash: memoryChangeHashSchema,
    beforeContentHash: memoryChangeHashSchema,
    afterContentHash: memoryChangeHashSchema,
    resultingSourceHash: memoryChangeHashSchema.nullable(),
    preparedAt: isoDateTimeSchema,
    updatedAt: isoDateTimeSchema
  })
  .strict()
  .superRefine((journal, ctx) => {
    if (journal.phase === "PREPARED" && journal.resultingSourceHash !== null) {
      ctx.addIssue({ code: "custom", path: ["resultingSourceHash"], message: "Prepared journals cannot record a result hash." });
    }
    if (journal.phase === "WRITTEN" && journal.resultingSourceHash === null) {
      ctx.addIssue({ code: "custom", path: ["resultingSourceHash"], message: "Written journals require a result hash." });
    }
  });

export const memoryMutationExecutionResultSchema = z
  .object({
    status: z.literal("APPLIED"),
    changeSetId: idSchema,
    sourcePath: z.string().min(1).max(1000),
    resultingSourceHash: memoryChangeHashSchema,
    journalPath: z.string().min(1).max(2000),
    durationMs: z.number().int().min(0).max(3_600_000)
  })
  .strict();

export const memoryMutationRecoveryResultSchema = z
  .object({
    status: z.enum(["COMPLETE_APPLIED", "COMPLETE_FAILED", "OPERATOR_REQUIRED"]),
    changeSetId: idSchema,
    sourcePath: z.string().min(1).max(1000),
    resultingSourceHash: memoryChangeHashSchema.nullable(),
    reason: z.string().min(1).max(2000).nullable()
  })
  .strict()
  .superRefine((result, ctx) => {
    fieldOnlyWhen(ctx, {
      when: result.status === "COMPLETE_APPLIED", present: result.resultingSourceHash !== null, path: "resultingSourceHash",
      required: "Applied recovery requires a result hash.", forbidden: "Only applied recovery records a result hash."
    });
    if (result.status === "OPERATOR_REQUIRED" && result.reason === null) {
      ctx.addIssue({ code: "custom", path: ["reason"], message: "Operator-required recovery needs a reason." });
    }
  });

export const memoryMutationWorkflowInputSchema = z
  .object({
    changeSetId: idSchema,
    traceId: idSchema
  })
  .strict();

export const memoryMutationWorkflowResultSchema = z
  .object({
    status: z.enum(["DISABLED", "APPLIED", "FAILED", "OPERATOR_REQUIRED"]),
    changeSetId: idSchema,
    resultingSourceHash: memoryChangeHashSchema.nullable(),
    reason: z.string().min(1).max(2000).nullable()
  })
  .strict()
  .superRefine((result, ctx) => {
    fieldOnlyWhen(ctx, {
      when: result.status === "APPLIED", present: result.resultingSourceHash !== null, path: "resultingSourceHash",
      required: "Applied mutations require a result hash.", forbidden: "Only applied mutations record a result hash."
    });
    if (["FAILED", "OPERATOR_REQUIRED"].includes(result.status) && result.reason === null) {
      ctx.addIssue({ code: "custom", path: ["reason"], message: `${result.status} mutations require a reason.` });
    }
  });

export const createMemoryEntryInputSchema = z
  .object({
    scope: memoryScopeSchema.default("ROOM"),
    roomId: idSchema.nullable().optional(),
    title: z.string().trim().min(1).max(160),
    body: z.string().trim().min(1),
    provenance: z.string().trim().min(1).max(500),
    tags: memoryTagsSchema.optional()
  })
  .superRefine((input, ctx) => {
    fieldOnlyWhen(ctx, {
      when: input.scope === "ROOM", present: Boolean(input.roomId), path: "roomId",
      required: "ROOM memory requires roomId.", forbidden: "Only ROOM memory can include roomId."
    });
  });

export const listMemoryQuerySchema = paginationRequestSchema
  .extend({
    scope: memoryScopeSchema.optional(),
    roomId: idSchema.optional(),
    q: z.string().trim().min(1).max(200).optional(),
    searchMode: memorySearchModeSchema.default("keyword")
  })
  .superRefine((input, ctx) => {
    if (input.searchMode === "semantic" && !input.q) {
      ctx.addIssue({ code: "custom", path: ["q"], message: "Semantic memory search requires q." });
    }
  });

export const clipboardSourceSchema = z.enum(["COPY", "PASTE", "MANUAL_NOTE", "AGENT_NOTE", "PLAN"]);
export const clipboardOperatorSourceSchema = z.enum(["COPY", "PASTE", "MANUAL_NOTE", "PLAN"]);
export const clipboardTextMaxCharacters = 100_000;
export const agentClipboardNoteMaxCharacters = 10_000;
export const clipboardPlanTitleMaxCharacters = 160;
export const clipboardPlanMinimumModelMaxCharacters = 160;

export function resolveClipboardSource(
  existingSource: z.infer<typeof clipboardSourceSchema> | undefined,
  incomingSource: z.infer<typeof clipboardSourceSchema>
): z.infer<typeof clipboardSourceSchema> {
  if (!existingSource) return incomingSource;
  if (existingSource === "PLAN" || incomingSource === "PLAN") return "PLAN";
  if (existingSource === "MANUAL_NOTE" && (incomingSource === "COPY" || incomingSource === "PASTE" || incomingSource === "AGENT_NOTE")) return "MANUAL_NOTE";
  if (existingSource === "AGENT_NOTE" && (incomingSource === "COPY" || incomingSource === "PASTE")) return "AGENT_NOTE";
  return incomingSource;
}

const nonBlankExactText = (maxCharacters: number) => nonBlankText("Clipboard text", maxCharacters);

export const spaceClipboardToolIdSchema = z.enum(["clipboard:list", "clipboard:get", "clipboard:save", "clipboard:save-plan"]);

export const spaceAgentClipboardListActionSchema = z.object({
  type: z.literal("list"),
  q: z.string().trim().min(1).max(500).optional(),
  source: clipboardSourceSchema.optional(),
  // A page (the store's 100 at most) and which one: every item is reachable (until 31/10 the first 10, no page).
  pageSize: z.number().int().min(1).max(100).default(10),
  page: z.number().int().min(1).default(1)
});

export const spaceAgentClipboardGetActionSchema = z.object({
  type: z.literal("get"),
  clipboardItemId: idSchema
});

export const spaceAgentClipboardSaveActionSchema = z.object({
  type: z.literal("save"),
  text: nonBlankExactText(agentClipboardNoteMaxCharacters)
});

export const clipboardPlanReasoningSchema = z.enum(["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"]);

export const spaceAgentClipboardSavePlanActionSchema = z.object({
  type: z.literal("save-plan"),
  text: nonBlankExactText(clipboardTextMaxCharacters),
  title: z.string().trim().min(1).max(clipboardPlanTitleMaxCharacters).optional(),
  minimumModel: z.string().trim().min(1).max(clipboardPlanMinimumModelMaxCharacters),
  minimumReasoning: clipboardPlanReasoningSchema.optional(),
  steps: z.lazy(() => planStepsInputSchema).optional()
});

export const spaceAgentClipboardActionInputSchema = z.discriminatedUnion("type", [
  spaceAgentClipboardListActionSchema,
  spaceAgentClipboardGetActionSchema,
  spaceAgentClipboardSaveActionSchema,
  spaceAgentClipboardSavePlanActionSchema
]);

function expectedClipboardToolIdForAction(
  type: z.infer<typeof spaceAgentClipboardActionInputSchema>["type"]
): z.infer<typeof spaceClipboardToolIdSchema> {
  switch (type) {
    case "list":
      return "clipboard:list";
    case "get":
      return "clipboard:get";
    case "save":
      return "clipboard:save";
    case "save-plan":
      return "clipboard:save-plan";
  }
}

export const spaceAgentClipboardActionRequestSchema = z
  .object({
    toolId: spaceClipboardToolIdSchema,
    action: spaceAgentClipboardActionInputSchema
  })
  .superRefine(toolIdMatchesAction("clipboard", expectedClipboardToolIdForAction));

export const spaceAgentClipboardActionEnvelopeSchema = z.object({
  version: z.literal(1),
  actions: z.array(spaceAgentClipboardActionRequestSchema).min(1).max(3)
});

export const taskStatusSchema = z.enum(["OPEN", "RUNNING", "DONE", "ARCHIVED"]);
export const taskSourceSchema = z.enum(["MANUAL", "AGENT"]);
export const taskTitleMaxCharacters = 160;
export const taskObjectiveMaxCharacters = 10_000;

export const spaceTaskToolIdSchema = z.enum(["tasks:list", "tasks:get", "tasks:save", "tasks:update"]);

export const spaceAgentTaskListActionSchema = z.object({
  type: z.literal("list"),
  q: z.string().trim().min(1).max(500).optional(),
  status: taskStatusSchema.optional(),
  pageSize: z.number().int().min(1).max(100).default(10),
  page: z.number().int().min(1).default(1)
});

export const spaceAgentTaskGetActionSchema = z.object({
  type: z.literal("get"),
  taskItemId: idSchema
});

export const spaceAgentTaskSaveActionSchema = z.object({
  type: z.literal("save"),
  title: z.string().trim().min(1).max(taskTitleMaxCharacters),
  objective: nonBlankExactText(taskObjectiveMaxCharacters)
});

export const spaceAgentTaskUpdateActionSchema = z
  .object({
    type: z.literal("update"),
    taskItemId: idSchema,
    status: taskStatusSchema.optional(),
    objective: nonBlankExactText(taskObjectiveMaxCharacters).optional()
  })
  .refine(...atLeastOneOf(["status", "objective"], "Task update must include status or objective."));

export const spaceAgentTaskActionInputSchema = z.discriminatedUnion("type", [
  spaceAgentTaskListActionSchema,
  spaceAgentTaskGetActionSchema,
  spaceAgentTaskSaveActionSchema,
  spaceAgentTaskUpdateActionSchema
]);

function expectedTaskToolIdForAction(
  type: z.infer<typeof spaceAgentTaskActionInputSchema>["type"]
): z.infer<typeof spaceTaskToolIdSchema> {
  switch (type) {
    case "list":
      return "tasks:list";
    case "get":
      return "tasks:get";
    case "save":
      return "tasks:save";
    case "update":
      return "tasks:update";
  }
}

export const spaceAgentTaskActionRequestSchema = z
  .object({
    toolId: spaceTaskToolIdSchema,
    action: spaceAgentTaskActionInputSchema
  })
  .superRefine(toolIdMatchesAction("task", expectedTaskToolIdForAction));

export const spaceAgentTaskActionEnvelopeSchema = z.object({
  version: z.literal(1),
  actions: z.array(spaceAgentTaskActionRequestSchema).min(1).max(3)
});

export const spaceMemoryToolIdSchema = z.enum(["memory:search", "memory:save"]);

export const spaceAgentMemorySearchActionSchema = z.object({
  type: z.literal("search"),
  q: z.string().trim().min(1).max(200),
  scope: memoryScopeSchema.default("ROOM"),
  pageSize: z.number().int().min(1).max(100).default(5),
  page: z.number().int().min(1).default(1)
});

export const spaceAgentMemorySaveActionSchema = z.object({
  type: z.literal("save"),
  scope: memoryScopeSchema.default("ROOM"),
  title: z.string().trim().min(1).max(160),
  body: z.string().trim().min(1),
  provenance: z.string().trim().min(1).max(500).default("space-agent-memory-action"),
  tags: memoryTagsSchema.optional()
});

export const spaceAgentMemoryActionInputSchema = z.discriminatedUnion("type", [
  spaceAgentMemorySearchActionSchema,
  spaceAgentMemorySaveActionSchema
]);

function expectedMemoryToolIdForAction(type: z.infer<typeof spaceAgentMemoryActionInputSchema>["type"]): z.infer<typeof spaceMemoryToolIdSchema> {
  switch (type) {
    case "search":
      return "memory:search";
    case "save":
      return "memory:save";
  }
}

export const spaceAgentMemoryActionRequestSchema = z
  .object({
    toolId: spaceMemoryToolIdSchema,
    action: spaceAgentMemoryActionInputSchema
  })
  .superRefine(toolIdMatchesAction("memory", expectedMemoryToolIdForAction));

export const spaceAgentMemoryActionEnvelopeSchema = z.object({
  version: z.literal(1),
  actions: z.array(spaceAgentMemoryActionRequestSchema).min(1).max(3)
});

export const skillSchema = z.object({
  id: z.string().min(1).max(160),
  displayName: z.string().min(1).max(160),
  version: z.string().min(1).max(80),
  status: integrationStatusSchema,
  statusReason: z.string().max(500).nullable(),
  triggerDescription: z.string().max(500),
  body: z.string().max(20000),
  allowedTools: z.array(z.string().min(1).max(160)),
  contentHash: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  source: z.enum(["STATIC", "CODEX_SKILL", "OPERATOR_PROPOSAL"]),
  createdAt: isoDateTimeSchema.nullable(),
  updatedAt: isoDateTimeSchema.nullable()
});

export const spaceSkillToolIdSchema = z.enum(["skills:list", "skills:read"]);

export const spaceAgentSkillListActionSchema = z.object({
  type: z.literal("list"),
  q: z.string().trim().min(1).max(120).optional(),
  status: integrationStatusSchema.optional(),
  includeDisabled: z.boolean().default(false),
  pageSize: z.number().int().min(1).max(100).default(10),
  page: z.number().int().min(1).default(1)
});

export const spaceAgentSkillReadActionSchema = z.object({
  type: z.literal("read"),
  skillId: z.string().trim().min(1).max(160)
});

export const spaceAgentSkillActionInputSchema = z.discriminatedUnion("type", [
  spaceAgentSkillListActionSchema,
  spaceAgentSkillReadActionSchema
]);

function expectedSkillToolIdForAction(type: z.infer<typeof spaceAgentSkillActionInputSchema>["type"]): z.infer<typeof spaceSkillToolIdSchema> {
  switch (type) {
    case "list":
      return "skills:list";
    case "read":
      return "skills:read";
  }
}

export const spaceAgentSkillActionRequestSchema = z
  .object({
    toolId: spaceSkillToolIdSchema,
    action: spaceAgentSkillActionInputSchema
  })
  .superRefine(toolIdMatchesAction("skill", expectedSkillToolIdForAction));

export const spaceAgentSkillActionEnvelopeSchema = z.object({
  version: z.literal(1),
  actions: z.array(spaceAgentSkillActionRequestSchema).min(1).max(3)
});

export const spaceAgentSkillActionBridgeRequestSchema = z.object({
  roomId: idSchema,
  agentPaneId: idSchema,
  agentSessionId: idSchema,
  selectedToolIds: z.array(spaceSkillToolIdSchema).max(50),
  actions: z.array(spaceAgentSkillActionRequestSchema).min(1).max(3)
});

export const spaceAgentSkillSummaryObservationSchema = z.object({
  skillId: z.string().min(1).max(160),
  displayName: z.string().min(1).max(160),
  version: z.string().min(1).max(80),
  status: integrationStatusSchema,
  statusReason: z.string().max(500).nullable(),
  triggerDescription: z.string().max(500),
  allowedTools: z.array(z.string().min(1).max(160)).max(50),
  contentHash: z.string().regex(/^sha256:[a-f0-9]{64}$/)
});

export const spaceAgentSkillActionObservationSchema = z.object({
  actionType: z.enum(["list", "read"]),
  skillId: z.string().min(1).max(160).nullable(),
  matchCount: z.number().int().min(0).max(100).nullable(),
  skills: z.array(spaceAgentSkillSummaryObservationSchema).max(20),
  body: z.string().max(8000).nullable()
});

export const spaceAgentSkillActionExecutionResultSchema = z.object({
  request: spaceAgentSkillActionRequestSchema,
  status: z.enum(["EXECUTED", "BLOCKED", "FAILED"]),
  statusReason: z.string().min(1).max(500),
  observation: spaceAgentSkillActionObservationSchema.nullable()
});

export const spaceAgentSkillActionBridgeResponseSchema = z.object({
  id: z.literal("space-agent-skill-action-bridge"),
  results: z.array(spaceAgentSkillActionExecutionResultSchema).max(3)
});

export const createSkillProposalInputSchema = z.object({
  displayName: z.string().trim().min(1).max(160),
  version: z.string().trim().min(1).max(80).default("0.1.0"),
  triggerDescription: z.string().trim().min(1).max(500),
  body: z.string().trim().min(1).max(20000),
  allowedTools: z.array(z.string().trim().min(1).max(160)).max(50).default([])
});

export const importSourceKindSchema = z.enum(["CODEX_MEMORY", "CODEX_SKILL", "OPERATOR_NOTE", "MARKDOWN"]);
export const importTargetKindSchema = z.enum(["MEMORY", "SKILL"]);
export const importCandidateStatusSchema = z.enum(["PENDING", "IMPORTED", "REJECTED"]);

export const importCandidateSchema = z.object({
  id: idSchema,
  sourceKind: importSourceKindSchema,
  targetKind: importTargetKindSchema,
  status: importCandidateStatusSchema,
  statusReason: z.string().max(1000).nullable(),
  sourceRef: z.string().min(1).max(500),
  roomId: idSchema.nullable(),
  memoryScope: memoryScopeSchema,
  title: z.string().min(1).max(160),
  body: z.string().min(1).max(20000),
  provenance: z.string().min(1).max(500),
  skillVersion: z.string().min(1).max(80).nullable(),
  skillTriggerDescription: z.string().min(1).max(500).nullable(),
  allowedTools: z.array(z.string().min(1).max(160)),
  importedMemoryId: idSchema.nullable(),
  importedSkillId: idSchema.nullable(),
  createdAt: isoDateTimeSchema,
  decidedAt: isoDateTimeSchema.nullable()
});

export const createImportCandidateInputSchema = z
  .object({
    sourceKind: importSourceKindSchema,
    targetKind: importTargetKindSchema,
    sourceRef: z.string().trim().min(1).max(500),
    roomId: idSchema.nullable().optional(),
    memoryScope: memoryScopeSchema.default("ROOM"),
    title: z.string().trim().min(1).max(160),
    body: z.string().trim().min(1).max(20000),
    provenance: z.string().trim().min(1).max(500).default("explicit-import-gate"),
    skillVersion: z.string().trim().min(1).max(80).default("0.1.0"),
    skillTriggerDescription: z.string().trim().min(1).max(500).optional(),
    allowedTools: z.array(z.string().trim().min(1).max(160)).max(50).default([])
  })
  .superRefine((input, ctx) => {
    if (input.targetKind === "MEMORY" && input.memoryScope === "ROOM" && !input.roomId) {
      ctx.addIssue({ code: "custom", path: ["roomId"], message: "ROOM memory imports require roomId." });
    }
    if (input.targetKind === "MEMORY" && input.memoryScope !== "ROOM" && input.roomId) {
      ctx.addIssue({ code: "custom", path: ["roomId"], message: "Only ROOM memory imports can include roomId." });
    }
    if (input.targetKind === "SKILL" && !input.skillTriggerDescription) {
      ctx.addIssue({ code: "custom", path: ["skillTriggerDescription"], message: "Skill imports require a trigger description." });
    }
  });

export const importCandidateDecisionInputSchema = z
  .object({
    decision: z.enum(["IMPORT", "REJECT"]),
    reason: z.string().trim().max(1000).default("")
  })
  .superRefine((input, ctx) => {
    if (input.decision === "REJECT" && !input.reason) {
      ctx.addIssue({ code: "custom", path: ["reason"], message: "Rejecting an import candidate requires a reason." });
    }
  });

export const listImportCandidatesQuerySchema = paginationRequestSchema.extend({
  status: importCandidateStatusSchema.optional(),
  targetKind: importTargetKindSchema.optional()
});

export const importCandidateDecisionResultSchema = z.object({
  candidate: importCandidateSchema,
  memoryEntry: memoryEntrySchema.nullable(),
  skill: skillSchema.nullable()
});

export const browserSessionSchema = paneBrowserSessionSchema;

export const browserEvidenceViewportSchema = z.enum(["mobile", "tablet", "desktop", "wide", "ultrawide"]);

export const createBrowserEvidenceInputSchema = z.object({
  roomId: idSchema,
  paneId: idSchema.nullable().optional(),
  viewport: browserEvidenceViewportSchema.default("desktop")
});

export const browserEvidenceCaptureSchema = z.object({
  captureId: idSchema,
  roomId: idSchema,
  paneId: idSchema.nullable(),
  viewport: browserEvidenceViewportSchema,
  targetUrl: z.string().url(),
  artifacts: z.array(artifactSchema),
  createdAt: isoDateTimeSchema
});

export const reviewDecisionSchema = z.object({
  id: idSchema,
  roomId: idSchema,
  workflowId: idSchema.nullable(),
  decision: z.enum(["SHIP", "BLOCK", "NEEDS_HUMAN"]),
  summary: z.string().min(1).max(2000),
  evidenceArtifactIds: z.array(idSchema),
  rollbackNote: z.string().max(2000),
  createdAt: isoDateTimeSchema
});

export const createReviewDecisionInputSchema = z.object({
  roomId: idSchema,
  workflowId: idSchema.nullable().optional(),
  decision: z.enum(["SHIP", "BLOCK", "NEEDS_HUMAN"]),
  summary: z.string().trim().min(1).max(2000),
  evidenceArtifactIds: z.array(idSchema).max(50).default([]),
  rollbackNote: z.string().trim().max(2000).default("")
});

export const listReviewDecisionsQuerySchema = paginationRequestSchema.extend({
  roomId: idSchema.optional()
});

export const reviewCheckStatusSchema = z.enum(["PASS", "WARN", "FAIL", "SKIPPED", "RUNNING"]);
export const reviewDiffStatusSchema = z.enum(["ADDED", "MODIFIED", "DELETED", "RENAMED"]);

const reviewMetadataInputSchema = z
  .record(z.string().min(1).max(120), z.unknown())
  .default({})
  .superRefine(boundedJsonRecord("Review metadata", "supports"));

export const reviewCheckSchema = z.object({
  id: idSchema,
  roomId: idSchema,
  reviewDecisionId: idSchema.nullable(),
  name: z.string().min(1).max(160),
  status: reviewCheckStatusSchema,
  command: z.string().max(500).nullable(),
  summary: z.string().min(1).max(2000),
  artifactIds: z.array(idSchema),
  metadata: z.record(z.string(), z.unknown()).default({}),
  createdAt: isoDateTimeSchema
});

export const createReviewCheckInputSchema = z.object({
  roomId: idSchema,
  reviewDecisionId: idSchema.nullable().optional(),
  name: z.string().trim().min(1).max(160),
  status: reviewCheckStatusSchema,
  command: z.string().trim().max(500).nullable().optional(),
  summary: z.string().trim().min(1).max(2000),
  artifactIds: z.array(idSchema).max(50).default([]),
  metadata: reviewMetadataInputSchema
});

export const listReviewChecksQuerySchema = paginationRequestSchema.extend({
  roomId: idSchema.optional(),
  reviewDecisionId: idSchema.optional(),
  status: reviewCheckStatusSchema.optional()
});

export const reviewDiffSummarySchema = z.object({
  id: idSchema,
  roomId: idSchema,
  reviewDecisionId: idSchema.nullable(),
  title: z.string().min(1).max(160),
  filePath: z.string().min(1).max(1000),
  status: reviewDiffStatusSchema,
  additions: z.number().int().min(0),
  deletions: z.number().int().min(0),
  patchArtifactId: idSchema.nullable(),
  summary: z.string().max(2000),
  createdAt: isoDateTimeSchema
});

export const createReviewDiffSummaryInputSchema = z.object({
  roomId: idSchema,
  reviewDecisionId: idSchema.nullable().optional(),
  title: z.string().trim().min(1).max(160),
  filePath: z.string().trim().min(1).max(1000),
  status: reviewDiffStatusSchema,
  additions: z.coerce.number().int().min(0).max(1_000_000).default(0),
  deletions: z.coerce.number().int().min(0).max(1_000_000).default(0),
  patchArtifactId: idSchema.nullable().optional(),
  summary: z.string().trim().max(2000).default("")
});

export const listReviewDiffSummariesQuerySchema = paginationRequestSchema.extend({
  roomId: idSchema.optional(),
  reviewDecisionId: idSchema.optional(),
  status: reviewDiffStatusSchema.optional()
});

export const reviewRoomStateSchema = z.object({
  decisions: z.array(reviewDecisionSchema),
  checks: z.array(reviewCheckSchema),
  diffs: z.array(reviewDiffSummarySchema),
  artifacts: z.array(artifactSchema),
  gateStatus: z.enum(["EMPTY", "PASS", "WARN", "FAIL"]),
  statusReason: z.string().min(1).max(500)
});

export const launchReadinessRequirementStatusSchema = z.enum(["PASS", "WARN", "FAIL", "MISSING"]);
export const launchReadinessBlockerSeveritySchema = z.enum(["none", "gate", "hard"]);

export const launchReadinessEvidenceSchema = z.object({
  label: z.string().min(1).max(120),
  ref: z.string().min(1).max(500).nullable().default(null)
});

export const launchReadinessRequirementSchema = z.object({
  id: z.string().min(1).max(80),
  label: z.string().min(1).max(160),
  status: launchReadinessRequirementStatusSchema,
  severity: launchReadinessBlockerSeveritySchema,
  message: z.string().min(1).max(1000),
  evidence: z.array(launchReadinessEvidenceSchema).max(10).default([])
});

export const launchReadinessSchema = z.object({
  id: z.literal("launch-readiness"),
  status: z.enum(["READY", "GATED", "BLOCKED"]),
  generatedAt: isoDateTimeSchema,
  completionPct: z.number().int().min(0).max(100),
  passedCount: z.number().int().min(0),
  totalCount: z.number().int().min(1),
  hardBlockerCount: z.number().int().min(0),
  gateCount: z.number().int().min(0),
  summary: z.string().min(1).max(1000),
  requirements: z.array(launchReadinessRequirementSchema).min(1)
});

export const swarmTaskRoleSchema = z.enum(["PLANNER", "WORKER", "REVIEWER"]);
export const swarmTaskStatusSchema = z.enum(["PLANNED", "READY", "RUNNING", "BLOCKED", "DONE", "CANCELLED"]);
export const swarmLockStatusSchema = z.enum(["ACTIVE", "RELEASED"]);
export const swarmReconcileDecisionSchema = z.enum(["MERGED", "BLOCKED", "NEEDS_HUMAN"]);
export const swarmExecutionStatusSchema = z.enum(["DISABLED", "READY"]);

export const swarmTaskSchema = z.object({
  id: idSchema,
  roomId: idSchema,
  parentTaskId: idSchema.nullable(),
  role: swarmTaskRoleSchema,
  title: z.string().min(1).max(160),
  goal: z.string().min(1).max(4000),
  status: swarmTaskStatusSchema,
  assignee: z.string().min(1).max(160).nullable(),
  dependsOnTaskIds: z.array(idSchema),
  lockIds: z.array(idSchema),
  resultSummary: z.string().max(4000).nullable(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  completedAt: isoDateTimeSchema.nullable()
});

export const createSwarmTaskInputSchema = z.object({
  roomId: idSchema,
  parentTaskId: idSchema.nullable().optional(),
  role: swarmTaskRoleSchema.default("WORKER"),
  title: z.string().trim().min(1).max(160),
  goal: z.string().trim().min(1).max(4000),
  assignee: z.string().trim().min(1).max(160).nullable().optional(),
  dependsOnTaskIds: z.array(idSchema).max(50).default([])
});

export const updateSwarmTaskInputSchema = z.object({
  status: swarmTaskStatusSchema.optional(),
  assignee: z.string().trim().min(1).max(160).nullable().optional(),
  dependsOnTaskIds: z.array(idSchema).max(50).optional(),
  lockIds: z.array(idSchema).max(50).optional(),
  resultSummary: z.string().trim().max(4000).nullable().optional()
});

export const runSwarmTaskInputSchema = z.object({
  paneId: idSchema.optional(),
  prompt: z.string().trim().min(1).max(4000).optional()
});

export const listSwarmTasksQuerySchema = paginationRequestSchema.extend({
  roomId: idSchema.optional(),
  status: swarmTaskStatusSchema.optional(),
  role: swarmTaskRoleSchema.optional()
});

export const swarmLockSchema = z.object({
  id: idSchema,
  roomId: idSchema,
  taskId: idSchema.nullable(),
  resource: z.string().min(1).max(500),
  status: swarmLockStatusSchema,
  holder: z.string().min(1).max(160),
  reason: z.string().min(1).max(500),
  createdAt: isoDateTimeSchema,
  releasedAt: isoDateTimeSchema.nullable()
});

export const claimSwarmLockInputSchema = z.object({
  roomId: idSchema,
  taskId: idSchema.nullable().optional(),
  resource: z.string().trim().min(1).max(500),
  holder: z.string().trim().min(1).max(160),
  reason: z.string().trim().min(1).max(500)
});

export const releaseSwarmLockInputSchema = z.object({
  reason: z.string().trim().min(1).max(500).default("Released by operator.")
});

export const swarmMessageSchema = z.object({
  id: idSchema,
  roomId: idSchema,
  taskId: idSchema.nullable(),
  fromRole: swarmTaskRoleSchema,
  toRole: swarmTaskRoleSchema.nullable(),
  body: z.string().min(1).max(4000),
  createdAt: isoDateTimeSchema
});

export const postSwarmMessageInputSchema = z.object({
  roomId: idSchema,
  taskId: idSchema.nullable().optional(),
  fromRole: swarmTaskRoleSchema,
  toRole: swarmTaskRoleSchema.nullable().optional(),
  body: z.string().trim().min(1).max(4000)
});

export const swarmReconcileSchema = z.object({
  id: idSchema,
  roomId: idSchema,
  taskIds: z.array(idSchema).min(1).max(50),
  decision: swarmReconcileDecisionSchema,
  summary: z.string().min(1).max(2000),
  nextSteps: z.string().max(2000),
  createdAt: isoDateTimeSchema
});

export const createSwarmReconcileInputSchema = z.object({
  roomId: idSchema,
  taskIds: z.array(idSchema).min(1).max(50),
  decision: swarmReconcileDecisionSchema,
  summary: z.string().trim().min(1).max(2000),
  nextSteps: z.string().trim().max(2000).default("")
});

export const swarmStateSchema = z.object({
  tasks: z.array(swarmTaskSchema),
  locks: z.array(swarmLockSchema),
  messages: z.array(swarmMessageSchema),
  reconciles: z.array(swarmReconcileSchema),
  executionStatus: swarmExecutionStatusSchema,
  statusReason: z.string().min(1).max(500)
});

export const runSwarmTaskResponseSchema = z.object({
  task: swarmTaskSchema,
  agentSession: agentPaneSessionSchema,
  message: swarmMessageSchema
});

export const sharedTaskSourceSchema = z.enum(["all", "space_swarm", "codex_goal"]);
export const codexGoalStatusSchema = agentPaneGoalStatusSchema;

export const spaceSwarmSharedTaskSchema = z.object({
  id: idSchema,
  source: z.literal("space_swarm"),
  title: z.string().min(1).max(160),
  status: swarmTaskStatusSchema,
  roomId: idSchema,
  role: swarmTaskRoleSchema,
  assignee: z.string().max(160).nullable(),
  resultSummary: z.string().max(4000).nullable(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema
});

export const codexGoalSharedTaskSchema = z.object({
  id: idSchema,
  source: z.literal("codex_goal"),
  threadId: z.string().min(1).max(128),
  goalId: z.string().min(1).max(128),
  title: z.string().min(1).max(4000),
  status: codexGoalStatusSchema,
  tokenBudget: z.number().int().nullable(),
  tokensUsed: z.number().int().min(0),
  timeUsedSeconds: z.number().int().min(0),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema
});

export const sharedTaskSchema = z.discriminatedUnion("source", [spaceSwarmSharedTaskSchema, codexGoalSharedTaskSchema]);

export const listSharedTasksQuerySchema = paginationRequestSchema.extend({
  source: sharedTaskSourceSchema.default("all")
});

export const updateCodexGoalTaskInputSchema = z
  .object({
    status: codexGoalStatusSchema.optional(),
    objective: z.string().trim().min(1).max(4000).optional()
  })
  .refine(...atLeastOneOf(["status", "objective"], "Codex goal update must include status or objective."));

export const authUserSchema = z.object({
  id: idSchema,
  email: z.string().email(),
  role: z.enum(["OPERATOR", "ADMIN", "USER"]),
  googleId: z.string().nullable().optional(),
  avatarUrl: z.string().nullable().optional(),
  proofScope: paneCliProofScopeSchema.optional(),
  automationScope: appDiagnosticsAutomationScopeSchema.optional(),
  /** Set only by the auth broker on an agent's operator session; the API limits that session to the scope's routes. */
  brokerScope: brokerScopeSchema.optional()
}).strict();

export const dateFormatSchema = z.enum([
  "DD/MM/YYYY",
  "DD/MM/YY",
  "MM/DD/YYYY",
  "YYYY-MM-DD"
]).default("DD/MM/YYYY");

export type DateFormat = z.infer<typeof dateFormatSchema>;

export const dateTimeSettingsSchema = z.object({
  timeZone: z.string().trim().min(1).max(100).default("UTC"),
  // Set once an update changes the zone: UTC is also the default, so only this tells a chosen UTC from none (mergeDateTimeSettings).
  timeZoneChosen: z.boolean().optional(),
  // ISO 3166 code where the phone is, by its public address on every Nous Cloud open (operator 29/11 18:36 BKK); Nous's clock line names it.
  country: z.string().trim().regex(/^[A-Z]{2}$/).optional(),
  timeFormat: z.enum(["24h", "12h"]).default("24h"),
  dateFormat: dateFormatSchema
});

export const voiceComposerSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  // "browser": the browser's own free speech recognition (operator 31/10); "relay": Space's paid voice providers, chosen explicitly.
  engine: z.enum(["browser", "relay"]).default("browser"),
  provider: liveAudioProviderIdSchema.optional().default("google"),
  model: z.string().default("gemini-4-live"),
  voice: z.string().default("Aoede"),
  language: voiceTranscriptionLanguageSchema.default("auto"),
  insertMode: z.enum(["append", "replace"]).default("append"),
  prewarm: z.boolean().default(true),
  opening: z.string().default(""),
  prompt: z.string().default(""),
  delegatedModel: z.string().default("gpt-6-astra"),
  delegatedType: z.enum(["responses", "client"]).default("responses"),
  delegatedReasoningEffort: z.enum(["minimal", "low", "medium", "high", "xhigh"]).default("xhigh"),
  delegatedWebSearch: z.boolean().default(true),
  delegatedPrompt: z.string().default(""),
  terminalVoiceButton: z.boolean().default(true),
  terminalModelPicker: z.boolean().default(true),
  terminalTurnControl: z.boolean().default(true),
  terminalShortcutsButton: z.boolean().default(true),
  terminalVariablesButton: z.boolean().default(true),
  terminalPlansButton: z.boolean().default(true),
  /** The right-click menu of CLI panes (Settings → CLI pane controls); the web sent it since 29/9 and the server dropped it until 1/11. */
  terminalContextMenu: z.boolean().default(true),
  terminalAccountPicker: z.boolean().default(true),
  terminalLocalDraftButton: z.boolean().default(true),
  terminalLocalDraft: z.boolean().default(false),
  // Ids of CLI shortcuts hidden from the shortcuts menu; empty shows them all.
  terminalHiddenShortcuts: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/)).max(64).default([])
});

export const keyboardAutocorrectSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  showSuggestionBar: z.boolean().default(true),
  showComposerIcon: z.boolean().default(true),
  soundEnabled: z.boolean().default(true),
  supportedLanguages: z.array(z.string()).default(["el", "en"])
});

export const livePaneSettingsSchema = z.object({
  streamingMode: z.boolean().default(false),
  // LiveKit Inference by default while its startup grant lasts (plan clipboard:mmmeF0-e3x4G step 4): Sonic 3's first voice; the Live pane falls
  // back to OpenAI's gpt-live-1 by itself when LiveKit cannot start (grant spent, key missing, call failed).
  provider: liveAudioProviderIdSchema.optional().default("livekit"),
  voiceModel: z.string().default("livekit/cartesia-sonic-3"),
  voice: z.string().default("9626c31c-bec5-4cca-baa8-f8ba9e84c8bc"),
  language: voiceTranscriptionLanguageSchema.default("auto"),
  timeZone: z.string().optional(),
  opening: z.string().default(""),
  voicePrompt: z.string().default(""),
  prompt: z.string().default(""),
  delegatedModel: z.string().default("gpt-5.6-terra"),
  delegatedType: z.enum(["responses", "client"]).default("responses"),
  reasoningEffort: z.enum(["minimal", "low", "medium", "high", "xhigh"]).default("minimal"),
  webSearch: z.boolean().default(true),
  delegatedPrompt: z.string().default(""),
  enableMcpTools: z.boolean().default(true),
  enableProfileMemory: z.boolean().default(true),
  voiceOnly: z.boolean().default(false),
  showToolCalls: z.boolean().default(false),
  selectedDeviceId: z.string().default("")
});

export const promptVariableSchema = z.object({
  id: z.string(),
  name: z.string().trim().min(1).regex(/^[a-zA-Z0-9_\-\u0370-\u03ff]+$/, "Valid variable name"),
  label: z.string().trim().optional(),
  value: z.string().min(1),
  description: z.string().trim().optional(),
  category: z.string().trim().optional(),
  createdAt: isoDateTimeSchema.optional(),
  updatedAt: isoDateTimeSchema.optional()
});

export const defaultDateTimeSettings = dateTimeSettingsSchema.parse({});
export const defaultVoiceComposerSettings = voiceComposerSettingsSchema.parse({});
export const defaultKeyboardAutocorrectSettings = keyboardAutocorrectSettingsSchema.parse({});
export const defaultLivePaneSettings = livePaneSettingsSchema.parse({});

/** The agent new Job Copilot panes open with, chosen once in the launch dialog; Settings → Copilots and Setup → Agent change it. */
export const jobCopilotLaunchSettingsSchema = copilotLaunchSettingsSchema;
export type JobCopilotLaunchSettings = z.infer<typeof jobCopilotLaunchSettingsSchema>;
/** The same for Mail Copilot panes (Settings → Copilots). */
export const mailCopilotLaunchSettingsSchema = copilotLaunchSettingsSchema;
export type MailCopilotLaunchSettings = z.infer<typeof mailCopilotLaunchSettingsSchema>;
/** The same for Marketing Copilot panes (Settings → Copilots). */
export const marketingCopilotLaunchSettingsSchema = copilotLaunchSettingsSchema;
export type MarketingCopilotLaunchSettings = z.infer<typeof marketingCopilotLaunchSettingsSchema>;
/** The same for Freelance Copilot panes (Settings → Copilots). */
export const freelanceCopilotLaunchSettingsSchema = copilotLaunchSettingsSchema;
export type FreelanceCopilotLaunchSettings = z.infer<typeof freelanceCopilotLaunchSettingsSchema>;
/** The same for Design panes (Settings → Copilots); the designer defaults to Claude Code. */
export const designLaunchSettingsSchema = copilotLaunchSettingsSchema;
export type DesignLaunchSettings = z.infer<typeof designLaunchSettingsSchema>;
/** The same for App Studio panes (Settings → Copilots); the agent defaults to Claude Code. */
export const appStudioLaunchSettingsSchema = copilotLaunchSettingsSchema;
export type AppStudioLaunchSettings = z.infer<typeof appStudioLaunchSettingsSchema>;
export const securityCopilotLaunchSettingsSchema = copilotLaunchSettingsSchema;
export const monitoringCopilotLaunchSettingsSchema = copilotLaunchSettingsSchema;
export const engineerCopilotLaunchSettingsSchema = copilotLaunchSettingsSchema;
/** The same for Video panes (Settings → Copilots); the agent defaults to Claude Code. */
export const videoLaunchSettingsSchema = copilotLaunchSettingsSchema;
export type VideoLaunchSettings = z.infer<typeof videoLaunchSettingsSchema>;

/**
 * Gemini models on Space Gateway's Antigravity accounts that summarize a YouTube video (YouTube pane); the first is the default. Code
 * Assist names, not Antigravity's menu names: each watched a YouTube video live on 2026-10-20 (`gemini-3.8-flash-medium`/`-high` and
 * every 3.1 Pro or 4 Argon name tried answered 404).
 */
export const YOUTUBE_SUMMARY_MODELS = [
  { id: "gemini-3.8-flash-tiered", label: "Gemini 3.8 Flash" },
  { id: "gemini-3-flash", label: "Gemini 3 Flash" },
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite, fastest" }
] as const;
/**
 * The longest prompt Space Gateway's `/gemini/v1/generate` takes (chars): a summary reads the video's captions as text when its prompt fits
 * (about four hours of speech), and longer videos are watched instead (plan clipboard:nsWKwUFhUFWA slice 7).
 */
export const YOUTUBE_SUMMARY_PROMPT_CHARS = 200_000;
const youtubeSummaryModelSchema = z.enum(YOUTUBE_SUMMARY_MODELS.map((model) => model.id) as [string, ...string[]]);
/** The YouTube pane's Download: the tallest video it saves (0: the best YouTube has, the full resolution). */
export const YOUTUBE_DOWNLOAD_RESOLUTIONS = [
  { maxHeight: 0, label: "Best available" }, { maxHeight: 2160, label: "4K (2160p)" }, { maxHeight: 1440, label: "1440p" },
  { maxHeight: 1080, label: "1080p" }, { maxHeight: 720, label: "720p" }, { maxHeight: 480, label: "480p" }
] as const;
/** An Agent Files folder path: segments joined by "/", no empty, "." or ".." segment. */
// eslint-disable-next-line no-control-regex -- rejects control characters on purpose
export const agentFilesFolderSchema = z.string().trim().min(1).max(200).regex(/^[^/\\\u0000-\u001f]+(\/[^/\\\u0000-\u001f]+)*$/)
  .refine((folder) => folder.split("/").every((segment) => segment.trim() && segment !== "." && segment !== ".."), "Invalid folder.");
/** "MEDIA/YouTube" as Agent Files names it: "Media / YouTube" (its built-in folders by name). */
export const agentFilesFolderLabel = (folder: string) => folder.split("/")
  .map((segment, index) => index === 0 && /^(GRAPHICS|DOCUMENTS|CODE|MEDIA|UPLOADS)$/.test(segment) ? segment[0] + segment.slice(1).toLowerCase() : segment).join(" / ");
export const youtubeDownloadSettingsSchema = z.object({
  /** The Agent Files folder downloads are saved in; the Video library lists them too. */
  folder: agentFilesFolderSchema.default("MEDIA/YouTube"),
  maxHeight: z.number().int().refine((value) => YOUTUBE_DOWNLOAD_RESOLUTIONS.some((option) => option.maxHeight === value), "Unknown resolution.").default(0)
}).strict();
export type YouTubeDownloadSettings = z.infer<typeof youtubeDownloadSettingsSchema>;

export const userSettingsSchema = z.object({
  uiTheme: z.enum(["modern", "classic", "codex", "motion", "aurora", "liquid-glass", "jarvis", "aira"]).default("modern"),
  modernAppearance: z.enum(["system", "light", "dark"]).default("system"),
  modernIconPack: z.enum(["lucide", "material-rounded", "motion", "aurora", "space"]).default("space"),
  uiBackground: z.enum(["spaceapp", "aurora", "liquid-glass", "jarvis", "aira", "none"]).default("spaceapp"),
  // Liquid Glass material, iOS 27 style: 0 is ultra clear, 100 fully tinted.
  liquidGlassTint: z.number().int().min(0).max(100).default(50),
  roomTheme: z.string().default("graphite"),
  dateTime: dateTimeSettingsSchema.default(defaultDateTimeSettings),
  voice: voiceComposerSettingsSchema.default(defaultVoiceComposerSettings),
  keyboardAutocorrect: keyboardAutocorrectSettingsSchema.default(defaultKeyboardAutocorrectSettings),
  livePane: livePaneSettingsSchema.default(defaultLivePaneSettings),
  promptVariables: z.array(promptVariableSchema).default([]),
  promptVariablesEnabled: z.boolean().default(true),
  promptVariablesAutoExpandOnSubmit: z.boolean().default(true),
  suppressNotifications: z.boolean().default(false),
  warmRoomEnabled: z.boolean().default(true),
  warmRoomConnectedPaneLimit: z.number().int().min(6).max(96).default(96),
  /** How many rooms of their own the user may open; test rooms never count (Settings → Workspace → Rooms). */
  roomLimit: z.number().int().min(1).max(MAX_ROOM_LIMIT).default(MAX_ROOMS),
  /** Open panes each of the user's rooms may hold (Settings → Workspace → Rooms); the store reads a room's paneCap through it. */
  panesPerRoom: z.number().int().min(1).max(MAX_PANES_PER_ROOM).default(MAX_PANES_PER_ROOM),
  /** Open Browser panes each of the user's rooms may hold; a second lets one agent browse while another holds the first. */
  browserPanesPerRoom: z.number().int().min(1).max(MAX_BROWSER_PANES_PER_ROOM).default(2),
  // SpaceApp Native Phase 6: the desktop's own module choice (ids from SPACE_OPTIONAL_MODULES); absent until it first chooses.
  optionalModules: z.array(z.string()).optional(),
  /** Open tabs each Browser pane may hold; a new tab from an agent or the operator waits for one to close. */
  tabsPerBrowser: z.number().int().min(1).max(MAX_TABS_PER_BROWSER).default(MAX_TABS_PER_BROWSER),
  /** CLI panes that may run together; a pane started past it waits for one to stop. 0 = No limit. */
  cliPanesAtOnce: z.number().int().min(0).default(0),
  cliImagePreviewLimit: z.number().int().min(1).max(24).default(12),
  terminalFontSize: z.number().int().min(8).max(48).default(13),
  showSessionDebugIds: z.boolean().default(false),
  cliDebugModeEnabled: z.boolean().default(false),
  cliFloatsHidden: z.boolean().default(false),
  sensitiveDataMasked: z.boolean().default(false),
  roomToolbarHidden: z.boolean().default(false),
  roomFocusMode: z.boolean().default(false),
  railOrder: z.array(z.string()).optional(),
  railVisibility: z.record(z.string(), z.boolean()).optional(),
  desktopWidgets: z.record(z.string(), z.unknown()).optional(),
  environmentPreset: z.enum(["custom", "max"]).default("custom"),
  customDocksHidden: z.array(z.string()).default([]),
  customPanesHidden: z.array(z.string()).default([]),
  customCliDisabled: z.array(z.string()).default([]),
  docksHidden: z.array(z.string()).default([]),
  docksOrder: z.array(z.string()).optional(),
  panesHidden: z.array(z.string()).default([]),
  upperRailOrder: z.array(z.string()).optional(),
  upperRailHidden: z.array(z.string()).optional(),
  lowerRailOrder: z.array(z.string()).optional(),
  lowerRailHidden: z.array(z.string()).optional(),
  createMenuOrder: z.array(z.string()).optional(),
  workspaceQuickActions: z.array(z.string()).max(8).optional(),
  roomExtraEmptySlots: z.record(z.string(), z.number()).optional(),
  roomsRailHidden: z.boolean().default(false),
  worktreeDefaultEnabled: z.boolean().default(true),
  roomWorktreeOverrides: z.record(z.string(), z.boolean()).optional(),
  projectPresets: z.array(z.object({ label: z.string(), path: z.string() })).optional(),
  stickyNotes: z.array(z.record(z.string(), z.unknown())).optional(),
  vibeMusicVolume: z.number().min(0).max(1).optional(),
  vibeMusicPlaylistLinkId: z.string().nullable().optional(),
  osk: z.record(z.string(), z.unknown()).optional(),
  accountFilters: z.record(z.string(), z.unknown()).optional(),
  uiZoom: z.number().int().min(50).max(200).default(100),
  jobCopilot: jobCopilotLaunchSettingsSchema.nullable().optional(),
  mailCopilot: mailCopilotLaunchSettingsSchema.nullable().optional(),
  marketingCopilot: marketingCopilotLaunchSettingsSchema.nullable().optional(),
  freelanceCopilot: freelanceCopilotLaunchSettingsSchema.nullable().optional(),
  design: designLaunchSettingsSchema.nullable().optional(),
  appStudio: appStudioLaunchSettingsSchema.nullable().optional(),
  securityCopilot: securityCopilotLaunchSettingsSchema.nullable().optional(),
  monitoringCopilot: monitoringCopilotLaunchSettingsSchema.nullable().optional(),
  engineerCopilot: engineerCopilotLaunchSettingsSchema.nullable().optional(),
  /** Unset reads as On (engineerCopilotOn). */
  engineerCopilotEnabled: z.boolean().optional().catch(undefined),
  video: videoLaunchSettingsSchema.nullable().optional(),
  /** The operator's own colour combinations in the Design Studio (the built-in ones are DESIGN_COLOR_PRESETS). */
  designColorPresets: z.array(designColorPresetSchema).optional(),
  /** The Design Studio's view: SIMPLE (brief, format, brand kit, the designer chooses) or ADVANCED (every option); unset reads as SIMPLE. */
  designStudioMode: z.enum(["SIMPLE", "ADVANCED"]).optional(),
  /** Notification channels (in-app, toast, sound, desktop, Telegram) and per-source overrides. */
  notifications: notificationSettingsSchema.nullable().optional(),
  /** Nous, the mind of SpaceApp: on or off and its hourly turn limit. */
  nous: nousSettingsSchema.nullable().optional(),
  /** A model dropped from YOUTUBE_SUMMARY_MODELS reads as the default instead of failing (and resetting) every setting. */
  youtubeSummaryModel: youtubeSummaryModelSchema.optional().catch(undefined),
  youtubeDownload: youtubeDownloadSettingsSchema.optional().catch(undefined),
  /** How far back every history reaches (history-period.ts, at most 90 days); unset reads as 90. */
  history: historySettingsSchema.optional().catch(undefined),
  /** When appointments may be (Settings → Notifications, operator 17/11): unset or invalid reads as 11:00-20:00 in the working zone. */
  appointmentHours: appointmentHoursSchema.optional().catch(undefined),
  /** Idle minutes before a CLI pane sleeps (pane-hibernate.ts); unset reads as 30, 0 = never. */
  paneHibernate: paneHibernateSettingsSchema.optional().catch(undefined),
  /** Idle minutes before an unused pane browser closes (browser-idle.ts); unset reads as 15. */
  browserIdle: browserIdleSettingsSchema.optional().catch(undefined),
  /** The interface language (ui-language.ts); unset follows Voice input's Greek, else English. */
  uiLanguage: uiLanguageSchema.optional().catch(undefined),
  /** The language Nous, agents and copilots write to the operator in (ui-language.ts); unset follows the interface language. */
  agentLanguage: agentLanguageSchema.optional().catch(undefined),
  updatedAt: isoDateTimeSchema.optional()
});

export const defaultUserSettings = userSettingsSchema.parse({});

export const updateUserSettingsInputSchema = z.object({
  uiTheme: z.enum(["modern", "classic", "codex", "motion", "aurora", "liquid-glass", "jarvis", "aira"]).optional(),
  modernAppearance: z.enum(["system", "light", "dark"]).optional(),
  modernIconPack: z.enum(["lucide", "material-rounded", "motion", "aurora", "space"]).optional(),
  uiBackground: z.enum(["spaceapp", "aurora", "liquid-glass", "jarvis", "aira", "none"]).optional(),
  liquidGlassTint: z.number().int().min(0).max(100).optional(),
  roomTheme: z.string().optional(),
  dateTime: patchSchema(dateTimeSettingsSchema).optional(),
  voice: patchSchema(voiceComposerSettingsSchema).optional(),
  keyboardAutocorrect: patchSchema(keyboardAutocorrectSettingsSchema).optional(),
  livePane: patchSchema(livePaneSettingsSchema).optional(),
  promptVariables: z.array(promptVariableSchema).optional(),
  promptVariablesEnabled: z.boolean().optional(),
  promptVariablesAutoExpandOnSubmit: z.boolean().optional(),
  suppressNotifications: z.boolean().optional(),
  warmRoomEnabled: z.boolean().optional(),
  warmRoomConnectedPaneLimit: z.number().int().min(6).max(96).optional(),
  roomLimit: z.number().int().min(1).max(MAX_ROOM_LIMIT).optional(),
  panesPerRoom: z.number().int().min(1).max(MAX_PANES_PER_ROOM).optional(),
  browserPanesPerRoom: z.number().int().min(1).max(MAX_BROWSER_PANES_PER_ROOM).optional(),
  optionalModules: z.array(z.string()).optional(),
  tabsPerBrowser: z.number().int().min(1).max(MAX_TABS_PER_BROWSER).optional(),
  cliPanesAtOnce: z.number().int().min(0).optional(),
  cliImagePreviewLimit: z.number().int().min(1).max(24).optional(),
  terminalFontSize: z.number().int().min(8).max(48).optional(),
  showSessionDebugIds: z.boolean().optional(),
  cliDebugModeEnabled: z.boolean().optional(),
  cliFloatsHidden: z.boolean().optional(),
  sensitiveDataMasked: z.boolean().optional(),
  roomToolbarHidden: z.boolean().optional(),
  roomFocusMode: z.boolean().optional(),
  railOrder: z.array(z.string()).optional(),
  railVisibility: z.record(z.string(), z.boolean()).optional(),
  desktopWidgets: z.record(z.string(), z.unknown()).optional(),
  environmentPreset: z.enum(["custom", "max"]).optional(),
  customDocksHidden: z.array(z.string()).optional(),
  customPanesHidden: z.array(z.string()).optional(),
  customCliDisabled: z.array(z.string()).optional(),
  docksHidden: z.array(z.string()).optional(),
  docksOrder: z.array(z.string()).optional(),
  panesHidden: z.array(z.string()).optional(),
  upperRailOrder: z.array(z.string()).optional(),
  upperRailHidden: z.array(z.string()).optional(),
  lowerRailOrder: z.array(z.string()).optional(),
  lowerRailHidden: z.array(z.string()).optional(),
  createMenuOrder: z.array(z.string()).optional(),
  workspaceQuickActions: z.array(z.string()).max(8).optional(),
  roomExtraEmptySlots: z.record(z.string(), z.number()).optional(),
  roomsRailHidden: z.boolean().optional(),
  worktreeDefaultEnabled: z.boolean().optional(),
  roomWorktreeOverrides: z.record(z.string(), z.boolean()).optional(),
  projectPresets: z.array(z.object({ label: z.string(), path: z.string() })).optional(),
  stickyNotes: z.array(z.record(z.string(), z.unknown())).optional(),
  vibeMusicVolume: z.number().min(0).max(1).optional(),
  vibeMusicPlaylistLinkId: z.string().nullable().optional(),
  osk: z.record(z.string(), z.unknown()).optional(),
  accountFilters: z.record(z.string(), z.unknown()).optional(),
  uiZoom: z.number().int().min(50).max(200).optional(),
  /** null forgets the default: the next Job Copilot pane asks again. */
  jobCopilot: jobCopilotLaunchSettingsSchema.nullable().optional(),
  /** null forgets the default: the next Mail Copilot pane asks again. */
  mailCopilot: mailCopilotLaunchSettingsSchema.nullable().optional(),
  /** null forgets the default: the next Marketing Copilot pane asks again. */
  marketingCopilot: marketingCopilotLaunchSettingsSchema.nullable().optional(),
  /** null forgets the default: the next Freelance Copilot pane asks again. */
  freelanceCopilot: freelanceCopilotLaunchSettingsSchema.nullable().optional(),
  /** null forgets the default: the next Design pane asks again. */
  design: designLaunchSettingsSchema.nullable().optional(),
  /** null forgets the default: the next App Studio pane asks again. */
  appStudio: appStudioLaunchSettingsSchema.nullable().optional(),
  securityCopilot: securityCopilotLaunchSettingsSchema.nullable().optional(),
  monitoringCopilot: monitoringCopilotLaunchSettingsSchema.nullable().optional(),
  engineerCopilot: engineerCopilotLaunchSettingsSchema.nullable().optional(),
  engineerCopilotEnabled: z.boolean().optional(),
  video: videoLaunchSettingsSchema.nullable().optional(),
  designColorPresets: z.array(designColorPresetSchema).optional(),
  designStudioMode: z.enum(["SIMPLE", "ADVANCED"]).optional(),
  notifications: notificationSettingsSchema.nullable().optional(),
  nous: nousSettingsSchema.nullable().optional(),
  youtubeSummaryModel: youtubeSummaryModelSchema.optional(),
  youtubeDownload: youtubeDownloadSettingsSchema.optional(),
  /** A period over 90 days, or not one of HISTORY_PERIOD_DAYS, is refused. */
  history: historySettingsSchema.optional(),
  appointmentHours: appointmentHoursSchema.optional(),
  paneHibernate: paneHibernateSettingsSchema.optional(),
  browserIdle: browserIdleSettingsSchema.optional(),
  uiLanguage: uiLanguageSchema.optional(),
  agentLanguage: agentLanguageSchema.optional()
}).strict();

export const authMeSchema = z.object({
  user: authUserSchema.nullable(),
  isAuthenticated: z.boolean(),
  isSetupRequired: z.boolean(),
  googleAuthEnabled: z.boolean().optional(),
  /** Optional modules the server has on (SPACE_OPTIONAL_MODULES); absent from older servers. */
  optionalModules: z.array(z.string()).optional(),
  /** The public SpaceApp install, not Space's own server; absent from older servers. */
  publicInstall: z.boolean().optional(),
  settings: userSettingsSchema.nullable().optional()
});

export const adminUserItemSchema = z.object({
  id: idSchema,
  email: z.string().email(),
  role: z.enum(["OPERATOR", "ADMIN", "USER"]),
  googleId: z.string().nullable().optional(),
  avatarUrl: z.string().nullable().optional(),
  roomCount: z.number().int().min(0),
  disabled: z.boolean().optional(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema
}).strict();

export const adminUserListResponseSchema = z.object({
  users: z.array(adminUserItemSchema)
}).strict();

// Multi-user accounts (plan clipboard:VrMJ14wJPmVs step 2), only with SPACE_MULTI_USER_ENABLED=true: an ADMIN invites an
// email with a one-time link; the token is shown once and stored as a SHA-256 only.
export const userInviteRoleSchema = z.enum(["USER", "OPERATOR"]);
export const userInviteSchema = z.object({
  id: idSchema,
  email: z.string().email(),
  role: userInviteRoleSchema,
  createdBy: idSchema,
  createdAt: isoDateTimeSchema,
  expiresAt: isoDateTimeSchema,
  acceptedAt: isoDateTimeSchema.nullable(),
  acceptedUserId: idSchema.nullable(),
  revokedAt: isoDateTimeSchema.nullable()
}).strict();
export const createUserInviteInputSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(320),
  role: userInviteRoleSchema.default("USER")
}).strict();
export const createUserInviteResponseSchema = z.object({
  invite: userInviteSchema,
  token: z.string().min(32).max(200)
}).strict();
export const userInviteListResponseSchema = z.object({
  invites: z.array(userInviteSchema)
}).strict();
export const acceptUserInviteInputSchema = z.object({
  token: z.string().min(32).max(200),
  password: z.string().min(12).max(500)
}).strict();
export const setUserDisabledInputSchema = z.object({
  disabled: z.boolean()
}).strict();
// Room sharing (multi-user step 3, plan clipboard:evAaFYqrgDfd), only with SPACE_MULTI_USER_ENABLED=true: a room's
// owner shares it with VIEW (read only) or COLLABORATE (own panes in the room); only a pane's owner types into it.
export const roomShareSchema = z.object({
  roomId: idSchema,
  userId: idSchema,
  permission: roomSharePermissionSchema,
  createdBy: idSchema,
  createdAt: isoDateTimeSchema
}).strict();
export const setRoomShareInputSchema = z.object({
  permission: roomSharePermissionSchema
}).strict();
export const addRoomShareInputSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(320),
  permission: roomSharePermissionSchema
}).strict();
export const roomShareListResponseSchema = z.object({
  shares: z.array(roomShareSchema.extend({ email: z.string().email() }))
}).strict();

export const updateUserRoleInputSchema = z.object({
  role: z.enum(["ADMIN", "USER"])
}).strict();

export const loginInputSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1).max(500)
});

export const setupStatusSchema = z.object({
  setupRequired: z.boolean(),
  expiresAt: isoDateTimeSchema.nullable()
});

export const setupClaimInputSchema = z.object({
  token: z.string().min(32).max(500),
  email: z.string().trim().email().max(320),
  password: z.string().min(12).max(500)
}).strict();

export const setupClaimResponseSchema = z.object({
  user: authUserSchema,
  isAuthenticated: z.literal(true),
  isSetupRequired: z.literal(false),
  onboardingVersion: z.number().int().positive(),
  isOnboardingComplete: z.boolean(),
  starterRoomId: idSchema,
  optionalModules: z.array(z.string()).optional(),
  publicInstall: z.boolean().optional()
});

export const setupConnectionStateSchema = z.enum(["CONNECTED", "NEEDS_SETUP", "UNAVAILABLE", "CHECKING"]);
export const setupConnectionFunctionalStateSchema = z.enum(["FUNCTIONAL", "NEEDS_SETUP", "UNAVAILABLE"]);
export const setupConnectionLiveVerificationStateSchema = z.enum([
  "VERIFIED",
  "QUOTA_LIMITED",
  "NOT_CHECKED",
  "PROVIDER_FAILED",
  "TIMED_OUT",
  "CREDENTIAL_CHANGED"
]);
export const setupConnectionReasonCodeSchema = z.string().regex(/^[A-Z0-9_]{1,80}$/);
export const setupConnectionActionSchema = z.enum([
  "OPEN_LOGIN_PANE",
  "ENTER_SECRET",
  "SELECT_REPOSITORY",
  "RUN_HOST_LAUNCHER",
  "VERIFY"
]);
export const setupConnectionSchema = z.object({
  id: z.string().trim().min(1).max(160),
  label: z.string().trim().min(1).max(160),
  providerName: z.string().trim().min(1).max(160),
  category: z.string().trim().min(1).max(80),
  state: setupConnectionStateSchema,
  functionalState: setupConnectionFunctionalStateSchema,
  liveVerificationState: setupConnectionLiveVerificationStateSchema,
  reasonCode: setupConnectionReasonCodeSchema.nullable(),
  verifiedAt: isoDateTimeSchema.nullable(),
  staleAt: isoDateTimeSchema.nullable(),
  actions: z.array(setupConnectionActionSchema).max(8)
});
export const setupOnboardingSchema = z.object({
  onboardingVersion: z.number().int().positive(),
  isComplete: z.boolean(),
  completedAt: isoDateTimeSchema.nullable(),
  starterRoomId: idSchema.nullable()
});
export const setupOverviewSummarySchema = z.object({
  total: z.number().int().min(0).max(100),
  functional: z.number().int().min(0).max(100),
  liveVerified: z.number().int().min(0).max(100),
  needsSetup: z.number().int().min(0).max(100)
}).strict();
export const setupOverviewSchema = setupOnboardingSchema.extend({
  summary: setupOverviewSummarySchema,
  connections: z.array(setupConnectionSchema).max(100)
});
export const setupConnectionCheckStageSchema = z.enum([
  "Detecting CLI",
  "Checking saved credential",
  "Sending live provider challenge",
  "Confirming credential identity",
  "Saving result",
  "Verified",
  "Ready",
  "Quota limited",
  "Timed out",
  "Needs setup",
  "Provider failed",
  "Credential changed",
  "CLI unavailable"
]);
export const setupConnectionCheckRunStatusSchema = z.enum(["RUNNING", "COMPLETED"]);
export const setupConnectionCheckRunScopeSchema = z.enum(["ALL", "SINGLE"]);
export const setupConnectionCheckRunSchema = z.object({
  id: idSchema,
  scope: setupConnectionCheckRunScopeSchema,
  connectionIds: z.array(z.string().trim().min(1).max(160)).min(1).max(cliToggleRuntimeIds.length),
  status: setupConnectionCheckRunStatusSchema,
  totalCount: z.number().int().min(1).max(cliToggleRuntimeIds.length),
  completedCount: z.number().int().min(0).max(cliToggleRuntimeIds.length),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  finishedAt: isoDateTimeSchema.nullable()
}).strict();
export const setupConnectionCheckEventSchema = z.object({
  id: idSchema,
  runId: idSchema,
  sequence: z.number().int().positive(),
  connectionId: z.string().trim().min(1).max(160),
  stage: setupConnectionCheckStageSchema,
  state: z.enum(["RUNNING", "COMPLETED"]),
  functionalState: setupConnectionFunctionalStateSchema.nullable(),
  liveVerificationState: setupConnectionLiveVerificationStateSchema.nullable(),
  reasonCode: setupConnectionReasonCodeSchema.nullable(),
  createdAt: isoDateTimeSchema
}).strict();
export const setupConnectionCheckReplaySchema = z.object({
  run: setupConnectionCheckRunSchema,
  events: z.array(setupConnectionCheckEventSchema).max(1_000),
  overview: setupOverviewSchema
}).strict();
export const setupStarterRoomResponseSchema = z.object({
  room: roomSchema,
  onboarding: setupOnboardingSchema
});

export function canonicalizeUserLinkUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new Error("Link URL must be an absolute HTTP or HTTPS URL.");
  }
  if (!webUrlWithoutCredentials(parsed, true)) {
    throw new Error("Link URL must use HTTP or HTTPS and must not contain credentials.");
  }
  parsed.hash = "";
  return parsed.toString();
}

const userLinkUrlSchema = z.string().trim().min(1).max(2048).transform((value, context) => {
  try {
    return canonicalizeUserLinkUrl(value);
  } catch (error) {
    context.addIssue({ code: "custom", message: error instanceof Error ? error.message : "Invalid link URL." });
    return z.NEVER;
  }
});

export const userLinkOpenModeSchema = z.enum(["EMBEDDED", "NEW_TAB"]);
export const userLinkCategorySchema = z.enum(["GENERAL", "MUSIC_LIBRARY"]);
export const userLinkSchema = z.object({
  id: idSchema,
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(1000),
  url: userLinkUrlSchema,
  openMode: userLinkOpenModeSchema,
  category: userLinkCategorySchema,
  isQuick: z.boolean(),
  sortOrder: z.number().int().min(0),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema
}).strict().superRefine(httpLinksOpenInNewTab);

export const createUserLinkRequestSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().max(1000).default(""),
  url: userLinkUrlSchema,
  openMode: userLinkOpenModeSchema.default("EMBEDDED"),
  category: userLinkCategorySchema.default("GENERAL"),
  isQuick: z.boolean().default(false)
}).strict().transform((data) => {
  let title = data.title;
  if (!title) {
    try {
      title = new URL(data.url).hostname || "Link";
    } catch {
      title = "Link";
    }
  }
  return { ...data, title };
}).superRefine(httpLinksOpenInNewTab);

export const updateUserLinkRequestSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().max(1000).optional(),
  url: userLinkUrlSchema.optional(),
  openMode: userLinkOpenModeSchema.optional(),
  category: userLinkCategorySchema.optional(),
  isQuick: z.boolean().optional()
}).strict().refine(...atLeastOneField("Link update must include at least one field."));

export const listUserLinksQuerySchema = z.object({
  q: z.string().trim().min(1).max(500).optional(),
  category: userLinkCategorySchema.optional(),
  isQuick: z.union([z.boolean(), z.enum(["true", "false"])]).optional().transform((value) =>
    value === undefined ? undefined : value === true || value === "true"
  ),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25)
}).strict();

export const inspectUserLinkResponseSchema = z.object({
  url: z.string().min(1),
  title: z.string().min(1),
  openMode: userLinkOpenModeSchema,
  canEmbed: z.boolean()
}).strict();

export const userLinkListResponseSchema = paginated(userLinkSchema);

export const planStepStatusSchema = z.preprocess((val) => {
  if (typeof val === "string" && val.toUpperCase() === "PLANNED") return "PENDING";
  return val;
}, z.enum([
  "PENDING",
  "IN_PROGRESS",
  "COMPLETED",
  "BLOCKED",
  "FAILED"
]));
export type PlanStepStatus = z.infer<typeof planStepStatusSchema>;

export const planExecutionStatusSchema = z.enum([
  "PLANNED",
  "IN_PROGRESS",
  "PAUSED",
  "BLOCKED",
  "COMPLETED",
  "FAILED"
]);
export type PlanExecutionStatus = z.infer<typeof planExecutionStatusSchema>;

export const planStepSchema = z.preprocess(
  (val) => {
    if (val && typeof val === "object") {
      const raw = { ...(val as Record<string, unknown>) };
      const rawOrder =
        typeof raw.order === "number" && Number.isInteger(raw.order) && raw.order >= 1
          ? raw.order
          : typeof raw.order === "string" && /^\d+$/.test(raw.order)
            ? Number.parseInt(raw.order, 10)
            : 1;
      if (!raw.id || typeof raw.id !== "string" || !raw.id.trim()) {
        raw.id = `step-${rawOrder}`;
      }
      if (raw.order === undefined || raw.order === null) {
        raw.order = rawOrder;
      }
      if (typeof raw.status === "string" && raw.status.toUpperCase() === "PLANNED") {
        raw.status = "PENDING";
      }
      return raw;
    }
    return val;
  },
  z
    .object({
      id: z.string(),
      order: z.number().int().min(1),
      title: z.string().trim().min(1).max(200),
      status: planStepStatusSchema.default("PENDING"),
      progress: z.number().int().min(0).max(100).default(0),
      agent: z.string().trim().nullable().default(null),
      // A step's notes, proof and instructions are whole (notes/proof since 31/10, were 1,000; instructions since 12/11, were 16,000): the steps are JSON, with no column bound.
      notes: z.string().nullable().default(null),
      proof: z.string().nullable().default(null),
      modelId: z.string().trim().min(1).max(160).optional(),
      reasoningEffort: z.string().trim().min(1).max(80).optional(),
      instructions: z.string().trim().min(1).optional(),
      completionCriteria: z.array(z.string().trim().min(1).max(2000)).max(30).optional(),
      startedAt: isoDateTimeSchema.nullable().default(null),
      completedAt: isoDateTimeSchema.nullable().default(null)
    })
    .strip()
);
export type PlanStep = z.infer<typeof planStepSchema>;

/**
 * Steps given without an order all arrive as order 1 (the preprocess default; 2026-10-24: a six-step plan showed six "Stage 1"s and no
 * step update ever matched). A list whose orders repeat is numbered by position, and an id the preprocess derived from the old order
 * follows it; an explicit id stays.
 */
export function renumberPlanSteps<T extends { id: string; order: number }>(steps: T[]): T[] {
  if (new Set(steps.map((step) => step.order)).size === steps.length) return steps;
  return steps.map((step, index) => ({ ...step, id: step.id === `step-${step.order}` ? `step-${index + 1}` : step.id, order: index + 1 }));
}
const planStepsInputSchema = z.array(planStepSchema).max(100).transform(renumberPlanSteps);

// Plan map (operator request 2026-10-25): the wait and dependency schemas live in plan-map.ts, a leaf module nous.ts can import too.
// Any number of dependencies (until 31/10 at most 30); planDependencyProblem refuses self and loops.
const planDependsOnSchema = z.array(idSchema);


export const clipboardItemSchema = z
  .object({
    id: idSchema,
    text: nonBlankExactText(clipboardTextMaxCharacters),
    source: clipboardSourceSchema,
    title: z.string().trim().min(1).max(clipboardPlanTitleMaxCharacters).nullable().default(null),
    minimumModel: z.string().trim().min(1).max(clipboardPlanMinimumModelMaxCharacters).nullable().default(null),
    minimumReasoning: clipboardPlanReasoningSchema.nullable().optional(),
    isCompleted: z.boolean().default(false),
    executionStatus: planExecutionStatusSchema.default("PLANNED"),
    progressPercentage: z.number().int().min(0).max(100).default(0),
    activeAgent: z.string().trim().nullable().default(null),
    steps: z.array(planStepSchema).default([]),
    lastProgressAt: isoDateTimeSchema.nullable().default(null),
    roomId: idSchema.nullable().default(null),
    paneId: idSchema.nullable().default(null),
    paneTitle: z.string().min(1).max(160).nullable().default(null),
    dependsOn: planDependsOnSchema.default([]),
    dueAt: isoDateTimeSchema.nullable().default(null),
    waitsOn: planWaitsOnSchema.nullable().default(null),
    parked: planParkedSchema.nullable().default(null),
    occurrenceCount: z.number().int().min(1),
    characterCount: z.number().int().min(1).max(clipboardTextMaxCharacters),
    createdAt: isoDateTimeSchema,
    lastUsedAt: isoDateTimeSchema
  })
  .strict();

export const createClipboardItemRequestSchema = z
  .object({
    text: nonBlankExactText(clipboardTextMaxCharacters),
    source: clipboardOperatorSourceSchema,
    title: z.string().trim().min(1).max(clipboardPlanTitleMaxCharacters).optional(),
    minimumModel: z.string().trim().min(1).max(clipboardPlanMinimumModelMaxCharacters).optional(),
    minimumReasoning: clipboardPlanReasoningSchema.optional(),
    steps: planStepsInputSchema.optional(),
    roomId: idSchema.nullable().optional(),
    paneId: idSchema.nullable().optional(),
    paneTitle: z.string().min(1).max(160).nullable().optional(),
    dependsOn: planDependsOnSchema.optional(),
    dueAt: isoDateTimeSchema.nullable().optional()
  })
  .strict()
  .superRefine((input, context) => {
    planOnlyFields(input, context, { dependsOnAndDueAt: true });
  });

export const saveAgentClipboardItemInputSchema = z
  .object({
    text: nonBlankExactText(agentClipboardNoteMaxCharacters),
    roomId: idSchema.nullable().optional(),
    paneId: idSchema.nullable().optional(),
    paneTitle: z.string().min(1).max(160).nullable().optional()
  })
  .strict();

export const saveAgentClipboardPlanInputSchema = z
  .object({
    text: nonBlankExactText(clipboardTextMaxCharacters),
    title: z.string().trim().min(1).max(clipboardPlanTitleMaxCharacters).optional(),
    minimumModel: z.string().trim().min(1).max(clipboardPlanMinimumModelMaxCharacters),
    minimumReasoning: clipboardPlanReasoningSchema.optional(),
    steps: planStepsInputSchema.optional(),
    roomId: idSchema.nullable().optional(),
    paneId: idSchema.nullable().optional(),
    paneTitle: z.string().min(1).max(160).nullable().optional(),
    dependsOn: planDependsOnSchema.optional(),
    dueAt: isoDateTimeSchema.nullable().optional()
  })
  .strict();

export const upsertClipboardItemInputSchema = z
  .object({
    ownerUserId: idSchema,
    text: nonBlankExactText(clipboardTextMaxCharacters),
    source: clipboardSourceSchema,
    title: z.string().trim().min(1).max(clipboardPlanTitleMaxCharacters).nullable().optional(),
    minimumModel: z.string().trim().min(1).max(clipboardPlanMinimumModelMaxCharacters).nullable().optional(),
    minimumReasoning: clipboardPlanReasoningSchema.nullable().optional(),
    steps: planStepsInputSchema.optional(),
    roomId: idSchema.nullable().optional(),
    paneId: idSchema.nullable().optional(),
    paneTitle: z.string().min(1).max(160).nullable().optional(),
    dependsOn: planDependsOnSchema.optional(),
    dueAt: isoDateTimeSchema.nullable().optional()
  })
  .strict()
  .superRefine((input, context) => {
    if (input.source === "AGENT_NOTE" && Array.from(input.text).length > agentClipboardNoteMaxCharacters) {
      context.addIssue({
        code: "too_big",
        maximum: agentClipboardNoteMaxCharacters,
        origin: "string",
        inclusive: true,
        path: ["text"],
        message: `Agent notes may contain at most ${agentClipboardNoteMaxCharacters} characters.`
      });
    }
    planOnlyFields(input, context, { dependsOnAndDueAt: false });
  });

export const listClipboardItemsQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(500).optional(),
    source: clipboardSourceSchema.optional(),
    includeCompleted: z.union([z.boolean(), z.enum(["true", "false"])]).optional().transform((value) =>
      value === undefined ? undefined : value === true || value === "true"
    ).optional(),
    paneId: idSchema.optional(),
    /** Only plans parked now (a park not yet resumed), open or closed. */
    parked: z.union([z.boolean(), z.enum(["true", "false"])]).optional().transform((value) =>
      value === undefined ? undefined : value === true || value === "true"
    ).optional(),
    /** Open items, and closed ones with work left: under 100% or parked now (nous_msg:8076f33e). */
    unfinished: z.union([z.boolean(), z.enum(["true", "false"])]).optional().transform((value) =>
      value === undefined ? undefined : value === true || value === "true"
    ).optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25)
  })
  .strict();

export const setClipboardItemCompletedRequestSchema = z
  .object({
    completed: z.boolean()
  })
  .strict();

/** A note's new text, edited in place: the note keeps its id, source, room, pane and created time. */
export const updateClipboardNoteTextRequestSchema = z.object({ text: nonBlankExactText(clipboardTextMaxCharacters) }).strict();

export const updatePlanProgressRequestSchema = z
  .object({
    executionStatus: planExecutionStatusSchema.optional(),
    progressPercentage: z.number().int().min(0).max(100).optional(),
    activeAgent: z.string().trim().nullable().optional(),
    stepUpdate: z
      .object({
        stepIdOrOrder: z.union([z.string(), z.number().int()]),
        status: planStepStatusSchema.optional(),
        progress: z.number().int().min(0).max(100).optional(),
        agent: z.string().trim().optional(),
        notes: z.string().optional(),
        proof: z.string().optional()
      })
      .optional(),
    steps: z.array(planStepSchema).transform(renumberPlanSteps).optional(),
    paneId: z.string().trim().nullable().optional(),
    roomId: z.string().trim().nullable().optional(),
    paneTitle: z.string().trim().nullable().optional(),
    /** The plan map: `dependsOn` replaces the list ([] clears), `dueAt` and `waitsOn` null clear. */
    dependsOn: planDependsOnSchema.optional(),
    dueAt: isoDateTimeSchema.nullable().optional(),
    waitsOn: planWaitsOnSchema.nullable().optional(),
    /** Why the plan is parked and what resumes it (plan-map.ts); null unparks. */
    parked: planParkedSchema.nullable().optional(),
    /** The plan's own title and text, edited in place (Nous daily upgrade 2026-10-27): the record keeps its id. */
    title: z.string().trim().min(1).max(clipboardPlanTitleMaxCharacters).optional(),
    text: nonBlankExactText(clipboardTextMaxCharacters).optional(),
    /** The weakest model and effort that may run the plan, re-set when its work turns out lighter or heavier (20/11, plan clipboard:VypZ4sl7NR04). */
    minimumModel: z.string().trim().min(1).max(clipboardPlanMinimumModelMaxCharacters).optional(),
    minimumReasoning: clipboardPlanReasoningSchema.optional()
  })
  .strict();

export const clipboardItemListResponseSchema = paginated(clipboardItemSchema);

export type ClipboardSource = z.infer<typeof clipboardSourceSchema>;
export type ClipboardOperatorSource = z.infer<typeof clipboardOperatorSourceSchema>;
export type ClipboardItem = z.infer<typeof clipboardItemSchema>;
export type CreateClipboardItemRequest = z.infer<typeof createClipboardItemRequestSchema>;
export type SaveAgentClipboardItemInput = z.infer<typeof saveAgentClipboardItemInputSchema>;
export type SaveAgentClipboardPlanInput = z.infer<typeof saveAgentClipboardPlanInputSchema>;
export type UpsertClipboardItemInput = z.infer<typeof upsertClipboardItemInputSchema>;
export type ListClipboardItemsQuery = z.infer<typeof listClipboardItemsQuerySchema>;
export type SetClipboardItemCompletedRequest = z.infer<typeof setClipboardItemCompletedRequestSchema>;
export type UpdateClipboardNoteTextRequest = z.infer<typeof updateClipboardNoteTextRequestSchema>;
export type UpdatePlanProgressRequest = z.infer<typeof updatePlanProgressRequestSchema>;
export type ClipboardItemListResponse = z.infer<typeof clipboardItemListResponseSchema>;

const taskTimeZoneSchema = z.string().trim().min(1).max(80).refine(isValidTimeZone, "Use an IANA time zone such as Asia/Bangkok.");
/** When a task runs: Space types its objective into its CLI pane at each occurrence (a task without a pane is a reminder). */
export const storedTaskScheduleSchema = z.object({ recurrence: dotScheduleRecurrenceSchema, timeZone: taskTimeZoneSchema }).strict();
/** A schedule as given: without timeZone it runs in its owner's working time zone (resolved by the store). */
export const taskScheduleInputSchema = storedTaskScheduleSchema.extend({ timeZone: taskTimeZoneSchema.optional() }).strict();
/**
 * The owner's working time zone: Settings → Date & time (operator request 2026-10-17, plan clipboard:ubQLgcTtQWA_).
 * "system" means the browser's own clock, which the server cannot know, so it falls back to UTC like an invalid zone.
 */
export function ownerWorkingTimeZone(settings: { dateTime?: { timeZone?: string } } | null | undefined): string {
  const zone = settings?.dateTime?.timeZone;
  return zone && zone !== "system" && isValidTimeZone(zone) ? zone : "UTC";
}
/** The owner's zone when they chose one, else null: the default UTC is no choice (callers pick their own fallback). */
export function ownerChosenTimeZone(settings: { dateTime?: { timeZone?: string; timeZoneChosen?: boolean } } | null | undefined): string | null {
  const zone = ownerWorkingTimeZone(settings);
  return zone !== "UTC" || settings?.dateTime?.timeZoneChosen ? zone : null;
}
/** The dateTime group after an update; an update that changes the zone marks it chosen. */
export function mergeDateTimeSettings<T extends { timeZone?: string; timeZoneChosen?: boolean }>(current: T, input: Partial<T> | undefined): T {
  const next = { ...current, ...(input ?? {}) };
  return next.timeZone !== current.timeZone ? { ...next, timeZoneChosen: true } : next;
}
/** The owner's appointment hours with their zone resolved (the working zone when the setting names none). */
export const ownerAppointmentHours = (settings: { dateTime?: { timeZone?: string }; appointmentHours?: unknown } | null | undefined): AppointmentHours =>
  appointmentHoursOf(settings?.appointmentHours, ownerWorkingTimeZone(settings));
/** The schedule with its zone: a schedule given without one takes the owner's working time zone; null and undefined pass. */
export function resolveTaskScheduleZone(schedule: TaskScheduleInput | null | undefined, ownerZone: string): StoredTaskSchedule | null | undefined {
  return schedule ? { recurrence: schedule.recurrence, timeZone: schedule.timeZone ?? ownerZone } : schedule;
}
export const taskScheduleSchema = storedTaskScheduleSchema
  .extend({
    nextRunAt: isoDateTimeSchema.nullable(),
    lastRunAt: isoDateTimeSchema.nullable(),
    lastOutcome: z.string().max(500).nullable(),
    /** When the schedule last began to apply (next run from none to some); absent: since the task was made. */
    scheduledSince: isoDateTimeSchema.optional()
  })
  .strict();

/** Plan clipboard:ProxdWUf5jYV step 3: what starts a task's run (its schedule, or a POST to its webhook), and whether the operator approves the action first. */
export const taskTriggerSchema = z.enum(["SCHEDULE", "WEBHOOK"]);
export const taskApprovalSchema = z.enum(["NONE", "BEFORE_ACTION"]);
/** Technical: a webhook body larger than this is refused (413); it is kept on the task and goes into the prompt as quoted data. */
export const TASK_WEBHOOK_MAX_BYTES = 16 * 1024;
/** Plan clipboard:coWUp-NOwDb6 step 1: how a webhook call proves itself (a Bearer token, or an HMAC signature with the task's sealed secret). */
export const taskWebhookSigningSchema = z.enum(["BEARER", "STANDARD", "GITHUB", "STRIPE"]);
/** A CLI runtime id as panes carry it (terminalRuntimeId). */
export const taskRuntimeIdSchema = z.string().trim().regex(/^cli:[a-z0-9][a-z0-9._-]{0,60}$/);
export const taskItemSchema = z
  .object({
    id: idSchema,
    title: z.string().trim().min(1).max(taskTitleMaxCharacters),
    objective: nonBlankExactText(taskObjectiveMaxCharacters),
    status: taskStatusSchema,
    source: taskSourceSchema,
    roomId: idSchema.nullable().default(null),
    paneId: idSchema.nullable().default(null),
    paneTitle: z.string().min(1).max(160).nullable().default(null),
    occurrenceCount: z.number().int().min(1),
    characterCount: z.number().int().min(1).max(taskObjectiveMaxCharacters),
    createdAt: isoDateTimeSchema,
    lastUsedAt: isoDateTimeSchema,
    schedule: taskScheduleSchema.nullable().default(null),
    trigger: taskTriggerSchema.default("SCHEDULE"),
    approval: taskApprovalSchema.default("NONE"),
    webhookSigning: taskWebhookSigningSchema.default("BEARER"),
    /** The last webhook call's body (data, never instructions). */
    triggerPayload: z.string().max(TASK_WEBHOOK_MAX_BYTES).nullable().default(null),
    /** Plan clipboard:coWUp-NOwDb6 step 6: null is a one-step task (its objective typed into its pane). */
    workflow: taskWorkflowSchema.nullable().default(null),
    /** Operator 18/12: the only CLI the task may run on (cli:codex); null: its pane's, or any a handover picks. */
    runtimeId: taskRuntimeIdSchema.nullish(),
    /** Operator 20/12: the clipboard PLAN the task opens when due, in a new CLI pane when it has none. */
    planId: idSchema.nullish()
  })
  .strict();

export const createTaskItemRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(taskTitleMaxCharacters),
    objective: nonBlankExactText(taskObjectiveMaxCharacters),
    status: taskStatusSchema.optional(),
    roomId: idSchema.nullable().optional(),
    paneId: idSchema.nullable().optional(),
    paneTitle: z.string().min(1).max(160).nullable().optional(),
    schedule: taskScheduleInputSchema.nullable().optional(),
    trigger: taskTriggerSchema.optional(),
    approval: taskApprovalSchema.optional(),
    planId: idSchema.nullable().optional()
  })
  .strict();

export const saveAgentTaskItemInputSchema = z
  .object({
    title: z.string().trim().min(1).max(taskTitleMaxCharacters),
    objective: nonBlankExactText(taskObjectiveMaxCharacters),
    roomId: idSchema.nullable().optional(),
    paneId: idSchema.nullable().optional(),
    paneTitle: z.string().min(1).max(160).nullable().optional()
  })
  .strict();

export const upsertTaskItemInputSchema = z
  .object({
    ownerUserId: idSchema,
    title: z.string().trim().min(1).max(taskTitleMaxCharacters),
    objective: nonBlankExactText(taskObjectiveMaxCharacters),
    status: taskStatusSchema,
    source: taskSourceSchema,
    roomId: idSchema.nullable().optional(),
    paneId: idSchema.nullable().optional(),
    paneTitle: z.string().min(1).max(160).nullable().optional(),
    /** Omitted keeps the stored schedule; null removes it. */
    schedule: taskScheduleInputSchema.nullable().optional(),
    /** Omitted keeps the stored trigger, approval and runtime. */
    trigger: taskTriggerSchema.optional(),
    approval: taskApprovalSchema.optional(),
    runtimeId: taskRuntimeIdSchema.optional(),
    /** Omitted keeps the stored plan. */
    planId: idSchema.nullable().optional()
  })
  .strict();

export const updateTaskItemInputSchema = z
  .object({
    title: z.string().trim().min(1).max(taskTitleMaxCharacters).optional(),
    objective: nonBlankExactText(taskObjectiveMaxCharacters).optional(),
    status: taskStatusSchema.optional(),
    schedule: taskScheduleInputSchema.nullable().optional(),
    trigger: taskTriggerSchema.optional(),
    approval: taskApprovalSchema.optional(),
    /** null: any CLI again. */
    runtimeId: taskRuntimeIdSchema.nullable().optional(),
    /** null: no plan. */
    planId: idSchema.nullable().optional()
  })
  .strict()
  .refine(...atLeastOneOf(["title", "objective", "status", "schedule", "trigger", "approval", "runtimeId", "planId"], "Task update must include title, objective, status, schedule, trigger, approval, runtimeId, or planId."));

export const listTaskItemsQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(500).optional(),
    status: taskStatusSchema.optional(),
    source: taskSourceSchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(25)
  })
  .strict();

export const taskItemListResponseSchema = paginated(taskItemSchema);

/**
 * Task runs (operator 1/11 03:32 BKK, plan clipboard:GA__W4qBxSPR): one row per handled occurrence of a scheduled task. A typed run
 * is RUNNING until the pane's own report decides it; typed is never success. Kept for good (class A).
 */
/** AWAITING_APPROVAL (plan clipboard:ProxdWUf5jYV step 3): an approval task's pane prepared its action; a Nous decision asks the operator. */
export const TASK_RUN_STATUSES = ["RUNNING", "SUCCEEDED", "FAILED", "WAITING", "NO_REPORT", "SKIPPED", "REMINDER", "AWAITING_APPROVAL"] as const;
export const taskRunStatusSchema = z.enum(TASK_RUN_STATUSES);
/** A typed run undecided this long ends NO_REPORT, or SUCCEEDED when its pane's last report was its turn end (its answer). */
export const TASK_RUN_NO_REPORT_MS = 6 * 3_600_000;
/** What a pane report (pane_reports.status) decides about the task typed into it; null: still working. */
export function taskRunStatusOfReport(status: string): "SUCCEEDED" | "FAILED" | "WAITING" | null {
  if (status === "DONE") return "SUCCEEDED";
  if (status === "FAILED" || status === "BLOCKED") return "FAILED";
  return status === "NEEDS_YOU" || status === "NEEDS_DECISION" || status === "QUESTION" ? "WAITING" : null;
}
/** Why a run did not succeed: its own work failed, or the infrastructure (quota, route, pane) did, or no report came (operator 18/12). */
export const TASK_RUN_REASONS = ["TASK_FAILED", "INFRA_QUOTA", "ROUTE", "NO_REPORT_TIMEOUT", "SKIPPED"] as const;
export const taskRunReasonSchema = z.enum(TASK_RUN_REASONS);
/** An INFRA_QUOTA run is retried this many times (its retries are its children), each at least TASK_QUOTA_RETRY_GAP_MS after the last failure. */
export const TASK_QUOTA_RETRIES = 3;
export const TASK_QUOTA_RETRY_GAP_MS = 10 * 60_000;
/** Technical: failures older than this are history, never retried (a deploy does not rerun the backfilled past; the task's next run covers it). */
export const TASK_QUOTA_RETRY_WINDOW_MS = 12 * 3_600_000;
export type TaskRunReason = z.infer<typeof taskRunReasonSchema>;
/** source: the report's (AUTO: Space saw the pane's model or host fail; AGENT: the pane's own); none: Space's dispatcher decided it. quota: they said a provider had no room. */
export function taskRunReasonOf(status: TaskRunStatus, { source, quota }: { source?: string | undefined; quota?: boolean | undefined }): TaskRunReason | null {
  if (status === "NO_REPORT") return "NO_REPORT_TIMEOUT";
  if (status === "SKIPPED") return "SKIPPED";
  if (status !== "FAILED") return null;
  if (source === "AGENT") return "TASK_FAILED";
  return quota ? "INFRA_QUOTA" : "ROUTE";
}
/** One step of a run's log, written by the database on each change of its status, reason, pane, detail or report. */
export const taskRunEventSchema = z.object({
  at: isoDateTimeSchema, status: taskRunStatusSchema, from: taskRunStatusSchema.nullable(), reason: taskRunReasonSchema.nullable(),
  paneId: z.string().nullable(), text: z.string().nullable(), note: z.string().nullable()
}).strict();
export type TaskRunEvent = z.infer<typeof taskRunEventSchema>;
const taskRunFields = z.object({
  id: z.string().regex(/^\d+$/),
  taskId: idSchema,
  taskTitle: z.string(),
  roomId: idSchema.nullable(),
  roomName: z.string().nullable(),
  paneId: idSchema.nullable(),
  paneName: z.string().nullable(),
  dueAt: isoDateTimeSchema,
  at: isoDateTimeSchema,
  status: taskRunStatusSchema,
  typed: z.boolean(),
  detail: z.string(),
  reportAt: isoDateTimeSchema.nullable(),
  report: z.string().nullable(),
  /** The Nous decision that asks the operator to approve this run's action. */
  decisionId: z.string().nullable().default(null),
  /** Workflow runs (plan clipboard:coWUp-NOwDb6 step 6): a step's run names its step and its workflow run; a workflow run with a stepId ran that step only. */
  stepId: z.string().nullable().default(null),
  parentRunId: z.string().regex(/^\d+$/).nullable().default(null),
  /** What a step got from the steps before it, and what it gave the next (a pane's report, the trigger's webhook body). */
  input: z.string().nullable().default(null),
  output: z.string().nullable().default(null),
  /** The full run log (operator 18/12): why it did not succeed, the CLI and model it was sent to, when it ended, and each step. */
  reason: taskRunReasonSchema.nullable().default(null),
  runtimeId: z.string().nullable().default(null),
  modelId: z.string().nullable().default(null),
  endedAt: isoDateTimeSchema.nullable().default(null),
  events: z.array(taskRunEventSchema).default([])
}).strict();
/** A workflow run carries its steps' runs, in the order they started. */
export const taskRunSchema = taskRunFields.extend({ steps: z.array(taskRunFields).default([]) }).strict();
export const listTaskRunsQuerySchema = z.object({
  before: z.string().regex(/^\d+$/).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  status: taskRunStatusSchema.optional(),
  reason: taskRunReasonSchema.optional(),
  taskId: idSchema.optional()
}).strict();
export const taskRunListResponseSchema = z.object({
  runs: z.array(taskRunSchema),
  hasMore: z.boolean(),
  /** Every run of the owner (of the task when one is chosen) per status, whatever the status filter. */
  counts: z.record(taskRunStatusSchema, z.number().int().min(0)),
  /** The same runs per reason (runs with none left out). */
  reasonCounts: z.partialRecord(taskRunReasonSchema, z.number().int().min(0)).default({}),
  tasks: z.array(z.object({ taskId: idSchema, title: z.string(), runs: z.number().int().min(0) }).strict())
}).strict();
export type TaskRunStatus = z.infer<typeof taskRunStatusSchema>;
export type TaskRun = z.infer<typeof taskRunSchema>;
export type TaskStepRun = z.infer<typeof taskRunFields>;
export type ListTaskRunsQuery = z.infer<typeof listTaskRunsQuerySchema>;
export type TaskRunListResponse = z.infer<typeof taskRunListResponseSchema>;

/**
 * The next run of a task's schedule: none for an unscheduled, done or archived task. An unchanged schedule keeps
 * its pending run, so saving a task again does not shift an interval. A changed or newly set daily or weekly schedule
 * keeps the run it owes: its occurrence due in the last 12 hours (the scheduler's grace), after the task was made, on
 * a day the task has not run (R71, 4/11: a time nudged 00:05 -> 00:10 while a draft held the pane, or a rebound task
 * scheduled again, moved that day's run to tomorrow with no run recorded, and the Score counted the day missed).
 */
export function taskScheduleNextRunAt(
  schedule: StoredTaskSchedule | null,
  status: TaskStatus,
  nowMs: number,
  stored: TaskSchedule | null = null,
  task: { createdAt: string; lastRunAt: string | null } | null = null
): string | null {
  if (!schedule || status === "DONE" || status === "ARCHIVED") return null;
  const unchanged = stored && stored.timeZone === schedule.timeZone && JSON.stringify(stored.recurrence) === JSON.stringify(schedule.recurrence);
  if (unchanged && stored?.nextRunAt) return stored.nextRunAt;
  // Only a schedule set or changed: reopening a done task resumes at its next occurrence.
  if (task && !unchanged && (schedule.recurrence.kind === "DAILY" || schedule.recurrence.kind === "WEEKLY")) {
    const owed = nextDotScheduleRun(schedule.recurrence, schedule.timeZone, nowMs - DOT_SCHEDULE_GRACE_MS);
    const day = (ms: number) => new Date(ms).toLocaleDateString("en-CA", { timeZone: schedule.timeZone });
    // shortcut: a run typed past local midnight counts for the day it was typed, not the day it was due; the run rows know that if it ever matters.
    const ran = task.lastRunAt !== null && owed !== null && (Date.parse(task.lastRunAt) >= owed || day(Date.parse(task.lastRunAt)) === day(owed));
    if (owed !== null && owed <= nowMs && owed >= Date.parse(task.createdAt) && !ran) return new Date(owed).toISOString();
  }
  const next = nextDotScheduleRun(schedule.recurrence, schedule.timeZone, nowMs);
  return next === null ? null : new Date(next).toISOString();
}

export type TaskStatus = z.infer<typeof taskStatusSchema>;
export type TaskScheduleInput = z.infer<typeof taskScheduleInputSchema>;
export type StoredTaskSchedule = z.infer<typeof storedTaskScheduleSchema>;
export type TaskSchedule = z.infer<typeof taskScheduleSchema>;
export type TaskSource = z.infer<typeof taskSourceSchema>;
export type TaskItem = z.infer<typeof taskItemSchema>;
export type CreateTaskItemRequest = z.infer<typeof createTaskItemRequestSchema>;
export type SaveAgentTaskItemInput = z.infer<typeof saveAgentTaskItemInputSchema>;
export type UpsertTaskItemInput = z.infer<typeof upsertTaskItemInputSchema>;
export type UpdateTaskItemInput = z.infer<typeof updateTaskItemInputSchema>;
export type ListTaskItemsQuery = z.infer<typeof listTaskItemsQuerySchema>;
export type TaskItemListResponse = z.infer<typeof taskItemListResponseSchema>;

export type ApiError = z.infer<typeof apiErrorSchema>;
export type PaginationRequest = z.infer<typeof paginationRequestSchema>;
export type Pagination = z.infer<typeof paginationSchema>;
export type IntegrationStatus = z.infer<typeof integrationStatusSchema>;
export type RoomKind = z.infer<typeof roomKindSchema>;
export type Room = z.infer<typeof roomSchema>;
export type CreateRoomInput = z.infer<typeof createRoomInputSchema>;
export type ProofRoomPaneCount = z.infer<typeof proofRoomPaneCountSchema>;
export type ProofRoomProfile = z.infer<typeof proofRoomProfileSchema>;
export type CreateProofRoomInput = z.infer<typeof createProofRoomInputSchema>;
export type ProofRoom = z.infer<typeof proofRoomSchema>;
export type ProofRoomCliIdentity = z.infer<typeof proofRoomCliIdentitySchema>;
export type ActiveAgentTurnsInput = z.infer<typeof activeAgentTurnsInputSchema>;
export type ActiveAgentTurnsResponse = z.infer<typeof activeAgentTurnsResponseSchema>;
export type RoomCliActivity = z.infer<typeof roomCliActivitySchema>;
export type RoomCliActivityResponse = z.infer<typeof roomCliActivityResponseSchema>;
export type UpdateRoomInput = z.infer<typeof updateRoomInputSchema>;
export type UpdatePaneLayoutInput = z.infer<typeof updatePaneLayoutInputSchema>;
export type ReorderRoomsInput = z.infer<typeof reorderRoomsInputSchema>;
export type ReorderPanesInput = z.infer<typeof reorderPanesInputSchema>;
export type Pane = z.infer<typeof paneSchema>;
export type CreatePaneInput = z.infer<typeof createPaneInputSchema>;
export type RoomPaneBatchItem = z.infer<typeof roomPaneBatchItemSchema>;
export type CreateRoomPanesRequest = z.infer<typeof createRoomPanesRequestSchema>;
export type CreateRoomPanesInput = z.infer<typeof createRoomPanesInputSchema>;
export type RoomPanesResult = z.infer<typeof roomPanesResultSchema>;
export type ListPanesQuery = z.infer<typeof listPanesQuerySchema>;
export type UpdatePaneInput = z.infer<typeof updatePaneInputSchema>;
export type MovePaneInput = z.infer<typeof movePaneInputSchema>;
export type MovePaneResult = z.infer<typeof movePaneResultSchema>;
export type RoomPaneLayoutResult = z.infer<typeof roomPaneLayoutResultSchema>;
export type AgentPaneSource = z.infer<typeof agentPaneSourceSchema>;
export type AgentPaneBindingStatus = z.infer<typeof agentPaneBindingStatusSchema>;
export type AgentPaneRunStatus = z.infer<typeof agentPaneRunStatusSchema>;
export type SpaceAgentRunRecordStatus = z.infer<typeof spaceAgentRunRecordStatusSchema>;
export type AgentPaneMessageRole = z.infer<typeof agentPaneMessageRoleSchema>;
export type AgentPaneMessageStatus = z.infer<typeof agentPaneMessageStatusSchema>;
export type PermissionMode = z.infer<typeof permissionModeSchema>;
export type CollaborationMode = z.infer<typeof collaborationModeSchema>;
export type AgentPaneSandbox = z.infer<typeof agentPaneSandboxSchema>;
export type AgentPaneApprovalPolicy = z.infer<typeof agentPaneApprovalPolicySchema>;
export type AgentPaneReviewer = z.infer<typeof agentPaneReviewerSchema>;
export type AgentPaneToolCategory = z.infer<typeof agentPaneToolCategorySchema>;
export type AgentPanePermissionState = z.infer<typeof agentPanePermissionStateSchema>;
export type AgentPanePermissionOption = z.infer<typeof agentPanePermissionOptionSchema>;
export type AgentPaneGoalStatus = z.infer<typeof agentPaneGoalStatusSchema>;
export type AgentPaneGoal = z.infer<typeof agentPaneGoalSchema>;
export type AgentPaneGoalInput = z.infer<typeof agentPaneGoalInputSchema>;
export type AgentPaneBinding = z.infer<typeof agentPaneBindingSchema>;
export type UpsertAgentPaneBindingInput = z.infer<typeof upsertAgentPaneBindingInputSchema>;
export type UpdateAgentPaneBindingInput = z.infer<typeof updateAgentPaneBindingInputSchema>;
export type AgentPaneMessage = z.infer<typeof agentPaneMessageSchema>;
export type RoomAgentStatus = z.infer<typeof roomAgentStatusSchema>;
export type RoomAgentMissionStatus = z.infer<typeof roomAgentMissionStatusSchema>;
export type RoomAgentMission = z.infer<typeof roomAgentMissionSchema>;
export type RoomAgentBinding = z.infer<typeof roomAgentBindingSchema>;
export type RoomAgentRequestRecord = z.infer<typeof roomAgentRequestRecordSchema>;
export type CreateRoomAgentRequestInput = z.infer<typeof createRoomAgentRequestInputSchema>;
export type RoomAgentMissionRecord = z.infer<typeof roomAgentMissionRecordSchema>;
export type CreateRoomAgentMissionInput = z.infer<typeof createRoomAgentMissionInputSchema>;
export type UpdateRoomAgentMissionInput = z.infer<typeof updateRoomAgentMissionInputSchema>;
export type RoomAgentActionType = z.infer<typeof roomAgentActionTypeSchema>;
export type RoomAgentActionStatus = z.infer<typeof roomAgentActionStatusSchema>;
export type RoomAgentActionRecord = z.infer<typeof roomAgentActionRecordSchema>;
export type CreateRoomAgentActionInput = z.infer<typeof createRoomAgentActionInputSchema>;
export type UpdateRoomAgentActionInput = z.infer<typeof updateRoomAgentActionInputSchema>;
export type RoomAgentPlanStatus = z.infer<typeof roomAgentPlanStatusSchema>;
export type RoomAgentRoomPlan = z.infer<typeof roomAgentRoomPlanSchema>;
export type RoomAgentRoomInventory = z.infer<typeof roomAgentRoomInventorySchema>;
export type RoomAgentPaneActivity = z.infer<typeof roomAgentPaneActivitySchema>;
export type RoomAgentPaneStripItem = z.infer<typeof roomAgentPaneStripItemSchema>;
export type RoomAgentEvent = z.infer<typeof roomAgentEventSchema>;
export type RoomAgentEventKind = z.infer<typeof roomAgentEventKindSchema>;
export type RoomAgentEventStatus = z.infer<typeof roomAgentEventStatusSchema>;
export type RoomAgentTaskResult = z.infer<typeof roomAgentTaskResultSchema>;
export type RoomAgentTaskRunStatus = z.infer<typeof roomAgentTaskRunStatusSchema>;
export type RoomAgentTaskRunRecord = z.infer<typeof roomAgentTaskRunRecordSchema>;
export type UpsertRoomAgentTaskRunInput = z.infer<typeof upsertRoomAgentTaskRunInputSchema>;
export type RoomAgentMissionSummary = z.infer<typeof roomAgentMissionSummarySchema>;
export type RoomAgentSession = z.infer<typeof roomAgentSessionSchema>;
export type RoomAgentTimelineKind = z.infer<typeof roomAgentTimelineKindSchema>;
export type RoomAgentTimelineMessage = z.infer<typeof roomAgentTimelineMessageSchema>;
export type RoomAgentStreamFrame = z.infer<typeof roomAgentStreamFrameSchema>;
export type RoomAgentMessageInput = z.infer<typeof roomAgentMessageInputSchema>;
export type RoomAgentStopInput = z.infer<typeof roomAgentStopInputSchema>;
export type RoomAgentControlInput = z.infer<typeof roomAgentControlInputSchema>;
export type RoomAgentVerificationEnvelope = z.infer<typeof roomAgentVerificationEnvelopeSchema>;
export type RoomAgentOrchestrationStep = z.infer<typeof roomAgentOrchestrationStepSchema>;
export type SpaceRoomToolId = z.infer<typeof spaceRoomToolIdSchema>;
export type SpaceAgentRoomActionRequest = z.infer<typeof spaceAgentRoomActionRequestSchema>;
export type SpaceAgentRoomActionEnvelope = z.infer<typeof spaceAgentRoomActionEnvelopeSchema>;
export type SpaceAgentRoomActionBridgeRequest = z.infer<typeof spaceAgentRoomActionBridgeRequestSchema>;
export type SpaceAgentRoomActionBridgeResult = z.infer<typeof spaceAgentRoomActionBridgeResultSchema>;
export type SpaceAgentRoomActionBridgeResponse = z.infer<typeof spaceAgentRoomActionBridgeResponseSchema>;
export type AgentPaneModelOption = z.infer<typeof agentPaneModelOptionSchema>;
export type CodexModelCatalogOption = z.infer<typeof codexModelCatalogOptionSchema>;
export type AgentPaneModelProvider = z.infer<typeof agentPaneModelProviderSchema>;
export type AgentPaneToolOption = z.infer<typeof agentPaneToolOptionSchema>;
export type AgentPaneCapabilities = z.infer<typeof agentPaneCapabilitiesSchema>;
export type AgentPaneHistoryItem = z.infer<typeof agentPaneHistoryItemSchema>;
export type AgentPaneStoredSession = z.infer<typeof agentPaneStoredSessionSchema>;
export type UpsertAgentPaneStoredSessionInput = z.infer<typeof upsertAgentPaneStoredSessionInputSchema>;
export type AgentPaneSession = z.infer<typeof agentPaneSessionSchema>;
export type CreateAgentPaneSessionInput = z.infer<typeof createAgentPaneSessionInputSchema>;
export type AgentPaneSendMessageInput = z.infer<typeof agentPaneSendMessageInputSchema>;
export type AgentPaneInterruptInput = z.infer<typeof agentPaneInterruptInputSchema>;
export type AgentPaneSettingsInput = z.infer<typeof agentPaneSettingsInputSchema>;
export type AgentRuntimeCapability = z.infer<typeof agentRuntimeCapabilitySchema>;
export type AgentRuntimeStatus = z.infer<typeof agentRuntimeStatusSchema>;
export type AgentRuntimeAdapterStatus = z.infer<typeof agentRuntimeAdapterStatusSchema>;
export type AgentRuntimeAuthMode = z.infer<typeof agentRuntimeAuthModeSchema>;
export type AgentRuntimeAuthState = z.infer<typeof agentRuntimeAuthStateSchema>;
export type AgentRuntime = z.infer<typeof agentRuntimeSchema>;
export type AgentRuntimeRegistry = z.infer<typeof agentRuntimeRegistrySchema>;
export type CliToggleRuntimeId = z.infer<typeof cliToggleRuntimeIdSchema>;
export type CliRuntimeSetting = z.infer<typeof cliRuntimeSettingSchema>;
export type CliAccountProfile = z.infer<typeof cliAccountProfileSchema>;
export type CliAccountProfileRuntimeId = z.infer<typeof cliAccountProfileRuntimeIdSchema>;
export type CreateCliAccountProfileInput = z.infer<typeof createCliAccountProfileInputSchema>;
export type CreateCliAccountProfileResponse = z.infer<typeof createCliAccountProfileResponseSchema>;
export type UpdateCliAccountProfileInput = z.infer<typeof updateCliAccountProfileInputSchema>;
export type UpdateCliAccountProfileResponse = z.infer<typeof updateCliAccountProfileResponseSchema>;
export type CliAccountProfileDetails = z.infer<typeof cliAccountProfileDetailsSchema>;
export type CliAccountProfileDetailsResponse = z.infer<typeof cliAccountProfileDetailsResponseSchema>;
export type ListCliAccountProfilesResponse = z.infer<typeof listCliAccountProfilesResponseSchema>;
export type CliAccountIdentity = z.infer<typeof cliAccountIdentitySchema>;
export type CliAccountIdentitiesResponse = z.infer<typeof cliAccountIdentitiesResponseSchema>;
export type CliBalancedRuntimeId = z.infer<typeof cliBalancedRuntimeIdSchema>;
export type CliProfileUsage = z.infer<typeof cliProfileUsageSchema>;
export type CliAccountBalance = z.infer<typeof cliAccountBalanceSchema>;
export type RemoveCliAccountProfileResponse = z.infer<typeof removeCliAccountProfileResponseSchema>;
export type CliRuntimeSettingsResponse = z.infer<typeof cliRuntimeSettingsResponseSchema>;
export type HarnessMaintenanceStatus = z.infer<typeof harnessMaintenanceStatusSchema>;
export type HarnessMaintenanceRestartResult = z.infer<typeof harnessMaintenanceRestartResultSchema>;
export type UpdateHarnessEnabledInput = z.infer<typeof updateHarnessEnabledInputSchema>;
export type UpdateHarnessEnabledResult = z.infer<typeof updateHarnessEnabledResultSchema>;
export type UpdateHarnessVpnResult = z.infer<typeof updateHarnessVpnResultSchema>;
export type CliProviderSetting = z.infer<typeof cliProviderSettingSchema>;
export type CliProviderSettingsResponse = z.infer<typeof cliProviderSettingsResponseSchema>;
export type UpdateCliProviderSettingInput = z.infer<typeof updateCliProviderSettingInputSchema>;
export type UpdateAllCliProvidersInput = z.infer<typeof updateAllCliProvidersInputSchema>;
export type CliRuntimeDisablePreview = z.infer<typeof cliRuntimeDisablePreviewSchema>;
export type UpdateCliRuntimeSettingInput = z.infer<typeof updateCliRuntimeSettingInputSchema>;
export type CliRuntimeCleanupResult = z.infer<typeof cliRuntimeCleanupResultSchema>;
export type UpdateCliRuntimeSettingResult = z.infer<typeof updateCliRuntimeSettingResultSchema>;
export type CliVpnConnectionStatus = z.infer<typeof cliVpnConnectionStatusSchema>;
export type CliVpnVerificationCode = z.infer<typeof cliVpnVerificationCodeSchema>;
export type CliMullvadRelay = z.infer<typeof cliMullvadRelaySchema>;
export type CliVpnConnection = z.infer<typeof cliVpnConnectionSchema>;
export type ReplaceCliVpnProfileInput = z.infer<typeof replaceCliVpnProfileInputSchema>;
export type CliEgressRouteId = z.infer<typeof cliEgressRouteIdSchema>;
export type CliVpnProfileId = z.infer<typeof cliVpnProfileIdSchema>;
export type CliEgressRuntimeStatus = z.infer<typeof cliEgressRuntimeStatusSchema>;
export type CliGlobalEgressStatus = z.infer<typeof cliGlobalEgressStatusSchema>;
export type UpdateCliGlobalEgressInput = z.infer<typeof updateCliGlobalEgressInputSchema>;
export type UpdateCliGlobalEgressResult = z.infer<typeof updateCliGlobalEgressResultSchema>;
export type UpdateCliRuntimeVpnInput = z.infer<typeof updateCliRuntimeVpnInputSchema>;
export type CliRuntimeVpnApplication = z.infer<typeof cliRuntimeVpnApplicationSchema>;
export type CliRuntimeVpnStatus = z.infer<typeof cliRuntimeVpnStatusSchema>;
export type CliVpnRoutingStatus = z.infer<typeof cliVpnRoutingStatusSchema>;
export type UpdateCliRuntimeVpnResult = z.infer<typeof updateCliRuntimeVpnResultSchema>;
export type RestartCliRuntimeVpnSessionsResult = z.infer<typeof restartCliRuntimeVpnSessionsResultSchema>;
export type CliRuntimeRestartSessionsResult = z.infer<typeof cliRuntimeRestartSessionsResultSchema>;
export type CliRuntimeRestartAllResult = z.infer<typeof cliRuntimeRestartAllResultSchema>;
export type AdminOperationType = z.infer<typeof adminOperationTypeSchema>;
export type AdminOperationStatus = z.infer<typeof adminOperationStatusSchema>;
export type AdminOperationRun = z.infer<typeof adminOperationRunSchema>;
export type CreateAdminOperationRunInput = z.infer<typeof createAdminOperationRunInputSchema>;
export type UpdateAdminOperationRunInput = z.infer<typeof updateAdminOperationRunInputSchema>;
export type CliMaintenanceRequest = z.infer<typeof cliMaintenanceRequestSchema>;
export type CliMaintenanceCheckStatus = z.infer<typeof cliMaintenanceCheckStatusSchema>;
export type CliMaintenancePhase = z.infer<typeof cliMaintenancePhaseSchema>;
export type CliMaintenanceEventState = z.infer<typeof cliMaintenanceEventStateSchema>;
export type CliMaintenanceSeverity = z.infer<typeof cliMaintenanceSeveritySchema>;
export type CliMaintenanceRuntimeOutcome = z.infer<typeof cliMaintenanceRuntimeOutcomeSchema>;
export type CliMaintenanceRollback = z.infer<typeof cliMaintenanceRollbackSchema>;
export type CliMaintenanceDiagnostics = z.infer<typeof cliMaintenanceDiagnosticsSchema>;
export type CreateCliMaintenanceEventInput = z.infer<typeof createCliMaintenanceEventInputSchema>;
export type CliMaintenanceEvent = z.infer<typeof cliMaintenanceEventSchema>;
export type CliMaintenanceAuthHandoffStatus = z.infer<typeof cliMaintenanceAuthHandoffStatusSchema>;
export type CreateCliMaintenanceAuthHandoffInput = z.infer<typeof createCliMaintenanceAuthHandoffInputSchema>;
export type UpdateCliMaintenanceAuthHandoffInput = z.infer<typeof updateCliMaintenanceAuthHandoffInputSchema>;
export type CliMaintenanceAuthHandoff = z.infer<typeof cliMaintenanceAuthHandoffSchema>;
export type CliMaintenanceRuntimeResult = z.infer<typeof cliMaintenanceRuntimeResultSchema>;
export type CliUpdateAllCustomProcedure = z.infer<typeof cliUpdateAllCustomProcedureSchema>;
export type CliUpdateAllEndpoint = z.infer<typeof cliUpdateAllEndpointSchema>;
export type CliUpdateAllDetection = z.infer<typeof cliUpdateAllDetectionSchema>;
export type CliUpdateAllReinstallResult = z.infer<typeof cliUpdateAllReinstallResultSchema>;
export type CliUpdateAllResult = z.infer<typeof cliUpdateAllResultSchema>;
export type CliUpdateAllRequest = z.infer<typeof cliUpdateAllRequestSchema>;
export type SourceControlProvider = z.infer<typeof sourceControlProviderSchema>;
export type SourceControlConnectionStatus = z.infer<typeof sourceControlConnectionStatusSchema>;
export type SourceControlVerificationCode = z.infer<typeof sourceControlVerificationCodeSchema>;
export type SourceControlConnection = z.infer<typeof sourceControlConnectionSchema>;
export type UpdateSourceControlConnectionInput = z.infer<typeof updateSourceControlConnectionInputSchema>;
export type ReleaseTag = z.infer<typeof releaseTagSchema>;
export type ReleasePreview = z.infer<typeof releasePreviewSchema>;
export type CreateReleasePreviewInput = z.infer<typeof createReleasePreviewInputSchema>;
export type CreateReleaseRequest = z.infer<typeof createReleaseRequestSchema>;
export type PaneCliSessionStatus = z.infer<typeof paneCliSessionStatusSchema>;
export type PaneCliSessionLaunchMode = z.infer<typeof paneCliSessionLaunchModeSchema>;
export type PaneCliSessionPurpose = z.infer<typeof paneCliSessionPurposeSchema>;
export type PaneCliTranscriptStream = z.infer<typeof paneCliTranscriptStreamSchema>;
export type PaneCliClientMode = z.infer<typeof paneCliClientModeSchema>;
export type PaneCliTerminalControlState = z.infer<typeof paneCliTerminalControlStateSchema>;
export type PaneCliTerminalControlLeaseStatus = z.infer<typeof paneCliTerminalControlLeaseStatusSchema>;
export type PaneCliTerminalControlRevocationReason = z.infer<typeof paneCliTerminalControlRevocationReasonSchema>;
export type PaneCliProofScope = z.infer<typeof paneCliProofScopeSchema>;
export type PaneCliSession = z.infer<typeof paneCliSessionSchema>;
export type CreatePaneCliSessionInput = z.input<typeof createPaneCliSessionInputSchema>;
export type UpdatePaneCliSessionInput = z.infer<typeof updatePaneCliSessionInputSchema>;
export type PaneCliTerminalControlLease = z.infer<typeof paneCliTerminalControlLeaseSchema>;
export type CreatePaneCliTerminalControlLeaseInput = z.input<typeof createPaneCliTerminalControlLeaseInputSchema>;
export type UpdatePaneCliTerminalControlLeaseInput = z.infer<typeof updatePaneCliTerminalControlLeaseInputSchema>;
export type PaneCliTranscriptChunk = z.infer<typeof paneCliTranscriptChunkSchema>;
export type CreatePaneCliTranscriptChunkInput = z.input<typeof createPaneCliTranscriptChunkInputSchema>;
export type CreatePaneCliHostOutputInput = z.infer<typeof createPaneCliHostOutputInputSchema>;
export type PaneCliCodexThreadOwnershipSource = z.infer<typeof paneCliCodexThreadOwnershipSourceSchema>;
export type PaneCliCodexThreadOwnership = z.infer<typeof paneCliCodexThreadOwnershipSchema>;
export type CreatePaneCliSessionRequest = z.infer<typeof createPaneCliSessionRequestSchema>;
export type CliLoginRequest = z.infer<typeof cliLoginRequestSchema>;
export type ResumePaneCliSessionRequest = z.infer<typeof resumePaneCliSessionRequestSchema>;
export type PaneCliInterruptInput = z.infer<typeof paneCliInterruptInputSchema>;
export type PaneCliWebSocketToken = z.infer<typeof paneCliWebSocketTokenSchema>;
export type CliTerminalClientEventType = z.infer<typeof cliTerminalClientEventTypeSchema>;
export type CliTerminalTelemetryOutcome = z.infer<typeof cliTerminalTelemetryOutcomeSchema>;
export type CliTerminalTelemetryReason = z.infer<typeof cliTerminalTelemetryReasonSchema>;
export type CliTerminalClientEventInput = z.infer<typeof cliTerminalClientEventInputSchema>;
export type CliTerminalClientEventResponse = z.infer<typeof cliTerminalClientEventResponseSchema>;
export type PaneCliTurnActivityStatus = z.infer<typeof paneCliTurnActivityStatusSchema>;
export type PaneCliTurnActivityResponse = z.infer<typeof paneCliTurnActivityResponseSchema>;
export type PaneWorkingTimeResponse = z.infer<typeof paneWorkingTimeResponseSchema>;
export type PaneCliWebSocketClientMessage = z.infer<typeof paneCliWebSocketClientMessageSchema>;
export type PaneCliWebSocketServerMessage = z.infer<typeof paneCliWebSocketServerMessageSchema>;
export type PaneCliSessionResponse = z.infer<typeof paneCliSessionResponseSchema>;
export type CliLoginResponse = z.infer<typeof cliLoginResponseSchema>;
export type AgentToolRuntimeId = z.infer<typeof agentToolRuntimeIdSchema>;
export type AgentToolKind = z.infer<typeof agentToolKindSchema>;
export type AgentToolScope = z.infer<typeof agentToolScopeSchema>;
export type AgentToolMcpDefinition = z.infer<typeof agentToolMcpDefinitionSchema>;
export type AgentToolCatalogEntry = z.infer<typeof agentToolCatalogEntrySchema>;
export type AgentToolAssignment = z.infer<typeof agentToolAssignmentSchema>;
export type UpdateAgentToolAssignmentInput = z.infer<typeof updateAgentToolAssignmentInputSchema>;
export type AgentToolEffectiveState = z.infer<typeof agentToolEffectiveStateSchema>;
export type AgentToolRuntimeCatalogInfo = z.infer<typeof agentToolRuntimeCatalogInfoSchema>;
export type AgentToolsCatalogResponse = z.infer<typeof agentToolsCatalogResponseSchema>;
export type AgentToolApplyFile = z.infer<typeof agentToolApplyFileSchema>;
export type AgentToolApplyRuntimeResult = z.infer<typeof agentToolApplyRuntimeResultSchema>;
export type ApplyAgentToolsResult = z.infer<typeof applyAgentToolsResultSchema>;
export type ApplyAgentToolsInput = z.infer<typeof applyAgentToolsInputSchema>;
export type AgentToolLaunchTaskInput = z.infer<typeof agentToolLaunchTaskInputSchema>;
export type AgentToolLaunchTaskResponse = z.infer<typeof agentToolLaunchTaskResponseSchema>;
export type PaneCliModelOption = z.infer<typeof paneCliModelOptionSchema>;
export type PaneCliModelSettings = z.infer<typeof paneCliModelSettingsSchema>;
export type PaneCliModelSettingsStatus = z.infer<typeof paneCliModelSettingsStatusSchema>;
export type UpdatePaneCliModelSettingsInput = z.infer<typeof updatePaneCliModelSettingsInputSchema>;
export type UpdatePaneCliModelSettingsResult = z.infer<typeof updatePaneCliModelSettingsResultSchema>;
export type CodexCliModeDefaultPair = z.infer<typeof codexCliModeDefaultPairSchema>;
export type CodexCliModeDefaultPairs = z.infer<typeof codexCliModeDefaultPairsSchema>;
export type CodexCliModeDefaults = z.infer<typeof codexCliModeDefaultsSchema>;
export type UpdateCodexCliModeDefaultsInput = z.infer<typeof updateCodexCliModeDefaultsInputSchema>;
export type CodexCliModeDefaultsCatalog = z.infer<typeof codexCliModeDefaultsCatalogSchema>;
export type CodexCliModeDefaultsResponse = z.infer<typeof codexCliModeDefaultsResponseSchema>;
export type CodexCliModeDefaultsProjection = z.infer<typeof codexCliModeDefaultsProjectionSchema>;
export type ResumePaneCliSessionResponse = z.infer<typeof resumePaneCliSessionResponseSchema>;
export type PaneCliUploadSource = z.infer<typeof paneCliUploadSourceSchema>;
export type PaneCliUploadedFile = z.infer<typeof paneCliUploadedFileSchema>;
export type PaneCliUploadResponse = z.infer<typeof paneCliUploadResponseSchema>;
export type BrowserSessionViewport = z.infer<typeof browserSessionViewportSchema>;
export type BrowserSessionStatus = z.infer<typeof browserSessionStatusSchema>;
export type BrowserStreamMode = z.infer<typeof browserStreamModeSchema>;
export type BrowserResolvedStreamMode = z.infer<typeof browserResolvedStreamModeSchema>;
export type BrowserRuntimeState = z.infer<typeof browserRuntimeStateSchema>;
export type BrowserCapacityState = z.infer<typeof browserCapacityStateSchema>;
export type BrowserControlState = z.infer<typeof browserControlStateSchema>;
export type BrowserRuntimeInput = z.infer<typeof browserRuntimeInputSchema>;
export type BrowserPageSummary = z.infer<typeof browserPageSummarySchema>;
export type PaneBrowserSession = z.infer<typeof paneBrowserSessionSchema>;
export type CreatePaneBrowserSessionInput = z.infer<typeof createPaneBrowserSessionInputSchema>;
export type UpdatePaneBrowserSessionInput = z.infer<typeof updatePaneBrowserSessionInputSchema>;
export type CreatePaneBrowserSessionRequest = z.infer<typeof createPaneBrowserSessionRequestSchema>;
export type UpdatePaneBrowserSessionRequest = z.infer<typeof updatePaneBrowserSessionRequestSchema>;
export type UpdateBrowserStreamModeInput = z.infer<typeof updateBrowserStreamModeInputSchema>;
export type BrowserPageListResponse = z.infer<typeof browserPageListResponseSchema>;
export type CreateBrowserPageInput = z.infer<typeof createBrowserPageInputSchema>;
export type ActivateBrowserPageInput = z.infer<typeof activateBrowserPageInputSchema>;
export type BrowserControlHolderType = z.infer<typeof browserControlHolderTypeSchema>;
export type BrowserControlLeaseStatus = z.infer<typeof browserControlLeaseStatusSchema>;
export type BrowserControlLease = z.infer<typeof browserControlLeaseSchema>;
export type CreateBrowserControlLeaseInput = z.infer<typeof createBrowserControlLeaseInputSchema>;
export type UpdateBrowserControlLeaseInput = z.infer<typeof updateBrowserControlLeaseInputSchema>;
export type AcquireBrowserControlInput = z.infer<typeof acquireBrowserControlInputSchema>;
export type BrowserControlLeaseActionInput = z.infer<typeof browserControlLeaseActionInputSchema>;
export type BrowserControlLeaseResponse = z.infer<typeof browserControlLeaseResponseSchema>;
export type BrowserCaptureJobStatus = z.infer<typeof browserCaptureJobStatusSchema>;
export type BrowserScreenshotCaptureOptions = z.infer<typeof browserScreenshotCaptureOptionsSchema>;
export type BrowserRecordingCaptureOptions = z.infer<typeof browserRecordingCaptureOptionsSchema>;
export type BrowserCaptureOptions = z.infer<typeof browserCaptureOptionsSchema>;
export type BrowserCaptureJob = z.infer<typeof browserCaptureJobSchema>;
export type CreateBrowserCaptureJobInput = z.infer<typeof createBrowserCaptureJobInputSchema>;
export type CreateBrowserCaptureJobRequest = z.infer<typeof createBrowserCaptureJobRequestSchema>;
export type UpdateBrowserCaptureJobInput = z.infer<typeof updateBrowserCaptureJobInputSchema>;
export type BrowserCaptureJobResponse = z.infer<typeof browserCaptureJobResponseSchema>;
export type StopBrowserCaptureInput = z.infer<typeof stopBrowserCaptureInputSchema>;
export type CancelBrowserCaptureInput = z.infer<typeof cancelBrowserCaptureInputSchema>;
export type BrowserCaptureCommandInput = z.infer<typeof browserCaptureCommandInputSchema>;
export type BrowserCaptureSegmentStatus = z.infer<typeof browserCaptureSegmentStatusSchema>;
export type BrowserCaptureSegment = z.infer<typeof browserCaptureSegmentSchema>;
export interface BrowserCaptureMetrics {
  jobs: {
    QUEUED: number;
    RUNNING: number;
    COMPLETED: number;
    FAILED: number;
    CANCELLED: number;
  };
  segments: {
    OPEN: number;
    FINALIZED: number;
    FAILED: number;
    DISCARDED: number;
  };
}
export type CreateBrowserCaptureSegmentInput = z.infer<typeof createBrowserCaptureSegmentInputSchema>;
export type UpdateBrowserCaptureSegmentInput = z.infer<typeof updateBrowserCaptureSegmentInputSchema>;
export type BrowserCaptureSegmentListResponse = z.infer<typeof browserCaptureSegmentListResponseSchema>;
export type BrowserHandoffStatus = z.infer<typeof browserHandoffStatusSchema>;
export type BrowserOperatorRole = z.infer<typeof browserOperatorRoleSchema>;
export type BrowserHandoffRequest = z.infer<typeof browserHandoffRequestSchema>;
export type CreateBrowserHandoffRequestInput = z.infer<typeof createBrowserHandoffRequestInputSchema>;
export type UpdateBrowserHandoffRequestInput = z.infer<typeof updateBrowserHandoffRequestInputSchema>;
export type BrowserHandoffRequestResponse = z.infer<typeof browserHandoffRequestResponseSchema>;
export type BrowserTimelineEventType = z.infer<typeof browserTimelineEventTypeSchema>;
export type BrowserTimelineEventSummary = z.infer<typeof browserTimelineEventSummarySchema>;
export type BrowserDiagnosticsResponse = z.infer<typeof browserDiagnosticsResponseSchema>;
export type BrowserRecordingFrameSummary = z.infer<typeof browserRecordingFrameSummarySchema>;
export type BrowserCaptureTimelineResponse = z.infer<typeof browserCaptureTimelineResponseSchema>;
export type BrowserFrame = z.infer<typeof browserFrameSchema>;
export type BrowserFrameToken = z.infer<typeof browserFrameTokenSchema>;
export type BrowserStreamTicketResponse = z.infer<typeof browserStreamTicketResponseSchema>;
export type BrowserStreamWebSocketClientMessage = z.infer<typeof browserStreamWebSocketClientMessageSchema>;
export type BrowserStreamInputAck = z.infer<typeof browserStreamInputAckSchema>;
export type BrowserStreamWebSocketServerMessage = z.infer<typeof browserStreamWebSocketServerMessageSchema>;
export type PaneBrowserSessionResponse = z.infer<typeof paneBrowserSessionResponseSchema>;
export type BrowserBookmark = z.infer<typeof browserBookmarkSchema>;
export type BrowserBookmarkListResponse = z.infer<typeof browserBookmarkListResponseSchema>;
export type BrowserBookmarkImportResponse = z.infer<typeof browserBookmarkImportResponseSchema>;
export type CreateBrowserBookmarkInput = z.infer<typeof createBrowserBookmarkInputSchema>;
export type OpenBrowserBookmarkInput = z.infer<typeof openBrowserBookmarkInputSchema>;
export type BrowserNavigateInput = z.infer<typeof browserNavigateInputSchema>;
export type BrowserSetViewportInput = z.infer<typeof browserSetViewportInputSchema>;
export type BrowserToolActionType = z.infer<typeof browserToolActionTypeSchema>;
export type BrowserToolActionInput = z.infer<typeof browserToolActionInputSchema>;
export type BrowserToolActionResult = z.infer<typeof browserToolActionResultSchema>;
export type BrowserSelectState = z.infer<typeof browserSelectStateSchema>;
export type SpaceBrowserToolId = z.infer<typeof spaceBrowserToolIdSchema>;
export type SpaceAgentBrowserActionRequest = z.infer<typeof spaceAgentBrowserActionRequestSchema>;
export type SpaceAgentBrowserActionEnvelope = z.infer<typeof spaceAgentBrowserActionEnvelopeSchema>;
export type SpaceAgentBrowserActionBridgeRequest = z.infer<typeof spaceAgentBrowserActionBridgeRequestSchema>;
export type SpaceAgentBrowserActionObservation = z.infer<typeof spaceAgentBrowserActionObservationSchema>;
export type SpaceAgentBrowserActionExecutionResult = z.infer<typeof spaceAgentBrowserActionExecutionResultSchema>;
export type SpaceAgentBrowserActionBridgeResponse = z.infer<typeof spaceAgentBrowserActionBridgeResponseSchema>;
export type SpaceCliBrowserSessionSummary = z.infer<typeof spaceCliBrowserSessionSummarySchema>;
export type SpaceCliBrowserContextResponse = z.infer<typeof spaceCliBrowserContextResponseSchema>;
export type SpaceCliBrowserSessionStartRequest = z.infer<typeof spaceCliBrowserSessionStartRequestSchema>;
export type SpaceCliBrowserSessionStartResponse = z.infer<typeof spaceCliBrowserSessionStartResponseSchema>;
export type SpaceCliBrowserActionBridgeRequest = z.infer<typeof spaceCliBrowserActionBridgeRequestSchema>;
export type SpaceCliBrowserActionBridgeResponse = z.infer<typeof spaceCliBrowserActionBridgeResponseSchema>;
export type SpaceCliBrowserCommand = z.infer<typeof spaceCliBrowserCommandSchema>;
export type SpaceCliBrowserCommandRequest = z.infer<typeof spaceCliBrowserCommandRequestSchema>;
export type BrowserFrameWebSocketServerMessage = z.infer<typeof browserFrameWebSocketServerMessageSchema>;
export type SpaceAgentSessionRecord = z.infer<typeof spaceAgentSessionRecordSchema>;
export type CreateSpaceAgentSessionInput = z.infer<typeof createSpaceAgentSessionInputSchema>;
export type UpdateSpaceAgentSessionInput = z.infer<typeof updateSpaceAgentSessionInputSchema>;
export type SpaceAgentMessageRecord = z.infer<typeof spaceAgentMessageRecordSchema>;
export type CreateSpaceAgentMessageInput = z.infer<typeof createSpaceAgentMessageInputSchema>;
export type UpdateSpaceAgentMessageInput = z.infer<typeof updateSpaceAgentMessageInputSchema>;
export type SpaceAgentRunRecord = z.infer<typeof spaceAgentRunRecordSchema>;
export type CreateSpaceAgentRunInput = z.infer<typeof createSpaceAgentRunInputSchema>;
export type UpdateSpaceAgentRunInput = z.infer<typeof updateSpaceAgentRunInputSchema>;
export type CoderAgentProxyResource = z.infer<typeof coderAgentProxyResourceSchema>;
export type CoderAgentProxyMethod = z.infer<typeof coderAgentProxyMethodSchema>;
export type CoderAgentProxyRequest = z.infer<typeof coderAgentProxyRequestSchema>;
export type Provider = z.infer<typeof providerSchema>;
export type ProviderSettings = z.infer<typeof providerSettingsSchema>;
export type UpdateProviderSettingsInput = z.infer<typeof updateProviderSettingsInputSchema>;
export type VoiceTranscriptionModel = z.infer<typeof voiceTranscriptionModelSchema>;
export type VoiceModelVoice = z.infer<typeof voiceModelVoiceSchema>;
export type VoiceTranscriptionLanguage = z.infer<typeof voiceTranscriptionLanguageSchema>;
export type VoiceTranscriptionDelay = z.infer<typeof voiceTranscriptionDelaySchema>;
export type VoiceTranscriptionSettings = z.infer<typeof voiceTranscriptionSettingsSchema>;
export type VoiceTranscriptionRequestFields = z.infer<typeof voiceTranscriptionRequestFieldsSchema>;
export type VoiceTranscriptionResponse = z.infer<typeof voiceTranscriptionResponseSchema>;
export type OpenAiModelsResponse = z.infer<typeof openAiModelsResponseSchema>;
export type LiveAudioProviderId = z.infer<typeof liveAudioProviderIdSchema>;

export type VoiceRealtimeSessionRequest = z.input<typeof voiceRealtimeSessionRequestSchema>;
export type VoiceRealtimeSessionResponse = z.infer<typeof voiceRealtimeSessionResponseSchema>;
export type VoiceRealtimeHistoryItem = z.infer<typeof voiceRealtimeHistoryItemSchema>;
export type VoiceRealtimeHistoryResponse = z.infer<typeof voiceRealtimeHistoryResponseSchema>;
export type VoiceRealtimeDelegateRequest = z.infer<typeof voiceRealtimeDelegateRequestSchema>;
export type VoiceRealtimeDelegateResponse = z.infer<typeof voiceRealtimeDelegateResponseSchema>;
export type CreateProviderInput = z.infer<typeof createProviderInputSchema>;
export type UpdateProviderInput = z.infer<typeof updateProviderInputSchema>;
export type ProviderValidationResult = z.infer<typeof providerValidationResultSchema>;
export type CodexAppServerStatus = z.infer<typeof codexAppServerStatusSchema>;
export type CodexAppServerHandshakeCheck = z.infer<typeof codexAppServerHandshakeCheckSchema>;
export type CodexAppServerTurnSmokeInput = z.infer<typeof codexAppServerTurnSmokeInputSchema>;
export type CodexAppServerTurnSmokeResult = z.infer<typeof codexAppServerTurnSmokeResultSchema>;
export type CodexAppServerTurnSmokeCheck = z.infer<typeof codexAppServerTurnSmokeCheckSchema>;
export type CodexHistoryItem = z.infer<typeof codexHistoryItemSchema>;
export type CliTaskHistoryItem = z.infer<typeof cliTaskHistoryItemSchema>;
export type CliTaskHistoryResponse = z.infer<typeof cliTaskHistoryResponseSchema>;
export type AgentSessionHistoryItem = z.infer<typeof agentSessionHistoryItemSchema>;
export type AgentSessionHistoryResponse = z.infer<typeof agentSessionHistoryResponseSchema>;
export type CodexHistoryResponse = z.infer<typeof codexHistoryResponseSchema>;
export type CodexThreadPresentation = z.infer<typeof codexThreadPresentationSchema>;
export type CodexThreadItem = z.infer<typeof codexThreadItemSchema>;
export type CodexThreadResponse = z.infer<typeof codexThreadResponseSchema>;
export type CodexEnvironment = z.infer<typeof codexEnvironmentSchema>;
export type CodexUsageAccount = z.infer<typeof codexUsageAccountSchema>;
export type CodexUsageAccountList = z.infer<typeof codexUsageAccountListSchema>;
export type AntigravityUsageGroup = z.infer<typeof antigravityUsageGroupSchema>;
export type AntigravityUsageAccount = z.infer<typeof antigravityUsageAccountSchema>;
export type AntigravityUsageAccountList = z.infer<typeof antigravityUsageAccountListSchema>;
export type ClaudeUsageAccount = z.infer<typeof claudeUsageAccountSchema>;
export type ClaudeGatewayPoolAccount = z.infer<typeof claudeGatewayPoolAccountSchema>;
export type ClaudeUsageAccountList = z.infer<typeof claudeUsageAccountListSchema>;
export type ApiProviderAccount = z.infer<typeof apiProviderAccountSchema>;
export type ApiProviderAccountList = z.infer<typeof apiProviderAccountListSchema>;
export type CodexResetCreditAvailabilityAccount = z.infer<typeof codexResetCreditAvailabilityAccountSchema>;
export type CodexResetCreditAvailability = z.infer<typeof codexResetCreditAvailabilitySchema>;
export type CodexResetCreditRedemptionInput = z.infer<typeof codexResetCreditRedemptionInputSchema>;
export type CodexResetCreditRedemptionOutcome = z.infer<typeof codexResetCreditRedemptionOutcomeSchema>;
export type CodexResetCreditRedemptionResponse = z.infer<typeof codexResetCreditRedemptionResponseSchema>;
export type CliSessionDetail = z.infer<typeof cliSessionDetailSchema>;
export type CliSessionStats = z.infer<typeof cliSessionStatsSchema>;
export type CliSessionReapResponse = z.infer<typeof cliSessionReapResponseSchema>;
export type HostMemorySummary = z.infer<typeof hostMemorySummarySchema>;
export type HostMemoryDetails = z.infer<typeof hostMemoryDetailsSchema>;
export type ToolbarModelStatsModel = z.infer<typeof toolbarModelStatsModelSchema>;
export type ToolbarModelStats = z.infer<typeof toolbarModelStatsSchema>;
export type SystemAnalyticsRange = z.infer<typeof systemAnalyticsRangeSchema>;
export type SystemAnalyticsCoverage = z.infer<typeof systemAnalyticsCoverageSchema>;
export type SystemAnalyticsBackfill = z.infer<typeof systemAnalyticsBackfillSchema>;
export type SystemAnalyticsModel = z.infer<typeof systemAnalyticsModelSchema>;
export type SystemAnalyticsProvider = z.infer<typeof systemAnalyticsProviderSchema>;
export type SystemAnalyticsModelsResponse = z.infer<typeof systemAnalyticsModelsResponseSchema>;
export type SystemAnalyticsTokenRoute = z.infer<typeof systemAnalyticsTokenRouteSchema>;
export type SystemAnalyticsTokenTotals = z.infer<typeof systemAnalyticsTokenTotalsSchema>;
export type SystemAnalyticsTokenAccount = z.infer<typeof systemAnalyticsTokenAccountSchema>;
export type SystemAnalyticsSeriesPoint = z.infer<typeof systemAnalyticsSeriesPointSchema>;
export type SystemAnalyticsSeries = z.infer<typeof systemAnalyticsSeriesSchema>;
export type SystemAnalyticsResourceEntity = z.infer<typeof systemAnalyticsResourceEntitySchema>;
export type SystemAnalyticsResourcesResponse = z.infer<typeof systemAnalyticsResourcesResponseSchema>;
export type SystemAnalyticsProcess = z.infer<typeof systemAnalyticsProcessSchema>;
export type SystemAnalyticsProcessesResponse = z.infer<typeof systemAnalyticsProcessesResponseSchema>;
export type SystemAnalyticsCliSession = z.infer<typeof systemAnalyticsCliSessionSchema>;
export type SystemAnalyticsCliSessionsResponse = z.infer<typeof systemAnalyticsCliSessionsResponseSchema>;
export type SystemAnalyticsInstall = z.infer<typeof systemAnalyticsInstallSchema>;
export type SystemAnalyticsInstallsResponse = z.infer<typeof systemAnalyticsInstallsResponseSchema>;
export type SystemAnalyticsOverviewResponse = z.infer<typeof systemAnalyticsOverviewResponseSchema>;
export type OpencodeBenchNetworkStatus = z.infer<typeof opencodeBenchNetworkStatusSchema>;
export type OpencodeBenchModel = z.infer<typeof opencodeBenchModelSchema>;
export type OpencodeBenchResponse = z.infer<typeof opencodeBenchResponseSchema>;
export type MemoryReclaimResponse = z.infer<typeof memoryReclaimResponseSchema>;
export type ProviderSwitchTarget = z.infer<typeof providerSwitchTargetSchema>;
export type ProviderSwitchTargets = z.infer<typeof providerSwitchTargetsSchema>;
export type ProviderSwitchRequest = z.infer<typeof providerSwitchRequestSchema>;
export type ProviderSwitchResponse = z.infer<typeof providerSwitchResponseSchema>;
export type CodexLbSpeedTier = z.infer<typeof codexLbSpeedTierSchema>;
export type CodexLbSpeedDefaultUpdateRequest = z.infer<typeof codexLbSpeedDefaultUpdateRequestSchema>;
export type CodexLbSpeedDefaultsResponse = z.infer<typeof codexLbSpeedDefaultsResponseSchema>;
export type CodexHistoryPurgePreviewRequest = z.infer<typeof codexHistoryPurgePreviewRequestSchema>;
export type CodexHistoryPurgePreviewResponse = z.infer<typeof codexHistoryPurgePreviewResponseSchema>;
export type CodexHistoryPurgeExecuteRequest = z.infer<typeof codexHistoryPurgeExecuteRequestSchema>;
export type CodexHistoryPurgeResponse = z.infer<typeof codexHistoryPurgeResponseSchema>;
export type CliSessionCleanupCliId = z.infer<typeof cliSessionCleanupCliIdSchema>;
export type CliSessionCleanupStore = z.infer<typeof cliSessionCleanupStoreSchema>;
export type CliSessionCleanupCodexPreview = z.infer<typeof cliSessionCleanupCodexPreviewSchema>;
export type CliSessionCleanupCodexCleaned = z.infer<typeof cliSessionCleanupCodexCleanedSchema>;
export type CliSessionCleanupCounts = z.infer<typeof cliSessionCleanupPreviewResponseSchema>["counts"];
export type CliSessionCleanupPreviewRequest = z.infer<typeof cliSessionCleanupPreviewRequestSchema>;
export type CliSessionCleanupPreviewResponse = z.infer<typeof cliSessionCleanupPreviewResponseSchema>;
export type CliSessionCleanupExecuteRequest = z.infer<typeof cliSessionCleanupExecuteRequestSchema>;
export type CliSessionCleanupResponse = z.infer<typeof cliSessionCleanupResponseSchema>;
export type Model = z.infer<typeof modelSchema>;
export type Event = z.infer<typeof eventSchema>;
export type AuditEvent = z.infer<typeof auditEventSchema>;
export type CreateAuditEventInput = z.infer<typeof createAuditEventInputSchema>;
export type Capability = z.infer<typeof capabilitySchema>;
export type ObservabilityDurationSummary = z.infer<typeof observabilityDurationSummarySchema>;
export type ObservabilityEndpointMetric = z.infer<typeof observabilityEndpointMetricSchema>;
export type ObservabilitySnapshot = z.infer<typeof observabilitySnapshotSchema>;
export type WorkerReadinessStatus = z.infer<typeof workerReadinessStatusSchema>;
export type WorkerReadiness = z.infer<typeof workerReadinessSchema>;
export type StorageReadinessStatus = z.infer<typeof storageReadinessStatusSchema>;
export type StorageReadinessMount = z.infer<typeof storageReadinessMountSchema>;
export type StorageReadiness = z.infer<typeof storageReadinessSchema>;
export type McpRiskLevel = z.infer<typeof mcpRiskLevelSchema>;
export type McpTransport = z.infer<typeof mcpTransportSchema>;
export type McpApprovalMode = z.infer<typeof mcpApprovalModeSchema>;
export type McpServerConfig = z.infer<typeof mcpServerConfigSchema>;
export type McpGatewayStatus = z.infer<typeof mcpGatewayStatusSchema>;
export type McpServer = z.infer<typeof mcpServerSchema>;
export type McpTool = z.infer<typeof mcpToolSchema>;
export type SpaceCapabilitySnapshot = z.infer<typeof spaceCapabilitySnapshotSchema>;
export type SpaceCapabilitySource = z.infer<typeof spaceCapabilitySourceSchema>;
export type SpaceCapabilityMcpServer = z.infer<typeof spaceCapabilityMcpServerSchema>;
export type SpaceCapabilitySkill = z.infer<typeof spaceCapabilitySkillSchema>;
export type SpaceCapabilityMemory = z.infer<typeof spaceCapabilityMemorySchema>;
export type SpaceCapabilityVsCodeExtension = z.infer<typeof spaceCapabilityVsCodeExtensionSchema>;
export type SpaceCapabilityCliRuntime = z.infer<typeof spaceCapabilityCliRuntimeSchema>;
export type SpaceCapabilityCodexLbRoute = z.infer<typeof spaceCapabilityCodexLbRouteSchema>;
export type SpaceCapabilityGate = z.infer<typeof spaceCapabilityGateSchema>;
export type PaneCapabilityExecution = z.infer<typeof paneCapabilityExecutionSchema>;
export type PaneCapabilityItem = z.infer<typeof paneCapabilityItemSchema>;
export type PaneCapabilityGroup = z.infer<typeof paneCapabilityGroupSchema>;
export type PaneCapabilityMatrix = z.infer<typeof paneCapabilityMatrixSchema>;
export type McpDiscoverySmokeResult = z.infer<typeof mcpDiscoverySmokeResultSchema>;
export type McpDiscoverySmokeCheck = z.infer<typeof mcpDiscoverySmokeCheckSchema>;
export type McpToolPolicyDecision = z.infer<typeof mcpToolPolicyDecisionSchema>;
export type CreateMcpToolExecutionInput = z.infer<typeof createMcpToolExecutionInputSchema>;
export type McpToolExecutionResult = z.infer<typeof mcpToolExecutionResultSchema>;
export type SpaceAgentMcpActionEnvelope = z.infer<typeof spaceAgentMcpActionEnvelopeSchema>;
export type SpaceAgentMcpActionBridgeRequest = z.infer<typeof spaceAgentMcpActionBridgeRequestSchema>;
export type SpaceAgentMcpActionBridgeResponse = z.infer<typeof spaceAgentMcpActionBridgeResponseSchema>;
export type WorkflowRun = z.infer<typeof workflowRunSchema>;
export type Turn = z.infer<typeof turnSchema>;
export type TurnRuntime = z.infer<typeof turnRuntimeSchema>;
export type Artifact = z.infer<typeof artifactSchema>;
export type ArtifactCollection = z.infer<typeof artifactCollectionSchema>;
export type DeleteRoomMediaResponse = z.infer<typeof deleteRoomMediaResponseSchema>;
export type DeleteRoomAgentFilesResponse = z.infer<typeof deleteRoomAgentFilesResponseSchema>;
export type CreateArtifactInput = z.infer<typeof createArtifactInputSchema>;
export type ListArtifactsQuery = z.infer<typeof listArtifactsQuerySchema>;
export type UpdateArtifactRetentionInput = z.infer<typeof updateArtifactRetentionInputSchema>;
export type CreateTurnInput = z.infer<typeof createTurnInputSchema>;
export type ListTurnsQuery = z.infer<typeof listTurnsQuerySchema>;
export type TurnStartResult = z.infer<typeof turnStartResultSchema>;
export type DummyTurnInput = z.infer<typeof dummyTurnInputSchema>;
export type RoomAgentSupervisorQueueItem = z.infer<typeof roomAgentSupervisorQueueItemSchema>;
export type RoomAgentSupervisorInput = z.infer<typeof roomAgentSupervisorInputSchema>;
export type RoomAgentSupervisorStopSignal = z.infer<typeof roomAgentSupervisorStopSignalSchema>;
export type DummyTurnResult = z.infer<typeof dummyTurnResultSchema>;
export type TurnWorkflowResult = z.infer<typeof turnWorkflowResultSchema>;
export type RoomAgentTurnOutcome = z.infer<typeof roomAgentTurnOutcomeSchema>;
export type MemoryEntry = z.infer<typeof memoryEntrySchema>;
export type MemoryScope = z.infer<typeof memoryScopeSchema>;
export type MemorySearchMode = z.infer<typeof memorySearchModeSchema>;
export type MemorySearchStatus = z.infer<typeof memorySearchStatusSchema>;
export type SpaceAgentMemoryActionEnvelope = z.infer<typeof spaceAgentMemoryActionEnvelopeSchema>;
export type SpaceMemoryToolId = z.infer<typeof spaceMemoryToolIdSchema>;
export type SpaceAgentClipboardActionEnvelope = z.infer<typeof spaceAgentClipboardActionEnvelopeSchema>;
export type SpaceClipboardToolId = z.infer<typeof spaceClipboardToolIdSchema>;
export type SpaceAgentTaskActionEnvelope = z.infer<typeof spaceAgentTaskActionEnvelopeSchema>;
export type SpaceTaskToolId = z.infer<typeof spaceTaskToolIdSchema>;
export type MemoryEmbeddingSmokeCode = z.infer<typeof memoryEmbeddingSmokeCodeSchema>;
export type MemoryEmbeddingSmokeResult = z.infer<typeof memoryEmbeddingSmokeResultSchema>;
export type MemoryEmbeddingSmokeCheck = z.infer<typeof memoryEmbeddingSmokeCheckSchema>;
export type MemoryVectorReadinessCode = z.infer<typeof memoryVectorReadinessCodeSchema>;
export type MemoryVectorReadiness = z.infer<typeof memoryVectorReadinessSchema>;
export type MemoryGraphNodeType = z.infer<typeof memoryGraphNodeTypeSchema>;
export type MemoryGraphEdgeType = z.infer<typeof memoryGraphEdgeTypeSchema>;
export type MemoryGraphTopicOrigin = z.infer<typeof memoryGraphTopicOriginSchema>;
export type MemoryGraphEdgeOrigin = z.infer<typeof memoryGraphEdgeOriginSchema>;
export type MemoryGraphTopicAssignment = z.infer<typeof memoryGraphTopicAssignmentSchema>;
export type MemoryLifecycleStatus = z.infer<typeof memoryLifecycleStatusSchema>;
export type MemoryIssueType = z.infer<typeof memoryIssueTypeSchema>;
export type MemoryIssueSeverity = z.infer<typeof memoryIssueSeveritySchema>;
export type MemoryIssueStatus = z.infer<typeof memoryIssueStatusSchema>;
export type MemoryGraphRecord = z.infer<typeof memoryGraphRecordSchema>;
export type MemoryGraphNode = z.infer<typeof memoryGraphNodeSchema>;
export type MemoryGraphEdge = z.infer<typeof memoryGraphEdgeSchema>;
export type MemoryGraphIssue = z.infer<typeof memoryGraphIssueSchema>;
export type MemoryGraphSummary = z.infer<typeof memoryGraphSummarySchema>;
export type MemoryGraphMonth = z.infer<typeof memoryGraphMonthSchema>;
export type MemoryGraphPayload = z.infer<typeof memoryGraphPayloadSchema>;
export type MemoryGraphOverviewPayload = z.infer<typeof memoryGraphOverviewPayloadSchema>;
export type MemoryGraphSnapshot = z.infer<typeof memoryGraphSnapshotSchema>;
export type MemoryGraphNodeDetail = z.infer<typeof memoryGraphNodeDetailSchema>;
export type ListMemoryGraphQuery = z.infer<typeof listMemoryGraphQuerySchema>;
export type ListMemoryGraphOverviewQuery = z.infer<typeof listMemoryGraphOverviewQuerySchema>;
export type MemoryCalendarQuery = z.infer<typeof memoryCalendarQuerySchema>;
export type MemoryCalendarRecord = z.infer<typeof memoryCalendarRecordSchema>;
export type MemoryCalendarResponse = z.infer<typeof memoryCalendarResponseSchema>;
export type ListMemoryIssuesQuery = z.infer<typeof listMemoryIssuesQuerySchema>;
export type PatchMemoryIssueInput = z.infer<typeof patchMemoryIssueInputSchema>;
export type MemoryCacheLinkSource = z.infer<typeof memoryCacheLinkSourceSchema>;
export type MemoryCacheLink = z.infer<typeof memoryCacheLinkSchema>;
export type LinkMemoryCacheInput = z.infer<typeof linkMemoryCacheInputSchema>;
export type ListMemoryCacheLinksQuery = z.infer<typeof listMemoryCacheLinksQuerySchema>;
export type MemoryIssueState = z.infer<typeof memoryIssueStateSchema>;
export type UpsertMemoryIssueStateInput = z.infer<typeof upsertMemoryIssueStateInputSchema>;
export type ListMemoryIssueStatesQuery = z.infer<typeof listMemoryIssueStatesQuerySchema>;
export type MemoryConsolidationMode = z.infer<typeof memoryConsolidationModeSchema>;
export type MemoryConsolidationTrigger = z.infer<typeof memoryConsolidationTriggerSchema>;
export type MemoryConsolidationStatus = z.infer<typeof memoryConsolidationStatusSchema>;
export type CreateMemoryConsolidationInput = z.infer<typeof createMemoryConsolidationInputSchema>;
export type MemoryConsolidationRun = z.infer<typeof memoryConsolidationRunSchema>;
export type CreateMemoryConsolidationRunInput = z.infer<typeof createMemoryConsolidationRunInputSchema>;
export type UpdateMemoryConsolidationRunInput = z.infer<typeof updateMemoryConsolidationRunInputSchema>;
export type MemoryConsolidationFinding = z.infer<typeof memoryConsolidationFindingSchema>;
export type CreateMemoryConsolidationFindingInput = z.infer<typeof createMemoryConsolidationFindingInputSchema>;
export type UpdateMemoryConsolidationFindingInput = z.infer<typeof updateMemoryConsolidationFindingInputSchema>;
export type MemoryConsolidationOperationKind = z.infer<typeof memoryConsolidationOperationKindSchema>;
export type MemoryConsolidationOperationStatus = z.infer<typeof memoryConsolidationOperationStatusSchema>;
export type MemoryConsolidationOperation = z.infer<typeof memoryConsolidationOperationSchema>;
export type CreateMemoryConsolidationOperationInput = z.infer<typeof createMemoryConsolidationOperationInputSchema>;
export type UpdateMemoryConsolidationOperationInput = z.infer<typeof updateMemoryConsolidationOperationInputSchema>;
export type MemoryConsolidationSchedule = z.infer<typeof memoryConsolidationScheduleSchema>;
export type MemoryConsolidationCommandResponse = z.infer<typeof memoryConsolidationCommandResponseSchema>;
export type MemoryConsolidationDetail = z.infer<typeof memoryConsolidationDetailSchema>;
export type MemoryConsolidationWorkflowInput = z.infer<typeof memoryConsolidationWorkflowInputSchema>;
export type MemoryAiAuditSuggestion = z.infer<typeof memoryAiAuditSuggestionSchema>;
export type MemoryAiAuditResponse = z.infer<typeof memoryAiAuditResponseSchema>;
export type MemoryAiAuditResult = z.infer<typeof memoryAiAuditResultSchema>;
export type MemoryCommandIdempotency = z.infer<typeof memoryCommandIdempotencySchema>;
export type ClaimMemoryCommandInput = z.infer<typeof claimMemoryCommandInputSchema>;
export type MemoryCommandClaim = z.infer<typeof memoryCommandClaimSchema>;
export type MemoryChangeKind = z.infer<typeof memoryChangeKindSchema>;
export type MemoryChangeStatus = z.infer<typeof memoryChangeStatusSchema>;
export type MemoryChangeSet = z.infer<typeof memoryChangeSetSchema>;
export type MemoryChangeSetSummary = z.infer<typeof memoryChangeSetSummarySchema>;
export type CreateMemoryChangeSetInput = z.infer<typeof createMemoryChangeSetInputSchema>;
export type CreateMemoryNodeChangeSetInput = z.infer<typeof createMemoryNodeChangeSetInputSchema>;
export type CreateMemoryRollbackInput = z.infer<typeof createMemoryRollbackInputSchema>;
export type MemoryChangeSetCommandInput = z.infer<typeof memoryChangeSetCommandInputSchema>;
export type UpdateMemoryChangeSetInput = z.infer<typeof updateMemoryChangeSetInputSchema>;
export type ListMemoryChangeSetsQuery = z.infer<typeof listMemoryChangeSetsQuerySchema>;
export type MemoryMaintenanceInput = z.infer<typeof memoryMaintenanceInputSchema>;
export type MemoryMaintenanceResult = z.infer<typeof memoryMaintenanceResultSchema>;
export type MemoryMutationJournalPhase = z.infer<typeof memoryMutationJournalPhaseSchema>;
export type MemoryMutationJournal = z.infer<typeof memoryMutationJournalSchema>;
export type MemoryMutationExecutionResult = z.infer<typeof memoryMutationExecutionResultSchema>;
export type MemoryMutationRecoveryResult = z.infer<typeof memoryMutationRecoveryResultSchema>;
export type MemoryMutationWorkflowInput = z.infer<typeof memoryMutationWorkflowInputSchema>;
export type MemoryMutationWorkflowResult = z.infer<typeof memoryMutationWorkflowResultSchema>;
export type CreateMemoryEntryInput = z.infer<typeof createMemoryEntryInputSchema>;
export type ListMemoryQuery = Omit<z.infer<typeof listMemoryQuerySchema>, "searchMode"> & { searchMode?: MemorySearchMode };
export type Skill = z.infer<typeof skillSchema>;
export type CreateSkillProposalInput = z.infer<typeof createSkillProposalInputSchema>;
export type SpaceSkillToolId = z.infer<typeof spaceSkillToolIdSchema>;
export type SpaceAgentSkillActionEnvelope = z.infer<typeof spaceAgentSkillActionEnvelopeSchema>;
export type SpaceAgentSkillActionBridgeRequest = z.infer<typeof spaceAgentSkillActionBridgeRequestSchema>;
export type SpaceAgentSkillActionBridgeResponse = z.infer<typeof spaceAgentSkillActionBridgeResponseSchema>;
export type ImportSourceKind = z.infer<typeof importSourceKindSchema>;
export type ImportTargetKind = z.infer<typeof importTargetKindSchema>;
export type ImportCandidateStatus = z.infer<typeof importCandidateStatusSchema>;
export type ImportCandidate = z.infer<typeof importCandidateSchema>;
export type CreateImportCandidateInput = z.infer<typeof createImportCandidateInputSchema>;
export type ImportCandidateDecisionInput = z.infer<typeof importCandidateDecisionInputSchema>;
export type ListImportCandidatesQuery = z.infer<typeof listImportCandidatesQuerySchema>;
export type ImportCandidateDecisionResult = z.infer<typeof importCandidateDecisionResultSchema>;
export type BrowserSession = z.infer<typeof browserSessionSchema>;
export type BrowserEvidenceViewport = z.infer<typeof browserEvidenceViewportSchema>;
export type CreateBrowserEvidenceInput = z.infer<typeof createBrowserEvidenceInputSchema>;
export type BrowserEvidenceCapture = z.infer<typeof browserEvidenceCaptureSchema>;
export type ReviewDecision = z.infer<typeof reviewDecisionSchema>;
export type CreateReviewDecisionInput = z.infer<typeof createReviewDecisionInputSchema>;
export type ListReviewDecisionsQuery = z.infer<typeof listReviewDecisionsQuerySchema>;
export type ReviewCheckStatus = z.infer<typeof reviewCheckStatusSchema>;
export type ReviewDiffStatus = z.infer<typeof reviewDiffStatusSchema>;
export type ReviewCheck = z.infer<typeof reviewCheckSchema>;
export type CreateReviewCheckInput = z.infer<typeof createReviewCheckInputSchema>;
export type ListReviewChecksQuery = z.infer<typeof listReviewChecksQuerySchema>;
export type ReviewDiffSummary = z.infer<typeof reviewDiffSummarySchema>;
export type CreateReviewDiffSummaryInput = z.infer<typeof createReviewDiffSummaryInputSchema>;
export type ListReviewDiffSummariesQuery = z.infer<typeof listReviewDiffSummariesQuerySchema>;
export type ReviewRoomState = z.infer<typeof reviewRoomStateSchema>;
export type LaunchReadinessRequirementStatus = z.infer<typeof launchReadinessRequirementStatusSchema>;
export type LaunchReadinessBlockerSeverity = z.infer<typeof launchReadinessBlockerSeveritySchema>;
export type LaunchReadinessEvidence = z.infer<typeof launchReadinessEvidenceSchema>;
export type LaunchReadinessRequirement = z.infer<typeof launchReadinessRequirementSchema>;
export type LaunchReadiness = z.infer<typeof launchReadinessSchema>;
export type SwarmTaskRole = z.infer<typeof swarmTaskRoleSchema>;
export type SwarmTaskStatus = z.infer<typeof swarmTaskStatusSchema>;
export type SwarmLockStatus = z.infer<typeof swarmLockStatusSchema>;
export type SwarmReconcileDecision = z.infer<typeof swarmReconcileDecisionSchema>;
export type SwarmExecutionStatus = z.infer<typeof swarmExecutionStatusSchema>;
export type SwarmTask = z.infer<typeof swarmTaskSchema>;
export type CreateSwarmTaskInput = z.infer<typeof createSwarmTaskInputSchema>;
export type UpdateSwarmTaskInput = z.infer<typeof updateSwarmTaskInputSchema>;
export type RunSwarmTaskInput = z.infer<typeof runSwarmTaskInputSchema>;
export type RunSwarmTaskResponse = z.infer<typeof runSwarmTaskResponseSchema>;
export type ListSwarmTasksQuery = z.infer<typeof listSwarmTasksQuerySchema>;
export type SwarmLock = z.infer<typeof swarmLockSchema>;
export type ClaimSwarmLockInput = z.infer<typeof claimSwarmLockInputSchema>;
export type ReleaseSwarmLockInput = z.infer<typeof releaseSwarmLockInputSchema>;
export type SwarmMessage = z.infer<typeof swarmMessageSchema>;
export type PostSwarmMessageInput = z.infer<typeof postSwarmMessageInputSchema>;
export type SwarmReconcile = z.infer<typeof swarmReconcileSchema>;
export type CreateSwarmReconcileInput = z.infer<typeof createSwarmReconcileInputSchema>;
export type SwarmState = z.infer<typeof swarmStateSchema>;
export type SharedTaskSource = z.infer<typeof sharedTaskSourceSchema>;
export type CodexGoalStatus = z.infer<typeof codexGoalStatusSchema>;
export type SpaceSwarmSharedTask = z.infer<typeof spaceSwarmSharedTaskSchema>;
export type CodexGoalSharedTask = z.infer<typeof codexGoalSharedTaskSchema>;
export type SharedTask = z.infer<typeof sharedTaskSchema>;
export type ListSharedTasksQuery = z.infer<typeof listSharedTasksQuerySchema>;
export type UpdateCodexGoalTaskInput = z.infer<typeof updateCodexGoalTaskInputSchema>;
export type AuthUser = z.infer<typeof authUserSchema>;
export type AdminUserItem = z.infer<typeof adminUserItemSchema>;
export type UserInvite = z.infer<typeof userInviteSchema>;
export type UserInviteRole = z.infer<typeof userInviteRoleSchema>;
export type RoomShare = z.infer<typeof roomShareSchema>;
export type RoomSharePermission = z.infer<typeof roomSharePermissionSchema>;
export type RoomShareListResponse = z.infer<typeof roomShareListResponseSchema>;
export type AdminUserListResponse = z.infer<typeof adminUserListResponseSchema>;
export type UpdateUserRoleInput = z.infer<typeof updateUserRoleInputSchema>;
export type AuthMe = z.infer<typeof authMeSchema>;
export type DateTimeSettings = z.infer<typeof dateTimeSettingsSchema>;
export type VoiceComposerSettings = z.infer<typeof voiceComposerSettingsSchema>;
export type KeyboardAutocorrectSettings = z.infer<typeof keyboardAutocorrectSettingsSchema>;
export type LivePaneSettings = z.infer<typeof livePaneSettingsSchema>;
export type PromptVariable = z.infer<typeof promptVariableSchema>;
export type UserSettings = z.infer<typeof userSettingsSchema>;
export type UpdateUserSettingsInput = z.infer<typeof updateUserSettingsInputSchema>;
export type LoginInput = z.infer<typeof loginInputSchema>;
export type SetupStatus = z.infer<typeof setupStatusSchema>;
export type SetupClaimInput = z.infer<typeof setupClaimInputSchema>;
export type SetupClaimResponse = z.infer<typeof setupClaimResponseSchema>;
export type SetupConnectionState = z.infer<typeof setupConnectionStateSchema>;
export type SetupConnectionFunctionalState = z.infer<typeof setupConnectionFunctionalStateSchema>;
export type SetupConnectionLiveVerificationState = z.infer<typeof setupConnectionLiveVerificationStateSchema>;
export type SetupConnectionAction = z.infer<typeof setupConnectionActionSchema>;
export type SetupConnection = z.infer<typeof setupConnectionSchema>;
export type SetupOnboarding = z.infer<typeof setupOnboardingSchema>;
export type SetupOverviewSummary = z.infer<typeof setupOverviewSummarySchema>;
export type SetupOverview = z.infer<typeof setupOverviewSchema>;
export type SetupConnectionCheckStage = z.infer<typeof setupConnectionCheckStageSchema>;
export type SetupConnectionCheckRunStatus = z.infer<typeof setupConnectionCheckRunStatusSchema>;
export type SetupConnectionCheckRunScope = z.infer<typeof setupConnectionCheckRunScopeSchema>;
export type SetupConnectionCheckRun = z.infer<typeof setupConnectionCheckRunSchema>;
export type SetupConnectionCheckEvent = z.infer<typeof setupConnectionCheckEventSchema>;
export type SetupConnectionCheckReplay = z.infer<typeof setupConnectionCheckReplaySchema>;
export type SetupStarterRoomResponse = z.infer<typeof setupStarterRoomResponseSchema>;
export type UserLinkOpenMode = z.infer<typeof userLinkOpenModeSchema>;
export type UserLink = z.infer<typeof userLinkSchema>;
export type UserLinkCategory = z.infer<typeof userLinkCategorySchema>;
export type CreateUserLinkRequest = z.infer<typeof createUserLinkRequestSchema>;
export type UpdateUserLinkRequest = z.infer<typeof updateUserLinkRequestSchema>;
export type ListUserLinksQuery = z.infer<typeof listUserLinksQuerySchema>;
export type UserLinkListResponse = z.infer<typeof userLinkListResponseSchema>;
export type InspectUserLinkResponse = z.infer<typeof inspectUserLinkResponseSchema>;
export type TelegramConnectionStatus = z.infer<typeof telegramConnectionStatusSchema>;
export type TelegramIntegrationStatus = z.infer<typeof telegramIntegrationStatusSchema>;
export type CreateTelegramPairingInput = z.infer<typeof createTelegramPairingInputSchema>;
export type TelegramPairingResponse = z.infer<typeof telegramPairingResponseSchema>;
export type UpdateTelegramIntegrationInput = z.infer<typeof updateTelegramIntegrationInputSchema>;

// --- Shared Chat (εμπνευσμένο από Buzz #1: χρήστης + όλα τα AI σε ένα δωμάτιο) ---
export const sharedChatSenderTypeSchema = z.enum(["user", "agent", "system"]);
export const sharedChatMessageKindSchema = z.enum(["message", "reaction", "system"]);
export const sharedChatMessageContentMaxCharacters = 20_000;
export const sharedChatSenderLabelMaxCharacters = 160;
export const sharedChatListDefaultLimit = 100;
export const sharedChatListMaxLimit = 200;

const nonBlankChatText = (maxCharacters: number) => nonBlankText("Shared chat text", maxCharacters);

export const sharedChatMessageSchema = z
  .object({
    id: idSchema,
    senderType: sharedChatSenderTypeSchema,
    senderId: idSchema.nullable(),
    senderLabel: z.string().min(1).max(sharedChatSenderLabelMaxCharacters),
    roomId: idSchema.nullable(),
    kind: sharedChatMessageKindSchema,
    content: z.string().min(1).max(sharedChatMessageContentMaxCharacters),
    replyToId: idSchema.nullable(),
    metadata: z.record(z.string(), z.unknown()).default({}),
    createdAt: isoDateTimeSchema
  })
  .strict();

export const sendSharedChatMessageInputSchema = z
  .object({
    senderType: sharedChatSenderTypeSchema.optional(),
    senderId: idSchema.nullable().optional(),
    senderLabel: z.string().trim().min(1).max(sharedChatSenderLabelMaxCharacters).optional(),
    roomId: idSchema.nullable().optional(),
    kind: sharedChatMessageKindSchema.default("message"),
    content: nonBlankChatText(sharedChatMessageContentMaxCharacters),
    replyToId: idSchema.nullable().optional(),
    metadata: z.record(z.string(), z.unknown()).default({})
  })
  .strict();

export const listSharedChatMessagesQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(sharedChatListMaxLimit).default(sharedChatListDefaultLimit),
    before: idSchema.optional(),
    senderType: sharedChatSenderTypeSchema.optional(),
    roomId: idSchema.optional()
  })
  .strict();

export const sharedChatMessageListResponseSchema = z
  .object({
    data: z.array(sharedChatMessageSchema),
    nextCursor: idSchema.nullable()
  })
  .strict();

export const sharedChatLiveWebSocketMessageSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("message"),
      message: sharedChatMessageSchema
    })
    .strict(),
  z
    .object({
      type: z.literal("pong")
    })
    .strict(),
  z
    .object({
      type: z.literal("clear")
    })
    .strict()
]);

export const spaceSharedChatToolIdSchema = z.enum(["chat:send", "chat:read", "chat:react"]);

export const spaceAgentChatSendActionSchema = z.object({
  type: z.literal("send"),
  content: nonBlankChatText(sharedChatMessageContentMaxCharacters),
  roomId: idSchema.nullable().optional(),
  replyToId: idSchema.nullable().optional()
});

export const spaceAgentChatReadActionSchema = z.object({
  type: z.literal("read"),
  limit: z.number().int().min(1).max(sharedChatListMaxLimit).default(20),
  before: idSchema.optional(),
  senderType: sharedChatSenderTypeSchema.optional()
});

export const spaceAgentChatReactActionSchema = z.object({
  type: z.literal("react"),
  messageId: idSchema,
  emoji: z.string().trim().min(1).max(16)
});

export const spaceAgentChatActionInputSchema = z.discriminatedUnion("type", [
  spaceAgentChatSendActionSchema,
  spaceAgentChatReadActionSchema,
  spaceAgentChatReactActionSchema
]);

function expectedChatToolIdForAction(
  type: z.infer<typeof spaceAgentChatActionInputSchema>["type"]
): z.infer<typeof spaceSharedChatToolIdSchema> {
  switch (type) {
    case "send":
      return "chat:send";
    case "read":
      return "chat:read";
    case "react":
      return "chat:react";
  }
}

export const spaceAgentChatActionRequestSchema = z
  .object({
    toolId: spaceSharedChatToolIdSchema,
    action: spaceAgentChatActionInputSchema
  })
  .superRefine(toolIdMatchesAction("shared chat", expectedChatToolIdForAction));

export const spaceAgentChatActionEnvelopeSchema = z.object({
  version: z.literal(1),
  actions: z.array(spaceAgentChatActionRequestSchema).min(1).max(3)
});

// --- Audit chain (εμπνευσμένο από Buzz #2: αδιάβλητο ημερολόγιο με αλυσίδα hash) ---
export const auditChainHashLength = 64;

const auditChainHexHashSchema = z
  .string()
  .length(auditChainHashLength)
  .regex(/^[0-9a-f]{64}$/);

export const auditChainEntrySchema = z
  .object({
    seq: z.number().int().nonnegative(),
    action: z.string().min(1).max(128),
    actor: z.string().min(1).max(128),
    targetType: z.string().max(128).default(""),
    targetId: idSchema.nullable(),
    metadata: z.record(z.string(), z.unknown()).default({}),
    prevHash: auditChainHexHashSchema,
    chainHash: auditChainHexHashSchema,
    createdAt: isoDateTimeSchema
  })
  .strict();

export const listAuditChainQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(200).default(100),
    beforeSeq: z.coerce.number().int().positive().optional()
  })
  .strict();

export const auditChainListResponseSchema = z
  .object({
    data: z.array(auditChainEntrySchema),
    nextCursor: idSchema.nullable()
  })
  .strict();

export const clearSharedChatResponseSchema = z
  .object({
    deletedCount: z.number().int().min(0)
  })
  .strict();

export const auditVerifyResponseSchema = z
  .object({
    ok: z.boolean(),
    entryCount: z.number().int().nonnegative(),
    verifiedThroughSeq: z.number().int().nonnegative(),
    firstTamperedSeq: z.number().int().positive().nullable(),
    message: z.string().min(1)
  })
  .strict();

export type SharedChatMessage = z.infer<typeof sharedChatMessageSchema>;
export type SendSharedChatMessageInput = z.infer<typeof sendSharedChatMessageInputSchema>;
export type ListSharedChatMessagesQuery = z.infer<typeof listSharedChatMessagesQuerySchema>;
export type SharedChatLiveWebSocketMessage = z.infer<typeof sharedChatLiveWebSocketMessageSchema>;
export type SpaceSharedChatToolId = z.infer<typeof spaceSharedChatToolIdSchema>;
export type SpaceAgentChatActionEnvelope = z.infer<typeof spaceAgentChatActionEnvelopeSchema>;
export type SpaceAgentChatActionRequest = z.infer<typeof spaceAgentChatActionRequestSchema>;
export type AuditChainEntry = z.infer<typeof auditChainEntrySchema>;
export type ListAuditChainQuery = z.infer<typeof listAuditChainQuerySchema>;
export type AuditVerifyResponse = z.infer<typeof auditVerifyResponseSchema>;
export type ClearSharedChatResponse = z.infer<typeof clearSharedChatResponseSchema>;

// ==========================================
// Native File Manager Schemas & Types
// ==========================================

export const fileItemSchema = z
  .object({
    name: z.string(),
    path: z.string(),
    isDirectory: z.boolean(),
    isSymbolicLink: z.boolean(),
    size: z.number().int().nonnegative(),
    mtime: z.string(),
    mode: z.number().int(),
    permissions: z.string(),
    octalPermissions: z.string(),
    owner: z.string().optional(),
    mimeType: z.string().optional(),
    extension: z.string().optional(),
    birthtime: z.string().optional()
  })
  .strict();

export const fileListQuerySchema = z
  .object({
    path: z.string().optional(),
    showHidden: z.enum(["true", "false"]).optional(),
    mode: z.enum(["user", "admin"]).optional(),
    includeFolderSizes: z.enum(["true", "false"]).optional()
  })
  .strict();

export const fileListResponseSchema = z
  .object({
    currentPath: z.string(),
    parentPath: z.string().nullable(),
    workspaceRoot: z.string(),
    isAdminMode: z.boolean(),
    canGoUp: z.boolean(),
    entries: z.array(fileItemSchema),
    totalCount: z.number().int().nonnegative()
  })
  .strict();

export const fileReadQuerySchema = z
  .object({
    path: z.string(),
    mode: z.enum(["user", "admin"]).optional(),
    raw: z.enum(["true", "false"]).optional()
  })
  .strict();

export const fileReadResponseSchema = z
  .object({
    path: z.string(),
    name: z.string(),
    size: z.number().int().nonnegative(),
    mimeType: z.string(),
    isBinary: z.boolean(),
    content: z.string().nullable(),
    permissions: z.string(),
    octalPermissions: z.string(),
    mtime: z.string(),
    editable: z.boolean()
  })
  .strict();

export const fileWriteRequestSchema = z
  .object({
    path: z.string().min(1),
    content: z.string(),
    mode: z.enum(["user", "admin"]).optional()
  })
  .strict();

export const fileCreateRequestSchema = z
  .object({
    path: z.string().min(1),
    type: z.enum(["file", "directory"]),
    mode: z.enum(["user", "admin"]).optional()
  })
  .strict();

export const fileRenameRequestSchema = z
  .object({
    oldPath: z.string().min(1),
    newPath: z.string().min(1),
    mode: z.enum(["user", "admin"]).optional()
  })
  .strict();

export const fileChmodRequestSchema = z
  .object({
    path: z.string().min(1),
    octalPermissions: z.string().regex(/^[0-7]{3,4}$/, "Permissions must be 3 or 4 octal digits (e.g. 0755 or 644)"),
    mode: z.enum(["user", "admin"]).optional()
  })
  .strict();

export const fileDeleteRequestSchema = z
  .object({
    path: z.string().min(1),
    recursive: z.boolean().optional(),
    mode: z.enum(["user", "admin"]).optional()
  })
  .strict();

export const fileSearchQuerySchema = z
  .object({
    path: z.string().optional(),
    query: z.string().min(1),
    mode: z.enum(["user", "admin"]).optional(),
    limit: z.coerce.number().int().positive().max(200).optional()
  })
  .strict();

export const fileSearchResultCodeSchema = z.enum(["OK", "EMPTY_RESULT"]);

export const fileSearchResponseSchema = z
  .object({
    query: z.string(),
    results: z.array(fileItemSchema),
    totalCount: z.number().int().nonnegative(),
    // Additive: a successful search states whether it matched. Failures
    // (TOOL_UNAVAILABLE, TIMEOUT, PERMISSION_DENIED, SEARCH_FAILED) are error
    // responses, never an empty result.
    code: fileSearchResultCodeSchema.optional(),
    truncated: z.boolean().optional()
  })
  .strict();

export type FileItem = z.infer<typeof fileItemSchema>;
export type FileListQuery = z.infer<typeof fileListQuerySchema>;
export type FileListResponse = z.infer<typeof fileListResponseSchema>;
export type FileReadQuery = z.infer<typeof fileReadQuerySchema>;
export type FileReadResponse = z.infer<typeof fileReadResponseSchema>;
export type FileWriteRequest = z.infer<typeof fileWriteRequestSchema>;
export type FileCreateRequest = z.infer<typeof fileCreateRequestSchema>;
export type FileRenameRequest = z.infer<typeof fileRenameRequestSchema>;
export type FileChmodRequest = z.infer<typeof fileChmodRequestSchema>;
export type FileDeleteRequest = z.infer<typeof fileDeleteRequestSchema>;
export type FileSearchQuery = z.infer<typeof fileSearchQuerySchema>;
export type FileSearchResponse = z.infer<typeof fileSearchResponseSchema>;
export type FileSearchResultCode = z.infer<typeof fileSearchResultCodeSchema>;

export const diskStatsSchema = z
  .object({
    totalBytes: z.number().nonnegative(),
    usedBytes: z.number().nonnegative(),
    freeBytes: z.number().nonnegative(),
    usedPercent: z.number().min(0).max(100),
    totalFormatted: z.string(),
    usedFormatted: z.string(),
    freeFormatted: z.string(),
    updatedAt: z.string()
  })
  .strict();

export const fileDiskUsageResponseSchema = z
  .object({
    ok: z.boolean(),
    disk: diskStatsSchema,
    lastUpdated: z.string()
  })
  .strict();

export type DiskStats = z.infer<typeof diskStatsSchema>;
export type FileDiskUsageResponse = z.infer<typeof fileDiskUsageResponseSchema>;

export type AgentRunExecutionContext = z.infer<typeof agentRunExecutionContextSchema>;
export type AgentPaneTaskRun = z.infer<typeof agentPaneTaskRunSchema>;

// --- Database Manager Schemas ---
export const databaseEngineSchema = z.enum(["POSTGRES", "MYSQL", "SQLITE"]);
export type DatabaseEngine = z.infer<typeof databaseEngineSchema>;

export const databaseConnectionSchema = z.object({
  id: z.string(),
  ownerUserId: z.string(),
  projectPath: z.string().nullable().optional(),
  name: z.string(),
  engine: databaseEngineSchema,
  host: z.string().nullable().optional(),
  port: z.number().nullable().optional(),
  database: z.string().nullable().optional(),
  username: z.string().nullable().optional(),
  ssl: z.boolean().default(false),
  filename: z.string().nullable().optional(),
  isInternal: z.boolean().default(false),
  isReadOnly: z.boolean().default(false),
  options: z.record(z.string(), z.unknown()).default({}),
  createdAt: z.string(),
  updatedAt: z.string()
});
export type DatabaseConnection = z.infer<typeof databaseConnectionSchema>;

export const createDatabaseConnectionSchema = z.object({
  name: z.string().min(1).max(100),
  engine: databaseEngineSchema,
  projectPath: z.string().nullable().optional(),
  host: z.string().optional(),
  port: z.number().int().min(1).max(65535).optional(),
  database: z.string().optional(),
  username: z.string().optional(),
  password: z.string().optional(),
  ssl: z.boolean().optional(),
  filename: z.string().optional(),
  options: z.record(z.string(), z.unknown()).optional()
});
export type CreateDatabaseConnectionInput = z.infer<typeof createDatabaseConnectionSchema>;

export const updateDatabaseConnectionSchema = createDatabaseConnectionSchema.partial();
export type UpdateDatabaseConnectionInput = z.infer<typeof updateDatabaseConnectionSchema>;

export const databaseColumnMetaSchema = z.object({
  name: z.string(),
  type: z.string(),
  dataType: z.string(),
  nullable: z.boolean(),
  defaultValue: z.string().nullable().optional(),
  isPrimaryKey: z.boolean().default(false),
  isAutoIncrement: z.boolean().default(false),
  maxLength: z.number().nullable().optional(),
  comment: z.string().nullable().optional()
});
export type DatabaseColumnMeta = z.infer<typeof databaseColumnMetaSchema>;

export const databaseForeignKeyMetaSchema = z.object({
  name: z.string(),
  column: z.string(),
  referencedTable: z.string(),
  referencedSchema: z.string().optional(),
  referencedColumn: z.string(),
  onUpdate: z.string().optional(),
  onDelete: z.string().optional()
});
export type DatabaseForeignKeyMeta = z.infer<typeof databaseForeignKeyMetaSchema>;

export const databaseIndexMetaSchema = z.object({
  name: z.string(),
  columns: z.array(z.string()),
  unique: z.boolean().default(false),
  type: z.string().optional()
});
export type DatabaseIndexMeta = z.infer<typeof databaseIndexMetaSchema>;

export const databaseTableMetaSchema = z.object({
  name: z.string(),
  schema: z.string().optional(),
  rowCount: z.number().optional(),
  sizeBytes: z.number().optional(),
  comment: z.string().nullable().optional(),
  columns: z.array(databaseColumnMetaSchema),
  primaryKeys: z.array(z.string()),
  foreignKeys: z.array(databaseForeignKeyMetaSchema).default([]),
  indexes: z.array(databaseIndexMetaSchema).default([])
});
export type DatabaseTableMeta = z.infer<typeof databaseTableMetaSchema>;

export const databaseViewMetaSchema = z.object({
  name: z.string(),
  schema: z.string().optional(),
  definition: z.string().optional()
});
export type DatabaseViewMeta = z.infer<typeof databaseViewMetaSchema>;

export const databaseCatalogSchema = z.object({
  engine: databaseEngineSchema,
  databases: z.array(z.string()).optional(),
  currentDatabase: z.string(),
  capabilities: z.object({
    schemas: z.boolean(),
    alterColumn: z.boolean(),
    dropColumn: z.boolean(),
    foreignKeys: z.boolean(),
    indexes: z.boolean(),
    views: z.boolean(),
    triggers: z.boolean(),
    functions: z.boolean(),
    cancelQuery: z.boolean(),
    explain: z.boolean()
  }),
  schemas: z.array(
    z.object({
      name: z.string(),
      tables: z.array(databaseTableMetaSchema),
      views: z.array(databaseViewMetaSchema)
    })
  )
});
export type DatabaseCatalog = z.infer<typeof databaseCatalogSchema>;

export const databaseTableDataQuerySchema = z.object({
  schema: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(50),
  sortColumn: z.string().optional(),
  sortDirection: z.enum(["asc", "desc"]).optional(),
  search: z.string().optional(),
  filterColumn: z.string().optional(),
  filterValue: z.string().optional(),
  filterOp: z.enum(["eq", "neq", "like", "gt", "lt", "gte", "lte", "null", "notnull"]).optional()
});
export type DatabaseTableDataQuery = z.infer<typeof databaseTableDataQuerySchema>;

export const databaseTableDataResponseSchema = z.object({
  columns: z.array(databaseColumnMetaSchema),
  rows: z.array(z.record(z.string(), z.unknown())),
  totalRows: z.number(),
  page: z.number(),
  pageSize: z.number(),
  primaryKeys: z.array(z.string()),
  isReadOnly: z.boolean().default(false)
});
export type DatabaseTableDataResponse = z.infer<typeof databaseTableDataResponseSchema>;

export const databaseRowMutationSchema = z.object({
  action: z.enum(["INSERT", "UPDATE", "DELETE"]),
  schema: z.string().optional(),
  keys: z.record(z.string(), z.unknown()).optional(),
  values: z.record(z.string(), z.unknown()).optional()
});
export type DatabaseRowMutation = z.infer<typeof databaseRowMutationSchema>;

export const databaseExecuteSqlRequestSchema = z.object({
  connectionId: z.string(),
  database: z.string().optional(),
  schema: z.string().optional(),
  sql: z.string().min(1),
  limit: z.number().int().min(1).max(5000).optional().default(500),
  // The caller's own id for this query, so the cancel route can stop it while it runs.
  sessionId: z.string().min(1).max(80).optional()
});
export type DatabaseExecuteSqlRequest = z.infer<typeof databaseExecuteSqlRequestSchema>;

export const databaseExecuteSqlResponseSchema = z.object({
  sessionId: z.string(),
  columns: z.array(z.string()),
  rows: z.array(z.record(z.string(), z.unknown())),
  rowCount: z.number(),
  executionTimeMs: z.number(),
  affectedRows: z.number().optional(),
  command: z.string().optional(),
  error: z.string().optional()
});
export type DatabaseExecuteSqlResponse = z.infer<typeof databaseExecuteSqlResponseSchema>;

export const databaseDiscoveryItemSchema = z.object({
  engine: databaseEngineSchema,
  name: z.string(),
  database: z.string().optional(),
  host: z.string().optional(),
  port: z.number().optional(),
  username: z.string().optional(),
  filename: z.string().optional(),
  source: z.string(),
  confidence: z.enum(["high", "medium", "low"])
});
export type DatabaseDiscoveryItem = z.infer<typeof databaseDiscoveryItemSchema>;

