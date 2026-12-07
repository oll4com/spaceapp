import { lazy } from "react";
import { lazyWithPreload } from "./lazy-with-preload.js";

// Lazy dialogs, docks and settings cards kept out of App.tsx (composition-root budget, docs/quality/composition-root-budget.json).

export const LazyMemoryWorkspace = lazyWithPreload(() =>
  import("./features/memory-workspace/MemoryWorkspace.js").then((module) => ({ default: module.MemoryWorkspace })),
  { idle: true }
);
export const LazySystemAnalyticsWorkspace = lazy(() =>
  import("./features/system-analytics/SystemAnalyticsWorkspace.js")
    .then((module) => ({ default: module.SystemAnalyticsWorkspace }))
);
export const LazyAdminOperationsDialog = lazy(() =>
  import("./features/admin-operations/AdminOperationsDialog.js")
    .then((module) => ({ default: module.AdminOperationsDialog }))
);
export const LazyCopilotLaunchDialog = lazy(() =>
  import("./features/copilot-kit/CopilotLaunchDialog.js")
    .then((module) => ({ default: module.CopilotLaunchDialog }))
);
export const LazyMaintenanceHub = lazy(() =>
  import("./features/admin-operations/MaintenanceHub.js")
    .then((module) => ({ default: module.MaintenanceHub }))
);
export const LazyAdminCodexToolsDialog = lazy(() =>
  import("./features/admin-codex-tools/AdminCodexToolsDialog.js")
    .then((module) => ({ default: module.AdminCodexToolsDialog }))
);
export const LazyUserManagementDialog = lazy(() =>
  import("./features/user-management/UserManagementDialog.js")
    .then((module) => ({ default: module.UserManagementDialog }))
);
export const LazySpaceGatewayDialog = lazy(() =>
  import("./features/space-gateway/SpaceGatewayDialog.js")
    .then((module) => ({ default: module.SpaceGatewayDialog }))
);
export const LazySetupConnectionsWizard = lazy(() =>
  import("./features/setup-connections/SetupConnectionsWizard.js")
    .then((module) => ({ default: module.SetupConnectionsWizard }))
);
export const LazyFirstSetupWizard = lazy(() => import("./features/setup-connections/FirstSetupWizard.js").then((module) => ({ default: module.FirstSetupWizard })));
export const LazyEmbeddedDashboardDialog = lazy(() =>
  import("./features/embedded-dashboard/EmbeddedDashboardDialog.js")
    .then((module) => ({ default: module.EmbeddedDashboardDialog }))
);
export const LazySystemServicesDialog = lazy(() =>
  import("./features/service-control/SystemServicesDialog.js")
    .then((module) => ({ default: module.SystemServicesDialog }))
);
export const LazyHelpPage = lazy(() =>
  import("./features/help/HelpPage.js").then((module) => ({ default: module.HelpPage }))
);
export const LazyBenchmarkPage = lazy(() =>
  import("./features/benchmark/BenchmarkPage.js").then((module) => ({ default: module.BenchmarkPage }))
);
export const LazyDemoModeOverlay = lazy(() =>
  import("./features/demo-mode/DemoModeOverlay.js").then((module) => ({ default: module.DemoModeOverlay }))
);
export const LazyNotificationCenterDock = lazyWithPreload(() =>
  import("./features/notifications/NotificationCenterDock.js").then((module) => ({ default: module.NotificationCenterDock })),
  { idle: true }
);
export const LazyRoomAgentDock = lazyWithPreload(() =>
  import("./features/room-agent/RoomAgentDock.js").then((module) => ({ default: module.RoomAgentDock })),
  { idle: true }
);
export const LazyMediaDock = lazyWithPreload(() =>
  import("./features/media-dock/MediaDock.js").then((module) => ({ default: module.MediaDock })),
  { idle: true }
);
export const LazyStreamingDock = lazyWithPreload(() =>
  import("./features/streaming/StreamingDock.js").then((module) => ({ default: module.StreamingDock })),
  { idle: true }
);
export const LazyCliDock = lazyWithPreload(() =>
  import("./features/cli-dock/CliDock.js").then((module) => ({ default: module.CliDock })),
  { idle: true }
);
export const LazyAgentsDashboard = lazy(() => import("./features/agents-dashboard/AgentsDashboard.js").then(module => ({ default: module.AgentsDashboard })));

export const LazyAgentSessionsDock = lazyWithPreload(() =>
  import("./features/agent-sessions/AgentSessionsDock.js").then((module) => ({ default: module.AgentSessionsDock })),
  { idle: true }
);
export const LazyAgentFilesDock = lazyWithPreload(() =>
  import("./features/agent-files/AgentFilesDock.js").then((module) => ({ default: module.AgentFilesDock })),
  { idle: true }
);
export const LazySharedChatDock = lazyWithPreload(() =>
  import("./features/shared-chat/SharedChatDock.js").then((module) => ({ default: module.SharedChatDock })),
  { idle: true }
);
export const LazyNousDock = lazyWithPreload(() =>
  import("./features/nous/NousDock.js").then((module) => ({ default: module.NousDock })), { idle: true });
export const LazyClipboardDock = lazyWithPreload(() =>
  import("./features/clipboard-dock/ClipboardDock.js").then((module) => ({ default: module.ClipboardDock })),
  { idle: true }
);
export const LazyUiThemeSettingsCard = lazyWithPreload(() =>
  import("./features/ui-theme/UiThemeSettingsCard.js").then((module) => ({ default: module.UiThemeSettingsCard })),
  { idle: true }
);
export const LazySourceControlPublishingCard = lazyWithPreload(() =>
  import("./features/source-control-publishing/SourceControlPublishingCard.js")
    .then((module) => ({ default: module.SourceControlPublishingCard })),
  { idle: true }
);
export const LazySourceControlDock = lazyWithPreload(() => import("./features/source-control/SourceControlDock.js").then(module => ({ default: module.SourceControlDock })), { idle: true });
export const LazyTelegramIntegrationCard = lazyWithPreload(() =>
  import("./features/telegram-integration/TelegramIntegrationCard.js")
    .then((module) => ({ default: module.TelegramIntegrationCard })),
  { idle: true }
);
export const LazyConfigurationMigrationCard = lazyWithPreload(() =>
  import("./features/settings/ConfigurationMigrationCard.js")
    .then((module) => ({ default: module.ConfigurationMigrationCard })),
  { idle: true }
);
export const LazyOnScreenKeyboard = lazy(() =>
  import("./features/osk-keyboard/OnScreenKeyboard.js").then((module) => ({ default: module.OnScreenKeyboard }))
);
export const LazyChatLauncherMenu = lazyWithPreload(() =>
  import("./features/chat-launcher/ChatLauncherMenu.js").then((module) => ({ default: module.ChatLauncherMenu })),
  { idle: true }
);
export const LazyServerActionsMenu = lazyWithPreload(() =>
  import("./features/server-actions/ServerActionsMenu.js").then((module) => ({ default: module.ServerActionsMenu })),
  { idle: true }
);
export const LazyVibeMusicPlayer = lazyWithPreload(() =>
  import("./features/vibe-music/VibeMusicPlayer.js").then((module) => ({ default: module.VibeMusicPlayer })),
  { idle: true }
);
export const LazySnipToolOverlay = lazyWithPreload(() =>
  import("./features/snip-tool/SnipToolOverlay.js").then((module) => ({ default: module.SnipToolOverlay })),
  { idle: true }
);
export const LazyEnvironmentPresetCard = lazyWithPreload(() =>
  import("./features/settings/EnvironmentPresetCard.js").then((module) => ({ default: module.EnvironmentPresetCard })),
  { idle: true }
);
export const LazyGoogleAccountSettingsCard = lazyWithPreload(() =>
  import("./features/auth/GoogleAccountSettingsCard.js").then((module) => ({ default: module.GoogleAccountSettingsCard })),
  { idle: true }
);
export const LazyDocksSettingsCard = lazyWithPreload(() =>
  import("./features/settings/DocksSettingsCard.js").then((module) => ({ default: module.DocksSettingsCard })),
  { idle: true }
);
export const LazyPanesSettingsCard = lazyWithPreload(() =>
  import("./features/settings/PanesSettingsCard.js").then((module) => ({ default: module.PanesSettingsCard })),
  { idle: true }
);
export const LazyWidgetsSettingsCard = lazyWithPreload(() =>
  import("./features/settings/WidgetsSettingsCard.js").then((module) => ({ default: module.WidgetsSettingsCard })),
  { idle: true }
);
export const LazyDateTimeSettingsCard = lazyWithPreload(() =>
  import("./features/date-time-settings/DateTimeSettingsCard.js").then((module) => ({ default: module.DateTimeSettingsCard })),
  { idle: true }
);
export const LazyAppDiagnosticsSettingsCard = lazyWithPreload(() =>
  import("./features/app-diagnostics/AppDiagnosticsSettingsCard.js")
    .then((module) => ({ default: module.AppDiagnosticsSettingsCard })),
  { idle: true }
);
export const LazyReleasesSettingsCard = lazyWithPreload(() =>
  import("./features/releases/ReleasesSettingsCard.js")
    .then((module) => ({ default: module.ReleasesSettingsCard })),
  { idle: true }
);
export const LazyPluginsSettingsCard = lazyWithPreload(() =>
  import("./features/plugins/PluginsSettingsCard.js").then((module) => ({ default: module.PluginsSettingsCard })),
  { idle: true }
);
export const LazyAgentCapabilitiesCard = lazyWithPreload(() =>
  import("./features/agent-tools/AgentCapabilitiesCard.js").then((module) => ({ default: module.AgentCapabilitiesCard })),
  { idle: true }
);
export const LazyKeyboardAutocorrectSettingsCard = lazyWithPreload(() =>
  import("./features/keyboard-autocorrect/KeyboardAutocorrectSettingsCard.js")
    .then((module) => ({ default: module.KeyboardAutocorrectSettingsCard })),
  { idle: true }
);
export const LazyPromptVariablesSettingsCard = lazyWithPreload(() =>
  import("./features/prompt-variables/PromptVariablesSettingsCard.js")
    .then((module) => ({ default: module.PromptVariablesSettingsCard })),
  { idle: true }
);
export const LazyDotsSettingsCard = lazyWithPreload(() =>
  import("./features/agent-pane/DotsSettingsCard.js").then((module) => ({ default: module.DotsSettingsCard })),
  { idle: true }
);
export const LazyJobCopilotSettingsCard = lazyWithPreload(() =>
  import("./features/job-apply-pane/JobCopilotSettingsCard.js").then((module) => ({ default: module.JobCopilotSettingsCard })),
  { idle: true }
);
export const LazyMailCopilotSettingsCard = lazyWithPreload(() => import("./features/mail-copilot-pane/MailCopilotSettingsCard.js").then((module) => ({ default: module.MailCopilotSettingsCard })), { idle: true });
export const LazyMarketingCopilotSettingsCard = lazyWithPreload(() => import("./features/marketing-copilot-pane/MarketingCopilotSettingsCard.js").then((module) => ({ default: module.MarketingCopilotSettingsCard })), { idle: true });
export const LazyFreelanceCopilotSettingsCard = lazyWithPreload(() => import("./features/freelance-copilot-pane/FreelanceCopilotSettingsCard.js").then((module) => ({ default: module.FreelanceCopilotSettingsCard })), { idle: true });
export const LazyDesignSettingsCard = lazyWithPreload(() => import("./features/design-pane/DesignSettingsCard.js").then((module) => ({ default: module.DesignSettingsCard })), { idle: true });
export const LazyAppStudioSettingsCard = lazyWithPreload(() => import("./features/app-studio-pane/AppStudioSettingsCard.js").then((module) => ({ default: module.AppStudioSettingsCard })), { idle: true });
export const LazyVideoSettingsCard = lazyWithPreload(() => import("./features/video-pane/VideoSettingsCard.js").then((module) => ({ default: module.VideoSettingsCard })), { idle: true });
export const LazySecurityCopilotSettingsCard = lazyWithPreload(() => import("./features/security-copilot-pane/SecurityCopilotSettingsCard.js").then((module) => ({ default: module.SecurityCopilotSettingsCard })), { idle: true });
export const LazyMonitoringCopilotSettingsCard = lazyWithPreload(() => import("./features/monitoring-copilot-pane/MonitoringCopilotSettingsCard.js").then((module) => ({ default: module.MonitoringCopilotSettingsCard })), { idle: true });
export const LazyEngineerCopilotSettingsCard = lazyWithPreload(() => import("./features/engineer-copilot-pane/EngineerCopilotSettingsCard.js").then((module) => ({ default: module.EngineerCopilotSettingsCard })), { idle: true });
