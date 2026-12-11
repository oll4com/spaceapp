/**
 * Operator 11/12 («θελω να επιλεγεται απο το nous ... auto στο reasoning»; Claude Max week spent by its 5th day, Nous-opened Opus-high
 * panes ~53% of it): a Claude Code pane starts at Space's high effort, and Nous chooses each pane's model and effort for its work.
 */
export const CLAUDE_PANE_EFFORT_NOTE = "From your memory (operator 11/12: reasoning on Auto, you choose it): a new Claude Code pane starts on Opus at high effort. "
  + "Before or with the work you hand it, set the model and effort that work needs with space_set_pane_model {modelId, reasoningEffort}: "
  + "claude-sonnet-5-5 at medium for reading, writing, research, admin and checks; claude-opus-5-5 at medium for small code changes and at high for real code work; "
  + "xhigh only for architecture, security or a hard bug, or after an attempt failed. Lower it again when the pane's next work is lighter.";
