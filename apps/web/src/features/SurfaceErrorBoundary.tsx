import { Component, Suspense, type ReactNode } from "react";
import { isStaleBuildLoadError } from "../entry-load-recovery.js";
import { forgetKeptAnswers } from "./copilot-kit/kept-answers.js";
import { reloadAfterLocalCliDraftsSaved } from "./terminal-pane/local-cli-draft.js";

/** Contain a page/dock failure without unmounting sibling pane runtimes. */
export class SurfaceErrorBoundary extends Component<{
  children: ReactNode;
  resetKey?: string;
}, { error: unknown; failed: boolean }> {
  state: { error: unknown; failed: boolean } = { error: null, failed: false };

  componentDidCatch(error: unknown) {
    // A kept answer of an older shape may be what broke the view: "Try again" then waits for a fresh read.
    void forgetKeptAnswers();
    // One reporter handles both React boundaries and uncaught errors; no second SDK listener.
    window.dispatchEvent(new CustomEvent("space:surface-error", { detail: error }));
  }

  static getDerivedStateFromError(error: unknown) { return { error, failed: true }; }

  componentDidUpdate(previous: Readonly<{ children: ReactNode; resetKey?: string }>) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) this.setState({ error: null, failed: false });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const stale = isStaleBuildLoadError(this.state.error);
    return <section role="alert" className="surface-load-error">
      <strong>This view could not load</strong>
      <p>{stale ? "A required file is unavailable. Reload Space to get the latest version." : "Try opening this view again. If the problem continues, reload Space."}</p>
      {Boolean(this.state.error) && (
        <pre style={{ margin: "8px 0", padding: "8px", background: "rgba(0,0,0,0.4)", color: "#ff6b6b", fontSize: "11px", maxHeight: "120px", overflow: "auto", whiteSpace: "pre-wrap", wordBreak: "break-all", borderRadius: "4px", textAlign: "left" }}>
          {String((this.state.error as { message?: unknown } | null)?.message || this.state.error)}
        </pre>
      )}
      {!stale && <button type="button" onClick={() => this.setState({ error: null, failed: false })}>Try again</button>}
      <button type="button" onClick={() => { void reloadAfterLocalCliDraftsSaved(() => window.location.reload()); }}>Reload Space</button>
    </section>;
  }
}

export function RecoverableSurface({ children, fallback, resetKey }: { children: ReactNode; fallback: ReactNode; resetKey?: string }) {
  return <SurfaceErrorBoundary resetKey={resetKey}><Suspense fallback={fallback}>{children}</Suspense></SurfaceErrorBoundary>;
}
