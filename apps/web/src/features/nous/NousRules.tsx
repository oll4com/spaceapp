import { useCallback, useEffect, useState } from "react";
import type { NousRule, NousRuleAnswer, NousRuleFinding, NousRulesView } from "@space/contracts";
import { useKeptState } from "../copilot-kit/kept-answers.js";
import { api } from "../../api.js";
import { formatUserTime } from "../date-time-settings/date-time-settings.js";
import { DockButton, DockSearch, DockState } from "../dock-kit/DockKit.js";
import { ListChecks } from "../ui-theme/app-icons.js";
import { uiText, useUiLanguage } from "../ui-language/ui-language.js";
import { keepSame } from "./keep-same.js";
import { startVisiblePoll } from "../../use-pane-polling.js";

/**
 * Rules (operator 17/12): the operator's rules from Space Memory and the rule review's findings (apps/api/src/nous/rule-review.ts).
 * A finding is answered here or on its decision: apply the fix, keep the rules, or save the operator's own wording in their place.
 */
const POLL_MS = 20_000;
const RUNNING_POLL_MS = 3_000;
export const KIND_LABELS: Record<NousRuleFinding["kind"], string> = { CONFLICT: "Conflict", DUPLICATE: "Duplicate", UNCLEAR: "Unclear", TOO_BROAD: "Too broad",
  NOT_A_RULE: "Not a rule", OUTDATED: "Outdated", HARMFUL: "Causes problems", MISAPPLIED: "Applied wrongly",
  NEW: "New rule", RESTATE: "Restated" };
const STATUS_LABELS: Record<NousRuleFinding["status"], string> = { OPEN: "Open", APPLIED: "Fix applied", KEPT: "Kept", REWORDED: "Your wording", UNDONE: "Undone" };
const messageOf = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

/** `base`: the rules' API (Nous's, or a copilot's such as /api/mail-copilot/rule-review). */
export function NousRules({ active, base }: { active: boolean; base?: string }) {
  const language = useUiLanguage();
  const t = (text: string, vars?: Record<string, string | number>) => uiText(language, text, vars);
  const [view, setView] = useKeptState<NousRulesView>(`rules.${base ?? "nous"}`);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const load = useCallback(async () => {
    try { setView(keepSame<NousRulesView | null>(await api.nousRules(base))); setError(null); } catch (failure) { setError(messageOf(failure, "The rules could not be loaded.")); }
  }, [base, setView]);
  const running = view?.review.running ?? false;
  useEffect(() => {
    if (!active) return;
    void load();
    return startVisiblePoll(() => void load(), running ? RUNNING_POLL_MS : POLL_MS);
  }, [active, load, running]);

  if (error && !view) return <div className="nous-decisions nous-rules"><p role="alert">{t(error)}</p><DockButton onClick={() => void load()}>{t("Retry")}</DockButton></div>;
  if (!view) return <div className="nous-decisions nous-rules"><DockState kind="loading" title={t("Loading the rules")} /></div>;
  const byId = new Map(view.rules.map((rule) => [rule.id, rule]));
  const open = view.findings.filter((finding) => finding.status === "OPEN");
  const answered = view.findings.filter((finding) => finding.status !== "OPEN");
  const flagged = new Set(open.flatMap((finding) => finding.ruleIds));
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = view.rules.filter((rule) => words.every((word) => `${rule.title}\n${rule.body}\n${rule.id}`.toLowerCase().includes(word)));
  const review = async () => { try { await api.nousRuleReview(base); await load(); } catch (failure) { setError(messageOf(failure, "The review could not start.")); } };
  return (
    <div className="nous-decisions nous-rules">
      {error ? <p role="alert">{t(error)}</p> : null}
      <section className="nous-rules-status" aria-label={t("Rule review")}>
        <p>{t("{reviewed} of {total} rules reviewed", { reviewed: view.review.reviewed, total: view.rules.length })}
          {view.review.at ? ` · ${t("last review {when}", { when: formatUserTime(view.review.at) })}` : ""}
          {view.review.status === "FAILED" ? ` · ${t("failed: {error}", { error: view.review.error ?? "" })}` : ""}</p>
        {view.canReview ? <DockButton busy={running} disabled={running} onClick={() => void review()}>{running ? t("Reviewing…") : t("Review now")}</DockButton> : null}
      </section>
      {view.canReview ? (
        <section aria-label={t("Problems found")}>
          <h3>{t("Problems found")} · {open.length}</h3>
          {open.length === 0 ? <p className="nous-muted">{t("No open problems. The review reads the rules in batches of related rules and asks you here and in the Inbox.")}</p> : null}
          <div className="nous-rule-grid">{open.map((finding) => <Finding key={finding.id} finding={finding} rules={byId} t={t} onDone={load} base={base} />)}</div>
          {answered.length ? (
            <details className="nous-rules-answered">
              <summary>{t("Answered")} · {answered.length}</summary>
              <div className="nous-rule-grid">{answered.map((finding) => <Finding key={finding.id} finding={finding} rules={byId} t={t} onDone={load} base={base} />)}</div>
            </details>
          ) : null}
        </section>
      ) : null}
      <section aria-label={t("Your rules")}>
        <h3>{t("Your rules")} · {view.rules.length}</h3>
        <DockSearch value={query} onChange={setQuery} label={t("Search the rules")} placeholder={t("Search the rules")} />
        {view.rules.length === 0 ? <DockState kind="empty" icon={ListChecks} title={t("No rules yet")}
          detail={t("A rule you give Nous in the chat waits here until the review writes it narrowly, with your words and why you gave it.")} /> : null}
        <div className="nous-rule-grid">{shown.map((rule) => <Rule key={rule.id} rule={rule} flagged={flagged.has(rule.id)} t={t} />)}</div>
      </section>
    </div>
  );
}

type T = (text: string, vars?: Record<string, string | number>) => string;
function Rule({ rule, flagged, t }: { rule: NousRule; flagged: boolean; t: T }) {
  return (
    <details className="nous-rule">
      <summary><time dateTime={rule.date}>{rule.date}</time> {flagged ? <span className="dock-kit-badge is-warning">{t("Problem found")}</span> : null}
        {rule.pending ? <span className="dock-kit-badge">{t("Awaiting review")}</span> : null} {rule.title}</summary>
      <p className="nous-rule-body">{rule.body}</p>
      <p className="nous-muted">{rule.id} · {rule.tags.join(", ")}</p>
    </details>
  );
}

function Finding({ finding, rules, t, onDone, base }: { finding: NousRuleFinding; rules: Map<string, NousRule>; t: T; onDone(): Promise<void>; base?: string }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [wording, setWording] = useState<string | null>(null);
  const answer = async (input: NousRuleAnswer) => {
    setBusy(true); setProblem(null);
    try { await api.answerNousRuleFinding(finding.id, input, base); setWording(null); await onDone(); } catch (failure) { setProblem(messageOf(failure, "The answer could not be saved.")); } finally { setBusy(false); }
  };
  const isOpen = finding.status === "OPEN";
  return (
    <article className="nous-rule-finding" aria-label={t(KIND_LABELS[finding.kind])}>
      <p><span className="dock-kit-badge is-warning">{t(KIND_LABELS[finding.kind])}</span> {isOpen ? null : <span className="dock-kit-badge">{t(STATUS_LABELS[finding.status])}</span>}
        {finding.appliedBy === "AGENT" ? <span className="dock-kit-badge">{t("Applied by the review")}</span> : null}
        {" "}<time dateTime={finding.at}>{formatUserTime(finding.at)}</time></p>
      <p>{finding.problem}</p>
      <p><strong>{finding.question}</strong></p>
      <ul className="nous-rule-cited">
        {finding.ruleIds.map((id) => <li key={id}>{rules.get(id) ? <Rule rule={rules.get(id)!} flagged={false} t={t} /> : <span className="nous-muted">{id} · {t("no longer live")}</span>}</li>)}
      </ul>
      {finding.fix ? <div className="nous-rule-fix"><p><strong>{t("Proposed rule")}:</strong> {finding.fix.title}</p><p className="nous-rule-body">{finding.fix.body}</p></div> : null}
      {finding.untag ? <p className="nous-muted">{t("Proposed: keep these entries in memory as records, no longer as rules.")}</p> : null}
      {finding.outcome ? <p className="nous-muted">{finding.outcome}</p> : null}
      {problem ? <p role="alert">{t(problem)}</p> : null}
      {isOpen ? (
        <div className="nous-rule-actions">
          {finding.fix || finding.untag ? <DockButton tone="primary" busy={busy} disabled={busy} onClick={() => void answer({ choice: "APPLY" })}>{t("Apply the fix")}</DockButton> : null}
          <DockButton busy={busy} disabled={busy} onClick={() => void answer({ choice: "KEEP" })}>{t("Keep as they are")}</DockButton>
          {wording === null ? <DockButton disabled={busy} onClick={() => setWording(finding.fix?.body ?? "")}>{t("My own wording")}</DockButton> : null}
        </div>
      ) : null}
      {finding.status === "APPLIED" || finding.status === "REWORDED" ? (
        <div className="nous-rule-actions">
          <DockButton busy={busy} disabled={busy} onClick={() => void answer({ choice: "UNDO" })}>{t("Undo")}</DockButton>
        </div>
      ) : null}
      {isOpen && wording !== null ? (
        <form className="nous-rule-wording" onSubmit={(event) => { event.preventDefault(); void answer({ choice: "WORDING", text: wording }); }}>
          <textarea aria-label={t("Your wording of the rule")} value={wording} rows={4} onChange={(event) => setWording(event.target.value)} />
          <DockButton type="submit" tone="primary" busy={busy} disabled={busy || !wording.trim()}>{t("Save in their place")}</DockButton>
          <DockButton disabled={busy} onClick={() => setWording(null)}>{t("Cancel")}</DockButton>
        </form>
      ) : null}
    </article>
  );
}
