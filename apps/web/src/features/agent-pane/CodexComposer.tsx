import { ArrowUp, Bot, Camera, File, FileVideo, Keyboard, Monitor, Paperclip, Plus, Sparkles, Square, Trash2, X } from "../ui-theme/app-icons.js";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { AgentPaneModelProvider, PaneCliModelSettings, PromptVariable } from "@space/contracts";
import { PromptVariableAutocomplete } from "../prompt-variables/PromptVariableAutocomplete.js";
import { PromptVariablesMenu } from "../prompt-variables/PromptVariablesMenu.js";
import {
  expandPromptVariables,
  filterPromptVariables,
  findActiveVariableToken,
  usePromptVariables,
  type PromptVariableToken
} from "../prompt-variables/prompt-variables-store.js";
import { CliShortcutsMenu } from "../terminal-pane/CliShortcutsMenu.js";
import { OSK_CLI_COMMANDS, type OskCliCommand } from "../osk-keyboard/cli-shortcuts.js";
import { api } from "../../api.js";
import { useDismissibleToolbarLayer } from "../../icon-toolbar.js";
import { useUiLanguage, uiText } from "../ui-language/ui-language.js";
import { VoiceInputButton } from "../voice-input/VoiceInputButton.js";
import {
  codexModelName,
  type CodexComposerAttachment,
  type CodexModelOption
} from "./codex-chat-types.js";
import {
  convertTextRange,
  createGreekInputState,
  detectKeyboardLayoutMismatch,
  enterAddsLine,
  isTouchOnlyDevice,
  handleEnglishKeyInput,
  handleGreekKeyInput,
  insertTextAtCursor,
  type LayoutMismatchDetection
} from "./greek-layout-converter.js";
import {
  isComposerLayoutIconVisible,
  isComposerSuggestionBarVisible,
  playLayoutSuggestionBeep,
  useKeyboardAutocorrectSettings,
  isLayoutDirectionEnabled
} from "../keyboard-autocorrect/keyboard-autocorrect-settings.js";

const OSK_CHAT_MODE_COMMANDS = OSK_CLI_COMMANDS.filter(command => Boolean(command.action) || command.id === "plan_progress" || command.id === "deploy" || command.id === "promote" || command.id === "clean_worktree");

type CodexModelCatalog = PaneCliModelSettings["models"];

const LazyCodexModelPicker = lazy(() =>
  import("../codex-model-picker/CodexModelPicker.js").then((module) => ({ default: module.CodexModelPicker }))
);
function ModelPickerLoadingFallback() {
  const language = useUiLanguage();
  return (
    <div className="terminal-model-picker">
      <button type="button" className="terminal-model-chip" aria-label={uiText(language, "Loading model selector")} disabled>
        <Bot aria-hidden="true" />
      </button>
    </div>
  );
}

export interface CodexComposerProps {
  /** "dot": the Dot pane's composer (+, message, mic, send); its model and permissions come from Settings → Dots. */
  variant?: "full" | "dot";
  snapshotRef?: { current: (() => string) | null };
  paneTitle: string;
  onShortcut?: (command: OskCliCommand) => void;
  isVisible?: boolean;
  disabledReason?: string | null;
  prompt: string;
  focusRequestKey?: number;
  restorePromptKey?: number;
  onPromptChange: (value: string) => void;
  attachments: CodexComposerAttachment[];
  onRemoveAttachment: (artifactId: string) => void;
  onClearAttachments: () => void;
  onVoice: () => void;
  onAddFiles?: () => void;
  onSetGoal?: () => void;
  onSetAcceptance?: () => void;
  hasAcceptance?: boolean;
  onVisualContext?: (source: "screen" | "camera") => void;
  onVoicePrewarm?: () => void;
  voiceActive: boolean;
  voiceDisabled: boolean;
  isRunning: boolean;
  canSend: boolean;
  canInterrupt: boolean;
  canSelectModel: boolean;
  pending: boolean;
  onSend: (message?: string) => void;
  onStop: () => void;
  modelCatalog: CodexModelCatalog;
  modelOptions: CodexModelOption[];
  modelProviders: AgentPaneModelProvider[];
  selectedModelConfigId: string | null;
  onRefreshModelCatalog?: () => Promise<void>;
  onModelConfigChange: (modelConfigId: string) => Promise<string | null>;
}

function selectedModel(
  modelOptions: CodexModelOption[],
  selectedModelConfigId: string | null
): NonNullable<PaneCliModelSettings["current"]> | null {
  const option = modelOptions.find((candidate) => candidate.id === selectedModelConfigId);
  const modelId = option ? codexModelName(option).trim() : "";
  const reasoningEffort = option?.reasoningKey?.trim() ?? "";
  return modelId && reasoningEffort ? { modelId, reasoningEffort } : null;
}

function attachmentName(attachment: CodexComposerAttachment): string {
  return String(attachment.metadata.originalFilename ?? attachment.metadata.storedFilename ?? attachment.id);
}

function attachmentKind(attachment: CodexComposerAttachment): "image" | "video" | "file" {
  if (attachment.kind === "IMAGE" || attachment.mimeType.startsWith("image/")) return "image";
  if (attachment.kind === "VIDEO" || attachment.mimeType.startsWith("video/")) return "video";
  return "file";
}

export function CodexComposer({
  variant = "full",
  snapshotRef,
  paneTitle,
  onShortcut,
  isVisible = true,
  disabledReason = null,
  prompt,
  focusRequestKey = 0,
  restorePromptKey = 0,
  onPromptChange,
  attachments,
  onRemoveAttachment,
  onClearAttachments,
  onVoice,
  onAddFiles,
  onSetGoal,
  onSetAcceptance,
  hasAcceptance = false,
  onVisualContext,
  onVoicePrewarm,
  voiceActive,
  voiceDisabled,
  isRunning,
  canSend,
  canInterrupt,
  canSelectModel,
  pending,
  onSend,
  onStop,
  modelCatalog,
  modelOptions,
  modelProviders,
  selectedModelConfigId,
  onRefreshModelCatalog,
  onModelConfigChange
}: CodexComposerProps) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const promptRef = useRef<HTMLTextAreaElement | null>(null);
  const resizeTextarea = useCallback(() => {
    if (typeof CSS !== "undefined" && Boolean(CSS.supports?.("field-sizing", "content"))) return;
    const textarea = promptRef.current;
    if (!textarea) return;
    if (textarea.scrollHeight > textarea.clientHeight) {
      textarea.style.height = String(Math.min(textarea.scrollHeight, 160)) + "px";
    }
  }, []);

  const resetTextareaHeight = useCallback(() => {
    if (typeof CSS !== "undefined" && Boolean(CSS.supports?.("field-sizing", "content"))) return;
    const textarea = promptRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    if (textarea.value) {
      textarea.style.height = String(Math.min(textarea.scrollHeight, 160)) + "px";
    }
  }, []);

  const lastFocusRequestKeyRef = useRef(focusRequestKey);
  const lastRestorePromptKeyRef = useRef(restorePromptKey);
  const initialPromptRef = useRef(prompt);
  const lastEmittedPromptRef = useRef(prompt);
  const restorePromptFocusRef = useRef(false);
  const isComposingRef = useRef(false);
  const debounceTimerRef = useRef<number | null>(null);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const addMenuRef = useRef<HTMLDivElement>(null);
  useDismissibleToolbarLayer({ containerRef: addMenuRef, active: addMenuOpen, onDismiss: () => setAddMenuOpen(false) });
  const [hasText, setHasText] = useState(() => Boolean(initialPromptRef.current.trim()));
  const [layoutSuggestion, setLayoutSuggestion] = useState<LayoutMismatchDetection | null>(null);
  const dismissedLayoutTextRef = useRef<string | null>(null);
  const { settings: autocorrectSettings } = useKeyboardAutocorrectSettings();
  const prevLayoutSuggestionRef = useRef(false);
  const [typingLayoutMode, setTypingLayoutMode] = useState<"el" | "en" | null>(null);
  const greekInputStateRef = useRef(createGreekInputState(false));

  const setTypingMode = useCallback((mode: "el" | "en" | null) => {
    setTypingLayoutMode(mode);
    greekInputStateRef.current.enabled = mode === "el";
    if (mode) {
      try {
        const desktop = (window as unknown as { spaceDesktop?: { switchKeyboardLayout?: (mode: "el" | "en") => Promise<unknown> } }).spaceDesktop;
        if (typeof desktop?.switchKeyboardLayout === "function") {
          desktop.switchKeyboardLayout(mode).catch(() => {});
        }
      } catch { /* desktop bridge failed: the in-app layout still switches */ }
    }
  }, []);

  const layoutCheckDebounceRef = useRef<number | null>(null);

  const checkLayoutMismatch = useCallback((text: string, immediate?: boolean) => {
    if (layoutCheckDebounceRef.current !== null) {
      window.clearTimeout(layoutCheckDebounceRef.current);
      layoutCheckDebounceRef.current = null;
    }
    if (!autocorrectSettings.enabled || !text.trim() || text === dismissedLayoutTextRef.current) {
      setLayoutSuggestion(null);
      return;
    }
    const runCheck = () => {
      layoutCheckDebounceRef.current = null;
      const detection = detectKeyboardLayoutMismatch(text);
      const isLangSupported = isLayoutDirectionEnabled(autocorrectSettings.supportedLanguages, detection.direction);

      if (detection.hasMismatch && detection.confidence >= 0.85 && isLangSupported) {
        setLayoutSuggestion(detection);
      } else {
        setLayoutSuggestion(null);
      }
    };
    const isTest = typeof process !== "undefined" && (process.env?.NODE_ENV === "test" || process.env?.VITEST === "true");
    if (immediate || isTest) {
      runCheck();
    } else {
      layoutCheckDebounceRef.current = window.setTimeout(runCheck, 180);
    }
  }, [autocorrectSettings.enabled, autocorrectSettings.supportedLanguages]);

  useEffect(() => {
    if (layoutSuggestion && !prevLayoutSuggestionRef.current) {
      if (autocorrectSettings.enabled && autocorrectSettings.soundEnabled) {
        playLayoutSuggestionBeep();
      }
    }
    prevLayoutSuggestionRef.current = Boolean(layoutSuggestion);
  }, [layoutSuggestion, autocorrectSettings.enabled, autocorrectSettings.soundEnabled]);

  const applyLayoutFix = useCallback((explicitReplacement?: string) => {
    const textarea = promptRef.current;
    if (!textarea) return;
    const currentVal = textarea.value;
    if (!currentVal) return;
    dismissedLayoutTextRef.current = null;

    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (layoutCheckDebounceRef.current !== null) {
      window.clearTimeout(layoutCheckDebounceRef.current);
      layoutCheckDebounceRef.current = null;
    }

    let targetText = explicitReplacement;

    if (explicitReplacement !== undefined) {
      textarea.value = explicitReplacement;
      lastEmittedPromptRef.current = explicitReplacement;
      setHasText(Boolean(explicitReplacement.trim()));
      setLayoutSuggestion(null);
      onPromptChange(explicitReplacement);
      resizeTextarea();
      textarea.focus();
    } else {
      const selStart = textarea.selectionStart ?? 0;
      const selEnd = textarea.selectionEnd ?? 0;
      const converted = convertTextRange(currentVal, selStart, selEnd, "toggle");
      targetText = converted.newText;
      textarea.value = converted.newText;
      lastEmittedPromptRef.current = converted.newText;
      textarea.setSelectionRange(converted.newStart, converted.newEnd);
      setHasText(Boolean(converted.newText.trim()));
      setLayoutSuggestion(null);
      onPromptChange(converted.newText);
      resizeTextarea();
      textarea.focus();
    }

    const isGreekTarget = /[\u0370-\u03FF]/.test(targetText ?? "");
    const changed = targetText !== currentVal;
    console.log("[GreekLayoutComposer] applyLayoutFix executed:", {
      original: currentVal,
      targetText,
      changed,
      isGreekTarget
    });
    if (changed) {
      setTypingMode(isGreekTarget ? "el" : "en");
    } else {
      const nextMode = typingLayoutMode === "el" ? "en" : "el";
      setTypingMode(nextMode);
    }
  }, [onPromptChange, resizeTextarea, setTypingMode, typingLayoutMode]);

  const { variables: promptVariables, settings: promptVariablesSettings } = usePromptVariables();
  const [variablesManagerOpen, setVariablesManagerOpen] = useState(false);
  const [variablesManagerInitialName, setVariablesManagerInitialName] = useState("");
  const [selectedVariableIndex, setSelectedVariableIndex] = useState(0);
  const [activeVariableToken, setActiveVariableToken] = useState<PromptVariableToken | null>(null);
  const dismissedVariableTokenRef = useRef<string | null>(null);

  const checkVariableToken = useCallback(() => {
    if (!promptVariablesSettings.enabled) {
      setActiveVariableToken(null);
      return;
    }
    const textarea = promptRef.current;
    if (!textarea) return;
    const cursorPos = textarea.selectionStart ?? 0;
    const textBeforeCursor = textarea.value.slice(0, cursorPos);
    const token = findActiveVariableToken(textBeforeCursor);
    if (!token || token.token === dismissedVariableTokenRef.current) {
      setActiveVariableToken(null);
    } else {
      setActiveVariableToken(token);
    }
  }, [promptVariablesSettings.enabled]);

  const filteredVariables = useMemo(() => {
    if (!activeVariableToken) return [];
    return filterPromptVariables(promptVariables, activeVariableToken.query);
  }, [promptVariables, activeVariableToken]);

  useEffect(() => {
    if (!activeVariableToken) {
      dismissedVariableTokenRef.current = null;
      setSelectedVariableIndex(0);
    }
  }, [activeVariableToken]);

  const handleSelectPromptVariable = useCallback((variable: PromptVariable) => {
    const textarea = promptRef.current;
    if (!textarea || !activeVariableToken) return;
    const cursorPos = textarea.selectionStart ?? 0;
    const text = textarea.value;
    const tokenLen = activeVariableToken.token.length;
    const startPos = Math.max(0, cursorPos - tokenLen);
    const tagText = `#${variable.name} `;
    const newText = text.slice(0, startPos) + tagText + text.slice(cursorPos);
    const newCursorPos = startPos + tagText.length;
    textarea.value = newText;
    lastEmittedPromptRef.current = newText;
    textarea.setSelectionRange(newCursorPos, newCursorPos);
    setHasText(Boolean(newText.trim()));
    onPromptChange(newText);
    resizeTextarea();
    dismissedVariableTokenRef.current = tagText.trim();
    setActiveVariableToken(null);
    setSelectedVariableIndex(0);
    textarea.focus();
  }, [activeVariableToken, onPromptChange, resizeTextarea]);

  const modelSettings = useMemo<PaneCliModelSettings | null>(() => {
    // A provider with an unavailable catalog must not hide the picker: the working
    // providers stay selectable so the user can switch away from the inactive one.
    if (!modelCatalog.length && !modelProviders.some((provider) => provider.models.length > 0)) return null;
    return {
      sessionId: "native-chat-model-picker",
      threadId: null,
      current: selectedModel(modelOptions, selectedModelConfigId),
      models: modelCatalog,
      controlMode: "DIRECT",
      isTurnActive: isRunning
    };
  }, [isRunning, modelCatalog, modelOptions, modelProviders, selectedModelConfigId]);
  const isDisabled = Boolean(disabledReason);
  const disabledTitle = disabledReason ?? undefined;

  useEffect(() => {
    if (focusRequestKey === lastFocusRequestKeyRef.current) return;
    lastFocusRequestKeyRef.current = focusRequestKey;
    if (isVisible && !isDisabled) promptRef.current?.focus();
  }, [focusRequestKey, isVisible, isDisabled]);

  useEffect(() => {
    const textarea = promptRef.current;
    if (!textarea) return;
    if (lastRestorePromptKeyRef.current !== restorePromptKey) {
      lastRestorePromptKeyRef.current = restorePromptKey;
      if (debounceTimerRef.current !== null) window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
      textarea.value = prompt;
      lastEmittedPromptRef.current = prompt;
      setHasText(Boolean(prompt.trim()));
      checkLayoutMismatch(prompt);
      resetTextareaHeight();
      return;
    }
    if (prompt === "") {
      if (textarea.value !== "") {
        textarea.value = "";
      }
      lastEmittedPromptRef.current = "";
      setHasText(false);
      setLayoutSuggestion(null);
      resetTextareaHeight();
    } else if (prompt !== lastEmittedPromptRef.current && document.activeElement !== textarea && textarea.value !== prompt) {
      textarea.value = prompt;
      lastEmittedPromptRef.current = prompt;
      setHasText(Boolean(prompt.trim()));
      checkLayoutMismatch(prompt);
      resetTextareaHeight();
    }
    // An immediate submit can batch the debounced draft and its reset to the
    // same empty prop. The pending transition must still clear the DOM value.
  }, [prompt, pending, restorePromptKey, checkLayoutMismatch, resetTextareaHeight]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      if (layoutCheckDebounceRef.current !== null) {
        window.clearTimeout(layoutCheckDebounceRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (pending || !restorePromptFocusRef.current) return;
    restorePromptFocusRef.current = false;
    promptRef.current?.focus();
  }, [pending]);

  useEffect(() => {
    if (!snapshotRef) return;
    const snapshot = () => {
      if (debounceTimerRef.current !== null) window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
      const value = promptRef.current?.value ?? prompt;
      lastEmittedPromptRef.current = value;
      onPromptChange(value);
      return value;
    };
    snapshotRef.current = snapshot;
    return () => { if (snapshotRef.current === snapshot) snapshotRef.current = null; };
  }, [snapshotRef, onPromptChange, prompt]);

  const canSubmit = !isDisabled && !pending && !isRunning && (attachments.length > 0 || hasText || canSend);

  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (layoutCheckDebounceRef.current !== null) {
      window.clearTimeout(layoutCheckDebounceRef.current);
      layoutCheckDebounceRef.current = null;
    }
    let currentValue = promptRef.current?.value ?? "";
    if (autocorrectSettings.enabled) {
      const layoutCheck = detectKeyboardLayoutMismatch(currentValue);
      const isLangSupported = isLayoutDirectionEnabled(autocorrectSettings.supportedLanguages, layoutCheck.direction);
      if (!layoutCheck.requiresConfirmation && layoutCheck.hasMismatch && layoutCheck.confidence >= 0.90 && layoutCheck.direction === "toGreek" && isLangSupported) {
        currentValue = layoutCheck.convertedText;
        if (promptRef.current) {
          promptRef.current.value = currentValue;
        }
        setLayoutSuggestion(null);
      }
    }
    if (promptVariablesSettings.enabled && promptVariablesSettings.autoExpandOnSubmit && promptVariables.length > 0) {
      const expanded = expandPromptVariables(currentValue, promptVariables, { autoUnescape: true });
      if (expanded !== currentValue) {
        currentValue = expanded;
        if (promptRef.current) {
          promptRef.current.value = currentValue;
        }
      }
    }
    const canDoSubmit = !isDisabled && !pending && !isRunning && (attachments.length > 0 || Boolean(currentValue.trim()) || canSend);
    if (canDoSubmit) {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      lastEmittedPromptRef.current = currentValue;
      onPromptChange(currentValue);
      restorePromptFocusRef.current = true;
      onSend(currentValue.trim());
    }
  }

  function handlePromptKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (activeVariableToken) {
      if (filteredVariables.length > 0) {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          setSelectedVariableIndex((prev) => (prev + 1) % filteredVariables.length);
          return;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          setSelectedVariableIndex((prev) => (prev - 1 + filteredVariables.length) % filteredVariables.length);
          return;
        }
        if (event.key === "Enter" || event.key === "Tab") {
          event.preventDefault();
          const picked = filteredVariables[selectedVariableIndex] ?? filteredVariables[0];
          if (picked) {
            handleSelectPromptVariable(picked);
          }
          return;
        }
      }
      if (event.key === "Escape") {
        event.preventDefault();
        dismissedVariableTokenRef.current = activeVariableToken.token;
        setActiveVariableToken(null);
        return;
      }
    }
    const isGKey = event.code === "KeyG" || event.key.toLowerCase() === "g" || event.key === "γ" || event.key === "Γ" || event.key === "©";
    if (autocorrectSettings.enabled && (event.altKey || (event.ctrlKey && event.shiftKey)) && isGKey) {
      event.preventDefault();
      if (layoutCheckDebounceRef.current !== null) {
        window.clearTimeout(layoutCheckDebounceRef.current);
        layoutCheckDebounceRef.current = null;
      }
      const textarea = promptRef.current;
      console.log("[GreekLayoutComposer] Alt+G pressed:", {
        hasSuggestion: Boolean(layoutSuggestion),
        currentValue: textarea?.value,
        mode: typingLayoutMode ?? "none"
      });
      const activeSuggestion = layoutSuggestion || (textarea?.value ? detectKeyboardLayoutMismatch(textarea.value) : null);
      if (activeSuggestion && activeSuggestion.hasMismatch) {
        applyLayoutFix(activeSuggestion.convertedText);
      } else if (textarea && textarea.value.trim()) {
        applyLayoutFix();
      } else {
        const nextMode = typingLayoutMode === "el" ? "en" : "el";
        setTypingMode(nextMode);
      }
      return;
    }
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && !isComposingRef.current && !enterAddsLine(event.nativeEvent)) {
      event.preventDefault();
      submit();
      return;
    }
    if (typingLayoutMode === "el" && greekInputStateRef.current.enabled && promptRef.current) {
      const textarea = promptRef.current;
      const handled = handleGreekKeyInput(event, greekInputStateRef.current, (char) => {
        insertTextAtCursor(textarea, char);
        setHasText(Boolean(textarea.value.trim()));
        checkLayoutMismatch(textarea.value);
        resizeTextarea();
      });
      if (handled) return;
    } else if (typingLayoutMode === "en" && promptRef.current) {
      const textarea = promptRef.current;
      const handled = handleEnglishKeyInput(event, (char) => {
        insertTextAtCursor(textarea, char);
        setHasText(Boolean(textarea.value.trim()));
        checkLayoutMismatch(textarea.value);
        resizeTextarea();
      });
      if (handled) return;
    }
  }

  async function switchModel(modelId: string, reasoningEffort: string, providerId: string | null) {
    if (isDisabled) {
      throw new Error(disabledReason ?? t("Codex is disabled."));
    }
    const targetProvider = providerId === null
      ? null
      : modelProviders.find((provider) => provider.providerId === providerId) ?? null;
    if (providerId !== null && !targetProvider) {
      throw new Error(t("The selected model provider is unavailable."));
    }
    let optionId: string;
    if (targetProvider) {
      const model = targetProvider.models.find((candidate) => candidate.id === modelId);
      if (!model) {
        throw new Error(t("The selected model configuration is unavailable for this provider."));
      }
      optionId = `${targetProvider.configIdPrefix}${model.id}|${reasoningEffort}`;
    } else {
      const option = modelOptions.find(
        (candidate) => codexModelName(candidate) === modelId && candidate.reasoningKey === reasoningEffort
      );
      if (!option) {
        throw new Error(t("The selected Codex model configuration is unavailable."));
      }
      optionId = option.id;
    }
    const normalizedModelConfigId = await onModelConfigChange(optionId);
    const normalizedOption = modelOptions.find((candidate) => candidate.id === normalizedModelConfigId);
    const normalizedModelId = normalizedOption ? codexModelName(normalizedOption).trim() : "";
    const normalizedReasoningEffort = normalizedOption?.reasoningKey?.trim() ?? "";
    if (!normalizedModelId || !normalizedReasoningEffort) {
      if (targetProvider && normalizedModelConfigId?.startsWith(targetProvider.configIdPrefix)) {
        const rest = normalizedModelConfigId.slice(targetProvider.configIdPrefix.length);
        const pipe = rest.lastIndexOf("|");
        return {
          current: {
            modelId: pipe > 0 ? rest.slice(0, pipe) : rest,
            reasoningEffort: pipe > 0 ? rest.slice(pipe + 1) : reasoningEffort
          },
          message: null
        };
      }
      throw new Error(t("The server returned an unavailable Codex model configuration."));
    }
    return {
      current: { modelId: normalizedModelId, reasoningEffort: normalizedReasoningEffort },
      message: null
    };
  }

  return (
    <form className="codex-composer" data-variant={variant} onSubmit={submit} title={disabledTitle} onKeyDown={(event) => { if (event.key === "Escape") { setAddMenuOpen(false); } }}>
      {attachments.length ? (
        <div className="codex-attachments" aria-label={t("Attachments {pane}", { pane: paneTitle })}>
          {attachments.map((artifact) => {
            const kind = attachmentKind(artifact);
            const name = attachmentName(artifact);
            const extension = name.includes(".") ? name.split(".").at(-1)?.toUpperCase() : kind.toUpperCase();
            return (
              <div className={`codex-attachment-card ${kind}`} data-attachment-kind={kind} key={artifact.id}>
                {kind === "image" ? (
                  <img src={api.artifactFileUrl(artifact.id)} alt={name} loading="lazy" />
                ) : (
                  <div className="codex-attachment-file">
                    {kind === "video" ? <FileVideo aria-hidden="true" /> : <File aria-hidden="true" />}
                    <span><strong>{name}</strong><small>{extension} · {t("{count} bytes", { count: artifact.byteSize.toLocaleString() })}</small></span>
                  </div>
                )}
                <button
                  type="button"
                  className="codex-attachment-remove"
                  onClick={() => onRemoveAttachment(artifact.id)}
                  aria-label={t("Remove attachment {name}", { name })}
                  title={disabledTitle ?? t("Remove attachment")}
                  disabled={isDisabled}
                >
                  <X aria-hidden="true" />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            className="codex-attachments-clear"
            onClick={onClearAttachments}
            aria-label={t("Clear all attachments")}
            title={disabledTitle ?? t("Clear all attachments")}
            disabled={isDisabled}
          >
            <Trash2 aria-hidden="true" />
          </button>
        </div>
      ) : null}
      {layoutSuggestion && isComposerSuggestionBarVisible(autocorrectSettings) ? (
        <div className="codex-layout-suggestion" role="status" aria-live="polite">
          <Keyboard aria-hidden="true" style={{ width: 14, height: 14, flexShrink: 0 }} />
          <span className="codex-layout-suggestion-label">
            {t("Wrong layout? Convert to:")} <strong>{layoutSuggestion.convertedText.length > 48 ? layoutSuggestion.convertedText.slice(0, 48) + "…" : layoutSuggestion.convertedText}</strong>
          </span>
          <button
            type="button"
            className="codex-layout-apply-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyLayoutFix(layoutSuggestion.convertedText)}
            title={t("Apply layout conversion (Alt+G)")}
          >
            {t("Fix (Alt+G)")}
          </button>
          <button
            type="button"
            className="codex-layout-dismiss-btn"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              dismissedLayoutTextRef.current = promptRef.current?.value ?? "";
              setLayoutSuggestion(null);
            }}
            aria-label={t("Dismiss layout suggestion")}
          >
            <X aria-hidden="true" style={{ width: 14, height: 14 }} />
          </button>
        </div>
      ) : null}
      {activeVariableToken ? (
        <PromptVariableAutocomplete
          query={activeVariableToken.query}
          selectedIndex={selectedVariableIndex}
          onSelect={handleSelectPromptVariable}
          onClose={() => {
            dismissedVariableTokenRef.current = activeVariableToken.token;
            setActiveVariableToken(null);
          }}
          onOpenManager={(initialName) => {
            setVariablesManagerInitialName(initialName ?? "");
            setVariablesManagerOpen(true);
          }}
          onHighlightIndex={setSelectedVariableIndex}
        />
      ) : null}
      <textarea
        ref={promptRef}
        name="agent-message"
        aria-label={t("Message {pane}", { pane: paneTitle })}
        defaultValue={initialPromptRef.current}
        onCompositionStart={() => {
          isComposingRef.current = true;
        }}
        onCompositionEnd={(event) => {
          isComposingRef.current = false;
          const value = event.currentTarget.value;
          const hasNow = Boolean(value.trim());
          if (hasNow !== hasText) {
            setHasText(hasNow);
          }
          lastEmittedPromptRef.current = value;
          checkLayoutMismatch(value);
          checkVariableToken();
          if (debounceTimerRef.current !== null) {
            window.clearTimeout(debounceTimerRef.current);
          }
          debounceTimerRef.current = window.setTimeout(() => {
            onPromptChange(value);
          }, 1000);
        }}
        onBlur={(event) => {
          if (debounceTimerRef.current !== null) {
            window.clearTimeout(debounceTimerRef.current);
            debounceTimerRef.current = null;
          }
          const val = event.currentTarget.value;
          lastEmittedPromptRef.current = val;
          onPromptChange(val);
          resetTextareaHeight();
        }}
        onChange={(event) => {
          const value = event.target.value;
          const hasNow = Boolean(value.trim());
          if (hasNow !== hasText) {
            setHasText(hasNow);
          }
          lastEmittedPromptRef.current = value;
          checkLayoutMismatch(value);
          checkVariableToken();
          resizeTextarea();
          if (debounceTimerRef.current !== null) {
            window.clearTimeout(debounceTimerRef.current);
          }
          debounceTimerRef.current = window.setTimeout(() => {
            onPromptChange(value);
          }, 1000);
        }}
        onClick={checkVariableToken}
        onKeyUp={checkVariableToken}
        onSelect={checkVariableToken}
        onKeyDown={handlePromptKeyDown}
        placeholder={variant === "dot" ? t("Send a message") : t("Ask anything, or give me a goal…")}
        rows={1}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        enterKeyHint={isTouchOnlyDevice() ? "enter" : "send"}
        data-gramm="false"
        data-enable-grammarly="false"
        disabled={pending || isDisabled}
        title={disabledTitle}
      />
      <div className="codex-composer-toolbar" aria-label={t("Agent composer controls {pane}", { pane: paneTitle })}>
        {onAddFiles ? <button type="button" className="room-agent-add-trigger" aria-label={t("Add files or set a goal")} aria-expanded={addMenuOpen} disabled={isDisabled || pending} data-toolbar-layer={addMenuOpen || undefined} onClick={() => { setAddMenuOpen(value => !value); }}><Plus aria-hidden="true" /></button> : null}
        {addMenuOpen && onAddFiles ? <div ref={addMenuRef} className="room-agent-add-menu" role="group" aria-label={t("Add to conversation")}>
          <button type="button" onClick={() => { setAddMenuOpen(false); onAddFiles(); }}><Paperclip aria-hidden="true" /><span><strong>{t("Files")}</strong><small>{t("Attach a document or image")}</small></span></button>
          {onSetGoal ? <button type="button" onClick={() => { setAddMenuOpen(false); onSetGoal(); }}><Sparkles aria-hidden="true" /><span><strong>{t("Set a goal")}</strong><small>{t("Keep the objective in this chat")}</small></span></button> : null}
          {onSetAcceptance ? <button type="button" onClick={() => { setAddMenuOpen(false); onSetAcceptance(); }}><Sparkles aria-hidden="true" /><span><strong>{hasAcceptance ? t("Edit result check") : t("Result check")}</strong><small>{t("Check the next answer against expected text")}</small></span></button> : null}
          {onVisualContext ? <><button type="button" onClick={() => { setAddMenuOpen(false); onVisualContext("screen"); }}><Monitor aria-hidden="true" /><span><strong>{t("Screen")}</strong><small>{t("Attach a screenshot you select")}</small></span></button><button type="button" onClick={() => { setAddMenuOpen(false); onVisualContext("camera"); }}><Camera aria-hidden="true" /><span><strong>{t("Camera")}</strong><small>{t("Attach a photo you select")}</small></span></button></> : null}
        </div> : null}
        {isComposerLayoutIconVisible(autocorrectSettings) ? (
          <button
            type="button"
            className={`codex-layout-toggle ${layoutSuggestion ? "has-suggestion" : ""} ${typingLayoutMode === "el" ? "is-greek-active" : ""} ${typingLayoutMode === "en" ? "is-english-active" : ""}`}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const textarea = promptRef.current;
              console.log("[GreekLayoutComposer] Toolbar layout toggle clicked:", {
                hasSuggestion: Boolean(layoutSuggestion),
                currentValue: textarea?.value,
                mode: typingLayoutMode ?? "none"
              });
              if (layoutSuggestion) {
                applyLayoutFix(layoutSuggestion.convertedText);
              } else if (textarea && textarea.value.trim()) {
                applyLayoutFix();
              } else {
                const nextMode = typingLayoutMode === "el" ? "en" : "el";
                setTypingMode(nextMode);
              }
            }}
            aria-label={t("Fix keyboard layout (Alt+G) {pane}", { pane: paneTitle })}
            title={
              layoutSuggestion
                ? t("Fix layout: \"{text}\" (Alt+G)", { text: layoutSuggestion.convertedText })
                : typingLayoutMode === "el"
                  ? t("Keyboard layout: Greek (EL) active · Press Alt+G to switch to English")
                  : typingLayoutMode === "en"
                    ? t("Keyboard layout: English (EN) active · Press Alt+G to switch to Greek")
                    : t("Fix keyboard layout (Alt+G) · Convert EN ⇄ EL")
            }
            disabled={isDisabled || pending}
          >
            <Keyboard aria-hidden="true" />
            {typingLayoutMode === "el" ? (
              <span className="codex-layout-badge" aria-label={t("Greek layout active")}>EL</span>
            ) : typingLayoutMode === "en" ? (
              <span className="codex-layout-badge is-en" aria-label={t("English layout active")}>EN</span>
            ) : null}
          </button>
        ) : null}
        {onShortcut ? <CliShortcutsMenu active={isVisible} disabled={isDisabled || pending || isRunning} onCommand={onShortcut} commands={OSK_CHAT_MODE_COMMANDS} /> : null}
        {variant !== "dot" || variablesManagerOpen ? <PromptVariablesMenu
          disabled={isDisabled || pending}
          active={isVisible}
          paneTitle={paneTitle}
          initialName={variablesManagerInitialName}
          open={variablesManagerOpen}
          onOpenChange={(nextOpen) => {
            setVariablesManagerOpen(nextOpen);
            if (!nextOpen) setVariablesManagerInitialName("");
          }}
          onInsertVariable={(variable) => {
            const textarea = promptRef.current;
            if (textarea) {
              const tagText = `#${variable.name} `;
              insertTextAtCursor(textarea, tagText);
              const newVal = textarea.value;
              lastEmittedPromptRef.current = newVal;
              setHasText(Boolean(newVal.trim()));
              onPromptChange(newVal);
              resizeTextarea();
              textarea.focus();
              // Insert sends at once, like the CLI pane; while a turn runs the tag just stays in the draft.
              submit();
            }
          }}
        /> : null}
        <div className="codex-composer-spacer" />
        <VoiceInputButton label={paneTitle} active={voiceActive} disabled={voiceDisabled || isDisabled} onClick={onVoice} onPrewarm={onVoicePrewarm} />
        {variant === "dot" ? null : modelSettings ? (
          <span title={disabledTitle}>
            <Suspense fallback={<ModelPickerLoadingFallback />}>
              <LazyCodexModelPicker compact settings={modelSettings} providers={modelProviders} disabled={isDisabled || pending || isRunning || !canSelectModel} allowSelectionWithoutCurrent onRefreshCatalog={onRefreshModelCatalog} onSwitch={switchModel} />
            </Suspense>
          </span>
        ) : <button type="button" className="codex-model-unavailable" aria-label={t("Codex model unavailable {pane}", { pane: paneTitle })} title={disabledTitle ?? t("Codex model catalog unavailable")} disabled><Bot aria-hidden="true" /></button>}
        <button
          type={isRunning ? "button" : "submit"}
          className="codex-send"
          onClick={isRunning ? onStop : undefined}
          disabled={isDisabled || (isRunning ? !canInterrupt || pending : !canSubmit || pending)}
          title={disabledTitle}
          aria-label={t(isRunning ? "Stop {pane}" : "Send {pane}", { pane: paneTitle })}
        >{isRunning ? <Square aria-hidden="true" fill="currentColor" /> : <ArrowUp aria-hidden="true" />}</button>
      </div>
    </form>
  );
}
