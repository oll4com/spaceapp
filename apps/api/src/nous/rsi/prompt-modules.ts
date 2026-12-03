// Nous RSI prompt modules (plan clipboard:CCIzkVBIbPpG steps 7 and 8, docs/agents/nous-rsi.md): the texts a measured search may change.
// This is the one file a candidate ticket writes. Everything else Nous is told (NOUS_PERSONA, the operator's rules in it, the tool
// descriptions) is not here and so is not the optimiser's to edit. A module exists only where the gate has a measure for it.
//
// Format, checked by apps/api/tests/nous-rsi-prompt-modules.test.ts: between the brackets, one module a line as JSON and nothing else,
// so the merge queue reads a candidate's texts without running the file (scripts/space-rsi-separation.mjs).

export interface NousPromptModule {
  id: string;
  /** The line the text stands under in the persona. */
  heading: string;
  /** What the gate replays as the current text while `text` is empty. */
  seed: string;
  /** The text the gate accepted; empty until one has: the persona is then exactly NOUS_PERSONA. */
  text: string;
}

export const NOUS_PROMPT_MODULES: NousPromptModule[] = [
  {"id":"predict-operator","heading":"How this operator answers cards and decisions (learned from their own answers; each line passed the RSI gate):","seed":"Predict how this operator will answer each card.","text":"Predict how this operator will answer each card.\n- A card that asks for a one-time code (SMS, authenticator, verification code) with no options: predict exactly \"(a one-time code, typed into the pane; not kept)\".\n- On a card with options, predict its first option copied exactly (the step the card asks for); when an option reads \"Go now\", predict \"Go now\". They seldom pick \"later\", \"skip\", \"failed\" or a help option unless the card says the step already failed."}
];

/** The persona with every module that holds an accepted text under its heading; unchanged while none does. */
export const withPromptModules = (persona: string, modules: NousPromptModule[] = NOUS_PROMPT_MODULES): string =>
  [persona, ...modules.flatMap((module) => (module.text.trim() ? [`${module.heading}\n${module.text.trim()}`] : []))].join("\n");

/** What the gate replays for a module today. */
export const currentModuleText = (id: string, modules: NousPromptModule[] = NOUS_PROMPT_MODULES): string | null => {
  const module = modules.find((item) => item.id === id);
  return module ? module.text.trim() || module.seed : null;
};
