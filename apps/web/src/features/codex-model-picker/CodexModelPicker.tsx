import { formatUserTime } from "../date-time-settings/date-time-settings.js";
import type { ModelMenuState } from "./ModelCatalogDisclosure.js";
import { useManagedCodexCatalog } from "../cli-accounts/use-managed-codex-catalog.js";
import { BrainCircuit, Check, ChevronLeft } from "../ui-theme/app-icons.js";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import "../terminal-pane/cli-popovers.css";
import { azureModelOptions, reasoningEffortSchema, type AgentPaneModelProvider, type PaneCliModelSettings } from "@space/contracts";

type Selection = { modelId: string; reasoningEffort: string; providerId: string | null; scope?: string; groupKey?: string };

const NO_PROVIDERS: AgentPaneModelProvider[] = [];
const MODEL_POPOVER_MAX_HEIGHT_PX = 31 * 16;
const QUICK_MODEL_RESULT_LIMIT = 20;
const QUICK_MODEL_SEARCH_THRESHOLD = 8;
// Arrow-key browsing in the model list waits for a pause (or Enter) before switching.
const KEYBOARD_MODEL_SETTLE_MS = 600;
const MODEL_POPOVER_GAP_PX = 8;
const MODEL_POPOVER_BOUNDARY_INSET_PX = 8;

import { reasoningEffortLabel, reasoningEffortBadge, reasoningEffortColor } from "./reasoning-effort.js";
export { reasoningEffortLabel, reasoningEffortBadge, reasoningEffortColor };
import { shouldPreserveForSnipTool } from "../snip-tool/snip-guard.js";
import { CATALOG_REFRESH_MS, providerAvailability, usePickerAvailability } from "./provider-availability.js";

// Older CLI catalogs include the billing method in both provider and model names.
function pickerLabel(name: string) {
  return name.replace(/\s*\(\s*API\s+credits\s*\)|\s+API\s+credits$/gi, "").trim();
}

// "DeepSeek V4 Flash (free)" -> "DeepSeek V4 Flash"; "opencode/deepseek-v4" -> "deepseek-v4".
export function shortModelName(name: string): string {
  const withoutQualifier = name.replace(/\s*\([^)]*\)\s*$/, "").trim() || name;
  return withoutQualifier.includes("/") && !withoutQualifier.includes(" ")
    ? withoutQualifier.slice(withoutQualifier.lastIndexOf("/") + 1)
    : withoutQualifier;
}

const effortOrder: readonly string[] = reasoningEffortSchema.options;
const effortRank = (value: string) => {
  const index = effortOrder.indexOf(value.toLowerCase());
  return index < 0 ? effortOrder.length : index;
};

function modelReasoningOptions(model?: PaneCliModelSettings["models"][number] | null): Array<{ reasoningEffort: string; description?: string }> {
  if (!model) return [];
  const options = model.reasoningOptions ?? model.supportedReasoningEfforts.map(reasoningEffort => ({ reasoningEffort }));
  return [...options].sort((a, b) => effortRank(a.reasoningEffort) - effortRank(b.reasoningEffort));
}

const modelNameOrder = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

function compareGatewayModels(a: PaneCliModelSettings["models"][number], b: PaneCliModelSettings["models"][number]) {
  // Unversioned aliases precede numbered releases; compare versions before variant names.
  const version = /\d+(?:\.\d+)*/;
  return modelNameOrder.compare(a.displayName.match(version)?.[0] ?? "", b.displayName.match(version)?.[0] ?? "")
    || modelNameOrder.compare(a.displayName, b.displayName)
    || modelNameOrder.compare(a.id, b.id);
}

export interface CodexModelPickerProps {
  settings: PaneCliModelSettings;
  menuState?: ModelMenuState;
  compact?: boolean;
  groupNativeProviders?: boolean;
  providers?: AgentPaneModelProvider[];
  disabled?: boolean;
  allowSelectionWithoutCurrent?: boolean;
  onRefreshCatalog?: () => Promise<void>;
  selectionScope?: string;
  // Shown on the chip while it is disabled, so the operator knows why it cannot be changed now.
  disabledReason?: string | null;
  // Compact chips name the current model next to the icon (the CLI pane toolbar has room for it).
  showLabel?: boolean;
  onSwitch: (
    modelId: string,
    reasoningEffort: string,
    providerId: string | null
  ) => Promise<{
    current: PaneCliModelSettings["current"];
    message: string | null;
    pending?: boolean;
  }>;
}

export function CodexModelPicker({
  settings: nativeSettings,
  menuState,
  providers = NO_PROVIDERS,
  compact = false,
  groupNativeProviders = false,
  disabled: disabledByParent = false,
  allowSelectionWithoutCurrent = false,
  onRefreshCatalog,
  selectionScope,
  disabledReason: parentDisabledReason = null,
  showLabel = false,
  onSwitch
}: CodexModelPickerProps) {
  const busyOpenCode = selectionScope === undefined && nativeSettings.controlMode === "OPENCODE" && nativeSettings.isTurnActive;
  const disabled = disabledByParent || busyOpenCode;
  const disabledReason = parentDisabledReason ?? (busyOpenCode ? "Available when the current turn finishes." : null);
  const [localOpen, setLocalOpen] = useState(false);
  const {open, setOpen} = menuState ?? {open: localOpen, setOpen: setLocalOpen};
  const usesManagedCatalog = nativeSettings.codexProvider === "space-gateway" && nativeSettings.codexAzureConfigured === true;
  const managed = open && usesManagedCatalog;
  const catalog = useManagedCodexCatalog(managed);
  const sourceModels = managed && catalog?.status !== "legacy" ? catalog?.models : nativeSettings.models;
  const models = useMemo(() => {
    if (!sourceModels) return [];
    // Already-open Azure panes can still return the CLI's old billing-labelled catalog.
    if (nativeSettings.codexProvider !== "space-gateway-azure" && nativeSettings.codexProvider !== "space-gateway") return sourceModels;
    const enabled = [...sourceModels];
    return (nativeSettings.codexProvider === "space-gateway-azure" ? azureModelOptions(enabled) : enabled).sort(compareGatewayModels);
  }, [nativeSettings.codexProvider, sourceModels]);
  const settings = { ...nativeSettings, models };
  const [expanded, setExpanded] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [step, setStep] = useState<"providers" | "models" | "reasoning">("models");
  const [feedback, setFeedback] = useState<{ message: string; tone: "good" | "bad" | "pending"; retry?: boolean } | null>(null);
  const [draft, setDraft] = useState<{
    modelId: string;
    reasoningEffort: string;
    providerId: string | null;
  } | null>(null);
  const [quickProviderKey, setQuickProviderKey] = useState<string | null>(null);
  const [quickSearch, setQuickSearch] = useState("");
  const [activeProviderId, setActiveProviderId] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(settings.current);
  const [popoverMaxHeight, setPopoverMaxHeight] = useState<number | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const reasoningSectionRef = useRef<HTMLDivElement | null>(null);
  const collapseTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const switchGenerationRef = useRef(0);
  const switchingRef = useRef(false);
  const selectionScopeRef = useRef(selectionScope);
  selectionScopeRef.current = selectionScope;
  const queuedSelectionRef = useRef<Selection | null>(null);
  const requestedSelectionRef = useRef<Selection | null>(null);
  const keyboardModelBrowseRef = useRef(false);
  const pendingKeyboardModelRef = useRef<string | null>(null);
  const pendingKeyboardModelTimerRef = useRef<number | null>(null);
  const hasProviders = providers.length > 1;
  const currentSettings = settings.current;
  const currentProviderId = providers.find((provider) => provider.isCurrent)?.providerId ?? null;
  const [confirmedProviderId, setConfirmedProviderId] = useState(currentProviderId);
  const confirmedModels = compact && hasProviders
    ? providers.find((provider) => provider.providerId === confirmedProviderId)?.models ?? settings.models
    : settings.models;
  const activeProvider = hasProviders
    ? providers.find((provider) => provider.providerId === activeProviderId) ?? null
    : null;
  const pickerModels = activeProvider?.models ?? settings.models;
  const effectiveCurrent = confirmed ?? currentSettings;
  const effectiveCurrentRef = useRef(effectiveCurrent);
  effectiveCurrentRef.current = effectiveCurrent;
  const selectedModel = effectiveCurrent
    ? confirmedModels.find((model) => model.id === effectiveCurrent.modelId) ?? null
    : null;

  // Group the upstream catalog independently from the runtime used to execute it.
  // Keep the original runtime/model pair in every option for selection routing.
  const currentUpstream = effectiveCurrent?.modelId.includes("/") ? effectiveCurrent.modelId.split("/")[0] : null;
  const groupedCatalog = useMemo(() => {
    if (!open && !switching) return [];
    const catalogProviders = providers.length ? providers : [{
      providerId: "", providerName: "Models", models, statusReason: null, isInactive: false
    }];
    return catalogProviders.flatMap(provider => {
      const grouped = provider.providerId === "opencode" || (!providers.length && groupNativeProviders);
      const currentId = !hasProviders || provider.providerId === confirmedProviderId ? currentUpstream : null;
      if (!grouped || (!provider.models.length && !currentId)) {
        return [{ key: provider.providerId, id: provider.providerId, label: provider.providerName, provider, models: provider.models }];
      }
      const groups = new Map<string, typeof provider.models>();
      for (const model of provider.models) {
        const id = model.id.split("/")[0]!;
        const group = groups.get(id) ?? [];
        group.push(model);
        groups.set(id, group);
      }
      // A refresh may drop the current upstream's last model. Keep it visible until it returns.
      if (currentId && !groups.has(currentId)) groups.set(currentId, []);
      return [...groups].map(([id, entries]) => ({
        key: `${provider.providerId}:${id}`, id, label: entries[0]?.description || id, provider, models: entries
      }));
    });
  }, [providers, models, groupNativeProviders, hasProviders, confirmedProviderId, currentUpstream, open, switching]);
  const { quota, gateway } = usePickerAvailability(open, groupedCatalog.some(group => group.id.startsWith("space-gateway-")));
  const providerGroups = useMemo(() => groupedCatalog.map(group => ({
    ...group, ...providerAvailability(group.id, group.models, group.provider, quota, gateway)
  })), [groupedCatalog, quota, gateway]);
  function canSelect(modelId: string, providerId: string | null) {
    return !disabled && providerGroups.some(group => !group.reason && (providerId === null || group.provider.providerId === providerId)
      && !group.unavailable.has(modelId) && group.models.some(model => model.id === modelId));
  }
  const displayedCurrent = compact ? draft ?? effectiveCurrent : effectiveCurrent;
  const displayedProviderId = compact ? draft?.providerId ?? confirmedProviderId : confirmedProviderId;
  const confirmedGroup = providerGroups.find(group =>
    (!hasProviders || group.provider.providerId === displayedProviderId) &&
    group.models.some(model => model.id === displayedCurrent?.modelId));
  const currentGroup = confirmedGroup ?? providerGroups.find(group => (!hasProviders || group.provider.providerId === displayedProviderId)
    && group.id === currentUpstream && !group.models.length);
  const quickGroup = providerGroups.find(group => group.key === quickProviderKey) ?? currentGroup ?? providerGroups[0];
  const quickModels = quickGroup?.models ?? [];
  const quickShowsCurrent = Boolean(quickGroup && quickGroup.key === confirmedGroup?.key);
  // A native catalog can advertise hundreds of models (Reasonix currently
  // returns 320). Keep the list scannable, search over the whole catalog, and
  // never drop the selected model out of the rendered options.
  const quickQuery = quickSearch.trim().toLowerCase();
  const quickSearchMatches = quickQuery
    ? quickModels.filter(model =>
        pickerLabel(model.displayName).toLowerCase().includes(quickQuery) || model.id.toLowerCase().includes(quickQuery))
    : quickModels;
  const quickVisibleModels = settings.codexProvider === "space-gateway" || settings.codexProvider === "space-gateway-azure" ? quickSearchMatches : quickQuery
    ? quickSearchMatches.slice(0, QUICK_MODEL_RESULT_LIMIT)
    : quickModels.slice(0, QUICK_MODEL_RESULT_LIMIT);
  const quickHiddenModelCount = quickModels.length - quickVisibleModels.length;
  const quickCurrentModel = displayedCurrent ? quickModels.find(model => model.id === displayedCurrent.modelId) ?? null : null;
  const quickCurrentOutsideList = Boolean(
    quickCurrentModel && !quickVisibleModels.some(model => model.id === quickCurrentModel.id));

  async function refreshCatalog() {
    if (!onRefreshCatalog || refreshing) return;
    setRefreshing(true);
    try {
      await onRefreshCatalog();
    } catch {
      if (mountedRef.current) setFeedback({ tone: "bad", message: "Could not refresh the model catalog.", retry: true });
    } finally {
      if (mountedRef.current) setRefreshing(false);
    }
  }

  function clearCollapseTimer() {
    if (collapseTimerRef.current === null) return;
    window.clearTimeout(collapseTimerRef.current);
    collapseTimerRef.current = null;
  }

  function resetSteps() {
    setStep(hasProviders && activeProviderId === null ? "providers" : "models");
  }

  function clearPendingKeyboardModel() {
    if (pendingKeyboardModelTimerRef.current !== null) window.clearTimeout(pendingKeyboardModelTimerRef.current);
    pendingKeyboardModelTimerRef.current = null;
    pendingKeyboardModelRef.current = null;
  }

  function closeAndCollapse(restoreFocus: boolean) {
    switchGenerationRef.current += 1;
    clearCollapseTimer();
    clearPendingKeyboardModel();
    setOpen(false);
    setExpanded(false);
    setDraft(null);
    setFeedback(null);
    resetSteps();
    if (restoreFocus) triggerRef.current?.focus();
  }

  function completeSelection(selection: { modelId: string; reasoningEffort: string }) {
    clearCollapseTimer();
    setConfirmed(selection);
    setOpen(false);
    setExpanded(true);
    setDraft(null);
    setFeedback(null);
    resetSteps();
    triggerRef.current?.focus();
    collapseTimerRef.current = window.setTimeout(() => {
      collapseTimerRef.current = null;
      setExpanded(false);
    }, 3_000);
  }

  const currentModelId = currentSettings?.modelId;
  const currentReasoningEffort = currentSettings?.reasoningEffort;
  const latestRef = useRef({ compact, currentSettings, closeAndCollapse, resetSteps, refreshCatalog, canSelect });
  latestRef.current = { compact, currentSettings, closeAndCollapse, resetSteps, refreshCatalog, canSelect };

  const refreshProviders = Boolean(onRefreshCatalog) && (groupNativeProviders || providers.length > 0);
  useEffect(() => {
    if (!open || !refreshProviders) return;
    const timer = window.setInterval(() => {
      if (!switchingRef.current) void latestRef.current.refreshCatalog();
    }, CATALOG_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [open, refreshProviders]);

  useEffect(() => {
    const { compact: isCompact, currentSettings: latestSettings } = latestRef.current;
    setConfirmed(latestSettings);
    if (isCompact && latestSettings && !switchingRef.current) {
      setDraft({ ...latestSettings, providerId: null });
    }
  }, [currentModelId, currentReasoningEffort]);

  useEffect(() => { setConfirmedProviderId(currentProviderId); }, [currentProviderId]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      queuedSelectionRef.current = null;
      switchGenerationRef.current += 1;
      clearCollapseTimer();
      if (pendingKeyboardModelTimerRef.current !== null) window.clearTimeout(pendingKeyboardModelTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const activeSettings = switchingRef.current ? requestedSelectionRef.current ?? effectiveCurrentRef.current : effectiveCurrentRef.current;
    setDraft({
      modelId: activeSettings?.modelId ?? "",
      reasoningEffort: activeSettings?.reasoningEffort ?? "",
      providerId: switchingRef.current ? requestedSelectionRef.current?.providerId ?? null : null
    });
    setFeedback(null);
    latestRef.current.resetSteps();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      latestRef.current.closeAndCollapse(true);
    };
    const handlePointerDown = (event: PointerEvent) => {
      if (shouldPreserveForSnipTool(event)) return;
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      latestRef.current.closeAndCollapse(false);
    };
    document.addEventListener("keydown", handleKeyDown, true);
    document.addEventListener("pointerdown", handlePointerDown, true);
    return () => {
      document.removeEventListener("keydown", handleKeyDown, true);
      document.removeEventListener("pointerdown", handlePointerDown, true);
    };
  }, [open]);

  useEffect(() => {
    if (disabled && open && !switching) latestRef.current.closeAndCollapse(false);
  }, [disabled, open, switching]);

  useLayoutEffect(() => {
    if (!open) {
      setPopoverMaxHeight(null);
      return;
    }
    const trigger = triggerRef.current;
    const boundary = trigger?.closest<HTMLElement>(".terminal-stage, .codex-chat-shell");
    if (!trigger || !boundary) return;

    const measure = () => {
      const triggerRect = trigger.getBoundingClientRect();
      const boundaryRect = boundary.getBoundingClientRect();
      const safeTop = Math.max(
        boundaryRect.top + MODEL_POPOVER_BOUNDARY_INSET_PX,
        MODEL_POPOVER_BOUNDARY_INSET_PX
      );
      const popoverBottom = Math.min(
        triggerRect.top - MODEL_POPOVER_GAP_PX,
        window.innerHeight - MODEL_POPOVER_BOUNDARY_INSET_PX
      );
      setPopoverMaxHeight(Math.max(0, Math.min(MODEL_POPOVER_MAX_HEIGHT_PX, Math.floor(popoverBottom - safeTop))));
    };

    measure();
    const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    resizeObserver?.observe(boundary);
    resizeObserver?.observe(trigger);
    window.addEventListener("resize", measure);
    window.visualViewport?.addEventListener("resize", measure);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("resize", measure);
    };
  }, [open]);

  // An empty provider list can recover while the menu is open.
  const hasCatalog = settings.models.length > 0 || providers.length > 0 || usesManagedCatalog || refreshProviders;
  if (!currentSettings && (!allowSelectionWithoutCurrent || !hasCatalog)) {
    return (
      <div className="terminal-model-picker">
        <button
          type="button"
          className="terminal-model-chip is-expanded"
          aria-label="Detecting model"
          disabled
        >
          <span>Detecting model…</span>
        </button>
      </div>
    );
  }

  const current = effectiveCurrent ?? currentSettings;
  const drafted = draft?.modelId ? draft : null;
  const draftedModel = drafted
    ? pickerModels.find((model) => model.id === drafted.modelId) ?? selectedModel
    : selectedModel;
  const reasoningOptions = modelReasoningOptions(draftedModel);
  const displayedModels = hasProviders
    ? providers.find(provider => provider.providerId === displayedProviderId)?.models ?? settings.models
    : settings.models;
  const currentModelOption = displayedCurrent
    ? displayedModels.find((model) => model.id === displayedCurrent.modelId) ?? null
    : null;
  const activeReasoningOptions = modelReasoningOptions(currentModelOption);
  const hasReasoningOptions = currentModelOption === null || activeReasoningOptions.length > 0;
  const currentName = pickerLabel(selectedModel?.displayName ?? current?.modelId ?? "");
  const chipLabel = current
    ? hasReasoningOptions
      ? `${currentName} · ${reasoningEffortLabel(current.reasoningEffort)}`
      : currentName
    : "Select model";
  // The compact chip names the model itself, so the current model is visible without a hover tooltip.
  const chipModelName = current ? shortModelName(currentName) : null;
  const showChipLabel = compact && showLabel && Boolean(chipModelName);
  const chipTitle = disabled && disabledReason
    ? `${current ? chipLabel : "Select model and reasoning"} — ${disabledReason}`
    : current ? chipLabel : "Select model and reasoning";

  // Keep the confirmed reasoning effort when the new model supports it instead of resetting to its default.
  // Read the confirmed value, not the draft, so browsing through models never drifts the effort.
  function effortForModel(model: NonNullable<PaneCliModelSettings["models"][number]>): string {
    const keep = effectiveCurrentRef.current?.reasoningEffort;
    return keep && modelReasoningOptions(model).some((option) => option.reasoningEffort === keep)
      ? keep
      : model.defaultReasoningEffort;
  }

  function applyQuickModel(modelId: string) {
    const model = quickModels.find(entry => entry.id === modelId);
    const providerId = hasProviders ? quickGroup?.provider.providerId ?? null : null;
    if (model) void apply(model.id, effortForModel(model), providerId);
  }

  function flushKeyboardModel() {
    const modelId = pendingKeyboardModelRef.current;
    clearPendingKeyboardModel();
    if (!modelId) return;
    const providerId = hasProviders ? quickGroup?.provider.providerId ?? null : null;
    if (latestRef.current.canSelect(modelId, providerId)) applyQuickModel(modelId);
    else setDraft(null);
  }

  function selectProvider(providerId: string) {
    setActiveProviderId(providerId);
    setDraft(null);
    setFeedback(null);
    setStep("models");
  }

  function selectModel(modelId: string, reasoningEffort: string) {
    const providerId = hasProviders
      ? (activeProvider?.providerId ?? currentProviderId)
      : null;
    const target = pickerModels.find((model) => model.id === modelId);
    if (target && modelReasoningOptions(target).length > 0) {
      setDraft({ modelId, reasoningEffort, providerId });
      setStep("reasoning");
      return;
    }
    void apply(modelId, reasoningEffort, providerId);
  }

  function backToModels() {
    setDraft(null);
    setStep("models");
    setFeedback(null);
  }

  function backToProviders() {
    setDraft(null);
    setStep("providers");
    setFeedback(null);
  }

  // Keep controls responsive while one request is in flight. Coalesce only
  // later selections, so a slow response cannot overwrite the user's latest choice.
  async function applyCompact(selection: Selection) {
    const confirmedCurrent = effectiveCurrentRef.current;
    if (!selectionScope && !switchingRef.current && confirmedCurrent && selection.modelId === confirmedCurrent.modelId &&
        selection.reasoningEffort === confirmedCurrent.reasoningEffort &&
        (selection.providerId === null || selection.providerId === confirmedProviderId)) return;
    requestedSelectionRef.current = selection;
    queuedSelectionRef.current = selection;
    setDraft(selection);
    setFeedback(null);
    if (switchingRef.current) return;
    switchingRef.current = true;
    setSwitching(true);
    try {
      while (mountedRef.current && queuedSelectionRef.current) {
        const next = queuedSelectionRef.current;
        queuedSelectionRef.current = null;
        try {
          if (next.scope !== selectionScopeRef.current) throw new Error("The active stage or pane context changed. Select the current stage explicitly.");
          if (!latestRef.current.canSelect(next.modelId, next.providerId)) throw new Error("This model is no longer available.");
          const outcome = await onSwitch(next.modelId, next.reasoningEffort, next.providerId);
          if (!mountedRef.current) return;
          if (next.scope !== selectionScopeRef.current) throw new Error("The active stage or pane context changed. Its previous response was discarded.");
          if (outcome.current) {
            effectiveCurrentRef.current = outcome.current;
            setConfirmed(outcome.current);
          }
          if (next.providerId !== null) setConfirmedProviderId(next.providerId);
          if (requestedSelectionRef.current === next) {
            const confirmedCurrent = outcome.current ?? effectiveCurrentRef.current;
            setDraft(previous => previous?.modelId === next.modelId && previous.reasoningEffort === next.reasoningEffort
              ? confirmedCurrent ? { ...confirmedCurrent, providerId: next.providerId } : null : previous);
            setFeedback(outcome.message ? { message: outcome.message, tone: outcome.pending ? "pending" : "good" } : null);
          }
        } catch (error) {
          if (!mountedRef.current) return;
          if (!queuedSelectionRef.current) {
            setQuickProviderKey(key => key === next.groupKey ? null : key);
            setDraft(effectiveCurrentRef.current ? { ...effectiveCurrentRef.current, providerId: null } : null);
            setFeedback({ message: error instanceof Error ? error.message : "Model settings could not be changed.", tone: "bad" });
          }
        }
      }
    } finally {
      switchingRef.current = false;
      if (mountedRef.current) setSwitching(false);
    }
  }

  async function apply(modelId: string, effort: string, providerId: string | null) {
    if (disabled || !latestRef.current.canSelect(modelId, providerId)) return;
    if (compact) return applyCompact({ modelId, reasoningEffort: effort, providerId, scope: selectionScope, groupKey: quickGroup?.key });
    if (switching) return;
    const selection = { modelId, reasoningEffort: effort, providerId };
    const sameProvider = providerId === null || providerId === currentProviderId;
    if (!selectionScope && sameProvider && current && modelId === current.modelId && effort === current.reasoningEffort) {
      completeSelection(selection);
      return;
    }
    const generation = switchGenerationRef.current + 1;
    switchGenerationRef.current = generation;
    setSwitching(true);
    setFeedback(null);
    try {
      const outcome = await onSwitch(modelId, effort, providerId);
      if (!mountedRef.current || switchGenerationRef.current !== generation) return;
      if (selectionScope !== selectionScopeRef.current) throw new Error("The active stage or pane context changed. Its previous response was discarded.");
      if (outcome.pending) {
        if (outcome.current) setConfirmed(outcome.current);
        setDraft(outcome.current ? { ...outcome.current, providerId } : null);
        setFeedback({ message: outcome.message || "Pending native confirmation", tone: "pending" });
      } else if (outcome.current) completeSelection(outcome.current);
    } catch (error) {
      if (!mountedRef.current || switchGenerationRef.current !== generation) return;
      setFeedback({
        message: error instanceof Error ? error.message : "Model settings could not be changed.",
        tone: "bad"
      });
    } finally {
      if (mountedRef.current) setSwitching(false);
    }
  }

  return (
    <div className="terminal-model-picker">
      <button
        ref={triggerRef}
        type="button"
        className={`terminal-model-chip${expanded && !compact ? " is-expanded" : ""}${showChipLabel ? " has-label" : ""}${current?.reasoningEffort && hasReasoningOptions ? " has-reasoning" : ""}`}
        data-effort={current?.reasoningEffort && hasReasoningOptions ? current.reasoningEffort.toLowerCase() : undefined}
        title={chipTitle}
        aria-label={`${current ? `Change model and reasoning. Current ${chipLabel}` : "Select model and reasoning"}${disabled && disabledReason ? `. ${disabledReason}` : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          if (open) {
            closeAndCollapse(false);
            return;
          }
          clearCollapseTimer();
          setExpanded(true);
          setQuickProviderKey(null);
          setOpen(true);
          void refreshCatalog();
        }}
      >
        <BrainCircuit aria-hidden="true" />
        {expanded && !compact ? <span>{chipLabel}</span> : null}
        {showChipLabel ? <span className="terminal-model-chip-name" aria-hidden="true">{chipModelName}</span> : null}
        {showChipLabel && current?.reasoningEffort && hasReasoningOptions ? (
          <span className="terminal-model-chip-effort" aria-hidden="true">{reasoningEffortBadge(current.reasoningEffort)}</span>
        ) : null}
      </button>
      {open ? (
        <div
          ref={popoverRef}
          className={`terminal-model-popover${compact ? " terminal-model-popover-quick" : ""}`}
          role="dialog"
          aria-busy={switching}
          aria-label="Model and reasoning"
          onKeyDown={event => {
            event.stopPropagation();
            if (event.key === "Enter" && (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement)) event.preventDefault();
          }}
          onKeyUp={event => event.stopPropagation()}
          style={{ maxHeight: popoverMaxHeight ?? undefined, "--effort-stops": activeReasoningOptions.length } as CSSProperties}
        >
          {compact ? (
            <>
              {providerGroups.length > 1 ? (
                <label className="terminal-quick-provider-field">
                  <span>Provider</span>
                  <select className="terminal-quick-model-select" aria-label="Provider"
                    value={quickGroup?.key ?? ""} disabled={disabled}
                    onChange={event => {
                      const target = providerGroups.find(group => group.key === event.target.value);
                      if (!target || target.reason) return;
                      clearPendingKeyboardModel();
                      setQuickSearch("");
                      setQuickProviderKey(target.key);
                    }}>
                    {providerGroups.map(group => (
                      <option key={group.key} value={group.key} title={group.reason ?? group.room.description}
                        disabled={Boolean(group.reason)}>{pickerLabel(group.label)}</option>
                    ))}
                  </select>
                </label>
              ) : null}
              {quickModels.length > QUICK_MODEL_SEARCH_THRESHOLD || quickQuery ? (
                <input
                  type="search"
                  className="terminal-quick-model-search"
                  aria-label="Search models"
                  placeholder={`Search ${quickModels.length} models…`}
                  value={quickSearch}
                  disabled={disabled}
                  onChange={event => setQuickSearch(event.target.value)}
                />
              ) : null}
              <select
                className="terminal-quick-model-select"
                aria-label="Model"
                value={quickShowsCurrent ? displayedCurrent?.modelId ?? "" : ""}
                disabled={disabled || Boolean(quickGroup?.reason) || !quickVisibleModels.length}
                onPointerDown={() => { keyboardModelBrowseRef.current = false; }}
                onKeyDown={(event) => {
                  if (["ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(event.key)) keyboardModelBrowseRef.current = true;
                  else if (event.key === "Enter") flushKeyboardModel();
                }}
                onBlur={flushKeyboardModel}
                onChange={(event) => {
                  const modelId = event.target.value;
                  if (quickGroup?.reason || quickGroup?.unavailable.has(modelId)) return;
                  if (!keyboardModelBrowseRef.current) {
                    applyQuickModel(modelId);
                    return;
                  }
                  const model = quickModels.find(entry => entry.id === modelId);
                  if (!model) return;
                  setDraft({ modelId, reasoningEffort: effortForModel(model), providerId: hasProviders ? quickGroup?.provider.providerId ?? null : null });
                  pendingKeyboardModelRef.current = modelId;
                  if (pendingKeyboardModelTimerRef.current !== null) window.clearTimeout(pendingKeyboardModelTimerRef.current);
                  pendingKeyboardModelTimerRef.current = window.setTimeout(flushKeyboardModel, KEYBOARD_MODEL_SETTLE_MS);
                }}
              >
                {!quickShowsCurrent ? <option value="" disabled>{!quickModels.length ? "No models available" : quickQuery && !quickSearchMatches.length ? "No matching model" : "Select model"}</option> : null}
                {quickCurrentOutsideList && quickCurrentModel ? <option value={quickCurrentModel.id} disabled={quickGroup?.unavailable.has(quickCurrentModel.id)}>{pickerLabel(quickCurrentModel.displayName)}</option> : null}
                {quickVisibleModels.map(model => <option key={model.id} value={model.id} disabled={quickGroup?.unavailable.has(model.id)}>{pickerLabel(model.displayName)}</option>)}
              </select>
              {quickQuery && quickVisibleModels.length < quickSearchMatches.length ? (
                <div role="status" className="terminal-quick-model-count">
                  Showing {QUICK_MODEL_RESULT_LIMIT} of {quickSearchMatches.length} matches — keep typing to narrow.
                </div>
              ) : quickHiddenModelCount > 0 ? (
                <div role="status" className="terminal-quick-model-count">
                  Showing {quickVisibleModels.length} of {quickModels.length} models — search to find the rest.
                </div>
              ) : null}
              {managed && !catalog ? <div role="status">Loading Gateway models…</div> : managed && catalog?.status === "unavailable" ? <div role="status">Gateway catalog unavailable</div> : managed && catalog?.status === "managed" && !catalog.models.length ? <div role="status">No eligible Gateway models</div> : null}
              {!managed && providerGroups.length === 1 && quickGroup?.reason ? <div role="status">{quickGroup.reason}</div> : null}
              {refreshing && !quickModels.length ? <div role="status">Refreshing models…</div> : null}
              {switching ? <div role="status">Applying selection…</div> : null}
              {activeReasoningOptions.length > 0 && displayedCurrent && quickShowsCurrent ? (
                <div className="terminal-quick-effort">
                  <strong>
                    Reasoning{" "}
                    <span
                      className="terminal-quick-effort-pill"
                      data-effort={(draft?.reasoningEffort ?? displayedCurrent!.reasoningEffort).toLowerCase()}
                    >
                      {reasoningEffortLabel(draft?.reasoningEffort ?? displayedCurrent!.reasoningEffort)}
                    </span>
                  </strong>
                  <input
                    type="range"
                    aria-label="Reasoning effort"
                    aria-valuetext={reasoningEffortLabel(draft?.reasoningEffort ?? displayedCurrent!.reasoningEffort)}
                    style={{
                      backgroundImage: `linear-gradient(to right, ${reasoningEffortColor(draft?.reasoningEffort ?? displayedCurrent!.reasoningEffort).border} ${100 * Math.max(0, activeReasoningOptions.findIndex((option) => option.reasoningEffort === (draft?.reasoningEffort ?? displayedCurrent!.reasoningEffort))) / Math.max(1, activeReasoningOptions.length - 1)}%, var(--pop-line) 0)`,
                      accentColor: reasoningEffortColor(draft?.reasoningEffort ?? displayedCurrent!.reasoningEffort).border
                    }}
                    min={0}
                    max={Math.max(0, activeReasoningOptions.length - 1)}
                    step={1}
                    value={Math.max(0, activeReasoningOptions.findIndex((option) => option.reasoningEffort === (draft?.reasoningEffort ?? displayedCurrent!.reasoningEffort)))}
                    disabled={disabled || activeReasoningOptions.length < 2 || !canSelect(displayedCurrent.modelId, displayedProviderId)}
                    onChange={(event) => {
                      const effort = activeReasoningOptions[Number(event.target.value)]?.reasoningEffort;
                      if (effort) setDraft({ ...displayedCurrent, reasoningEffort: effort, providerId: displayedProviderId });
                    }}
                    onPointerDown={event => event.currentTarget.setPointerCapture?.(event.pointerId)}
                    onPointerCancel={() => setDraft(switchingRef.current ? requestedSelectionRef.current :
                      effectiveCurrentRef.current ? { ...effectiveCurrentRef.current, providerId: confirmedProviderId } : null)}
                    onPointerUp={(event) => {
                      const effort = activeReasoningOptions[Number(event.currentTarget.value)]?.reasoningEffort;
                      if (effort) void apply(displayedCurrent.modelId, effort, hasProviders ? displayedProviderId : null);
                    }}
                    onKeyUp={(event) => {
                      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(event.key)) return;
                      const effort = activeReasoningOptions[Number(event.currentTarget.value)]?.reasoningEffort;
                      if (effort) void apply(displayedCurrent.modelId, effort, hasProviders ? displayedProviderId : null);
                    }}
                  />
                  <div className="terminal-quick-effort-labels" aria-hidden="true">
                    {activeReasoningOptions.map(({ reasoningEffort }) => <span key={reasoningEffort} data-current={reasoningEffort === (draft?.reasoningEffort ?? displayedCurrent!.reasoningEffort) || undefined}>{reasoningEffortLabel(reasoningEffort)}</span>)}
                  </div>
                </div>
              ) : null}
            </>
          ) : step === "providers" ? (
            <>
              <div className="terminal-model-popover-head">
                <div>
                  <strong>Provider</strong>
                  <small>Pick the model provider for this session</small>
                </div>
                <span className="terminal-model-transport">Live</span>
              </div>
              <div className="terminal-model-options" role="radiogroup" aria-label="Model provider">
                {providers.map((provider) => {
                  const selected = provider.providerId === (activeProvider?.providerId ?? currentProviderId);
                  const groups = providerGroups.filter(group => group.provider.providerId === provider.providerId);
                  const room = groups.length === 1 ? groups[0]?.room : null;
                  const reason = groups.every(group => group.reason) ? groups[0]?.reason : null;
                  return (
                    <button
                      key={provider.providerId}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      className={selected ? "is-selected" : ""}
                      disabled={disabled || switching || Boolean(reason)}
                      title={reason ?? room?.description}
                      onClick={() => selectProvider(provider.providerId)}
                    >
                      <span className="terminal-model-provider-label">
                        <span>{pickerLabel(provider.providerName)}{provider.isInactive ? " · unavailable" : ""}</span>
                        {room ? <small className="terminal-model-provider-room" style={{ color: room.color }}>{room.label}</small> : null}
                        {reason ? (
                          <small className="terminal-model-provider-reason">{reason}</small>
                        ) : null}
                      </span>
                      {selected ? <Check className="terminal-model-selection-check" size={16} strokeWidth={2.5} aria-hidden="true" /> : null}
                    </button>
                  );
                })}
              </div>
            </>
          ) : step === "models" ? (
            <>
              <div className="terminal-model-popover-head">
                {hasProviders ? (
                  <button
                    type="button"
                    className="terminal-model-back"
                    aria-label="Back to providers"
                    onClick={backToProviders}
                  >
                    <ChevronLeft size={16} strokeWidth={2.5} aria-hidden="true" />
                  </button>
                ) : null}
                <div>
                  <strong>{pickerLabel(activeProvider?.providerName ?? "Model")}</strong>
                  <small>
                    {settings.controlMode === "OPENCODE"
                      ? "Applies to subsequent turns in this session"
                      : settings.isTurnActive
                        ? "Continues this turn in the same session"
                        : "Until the next Build/Plan switch"}
                  </small>
                </div>
                <span className="terminal-model-transport">Live</span>
              </div>
              <div className="terminal-model-options" role="radiogroup" aria-label="Model">
                {pickerModels.map((model) => {
                  const selected = model.id === drafted?.modelId;
                  const modelEffort =
                    model.id === current?.modelId && current
                      ? current.reasoningEffort
                      : model.defaultReasoningEffort;
                  const effortLabel = selected && current?.reasoningEffort
                    ? reasoningEffortLabel(current.reasoningEffort)
                    : null;
                  return (
                    <button
                      key={model.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      aria-label={pickerLabel(model.displayName)}
                      aria-description={effortLabel ? `Reasoning effort: ${effortLabel}` : undefined}
                      className={selected ? "is-selected" : ""}
                      disabled={disabled || switching || !canSelect(model.id, activeProvider?.providerId ?? currentProviderId)}
                      onClick={() => selectModel(model.id, modelEffort)}
                    >
                      <span className="terminal-model-option-name">{pickerLabel(model.displayName)}</span>
                      {effortLabel ? (
                        <span
                          className="terminal-model-option-effort-badge"
                          data-effort={current!.reasoningEffort.toLowerCase()}
                          title={`Reasoning effort: ${effortLabel}`}
                        >
                          {effortLabel}
                        </span>
                      ) : null}
                      {selected ? <Check className="terminal-model-selection-check" size={16} strokeWidth={2.5} aria-hidden="true" /> : null}
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              <div className="terminal-model-popover-head">
                <button
                  type="button"
                  className="terminal-model-back"
                  aria-label="Back to models"
                  onClick={backToModels}
                >
                  <ChevronLeft size={16} strokeWidth={2.5} aria-hidden="true" />
                </button>
                <div>
                  <strong>{pickerLabel(draftedModel?.displayName ?? "Reasoning")}</strong>
                  <small>Choose reasoning effort for this model</small>
                </div>
                <span className="terminal-model-transport">Live</span>
              </div>
              {reasoningOptions.length > 0 ? (
                <div ref={reasoningSectionRef} className="terminal-reasoning-section">
                  <span>Reasoning</span>
                  <div className="terminal-reasoning-options" role="radiogroup" aria-label="Reasoning effort">
                    {reasoningOptions.map((option) => {
                      const selected = option.reasoningEffort === drafted?.reasoningEffort;
                      return (
                        <button
                          key={option.reasoningEffort}
                          type="button"
                          role="radio"
                          aria-label={option.reasoningEffort}
                          aria-checked={selected}
                          className={selected ? "is-selected" : ""}
                          disabled={disabled || switching || !canSelect(draftedModel?.id ?? "", drafted?.providerId ?? null)}
                          onClick={() => void apply(
                            draftedModel?.id ?? drafted?.modelId ?? "",
                            option.reasoningEffort,
                            drafted?.providerId ?? null
                          )}
                        >
                          <span>{reasoningEffortLabel(option.reasoningEffort)}</span>
                          {option.description ? <small>{option.description}</small> : null}
                          {selected ? <Check className="terminal-model-selection-check" size={14} strokeWidth={2.5} aria-hidden="true" /> : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </>
          )}
          {managed && (catalog?.status === "managed" || (catalog?.status === "unavailable" && catalog.lastAttemptAt)) ? (
            <small className="terminal-quick-model-count">
              {catalog.lastRefreshedAt ? (
                <>Last refreshed: <time dateTime={catalog.lastRefreshedAt}>{formatUserTime(catalog.lastRefreshedAt, { withDate: true })}</time></>
              ) : "Last refresh: not recorded"}
              {catalog.lastAttemptAt && (!catalog.lastRefreshedAt || catalog.lastAttemptAt > catalog.lastRefreshedAt) ? (
                <> · Last attempt: <time dateTime={catalog.lastAttemptAt}>{formatUserTime(catalog.lastAttemptAt, { withDate: true })}</time></>
              ) : null}
            </small>
          ) : null}
          {feedback ? (
            <div className={`terminal-model-feedback ${feedback.tone}`} role={feedback.tone === "bad" ? "alert" : "status"}>
              {feedback.message}
              {feedback.retry && onRefreshCatalog ? (
                <button
                  type="button"
                  className="terminal-model-feedback-retry"
                  disabled={refreshing}
                  onClick={() => {
                    setFeedback(null);
                    void refreshCatalog();
                  }}
                >
                  Retry
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
