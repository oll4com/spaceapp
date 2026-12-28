/** What OpenCode Zen says of a model it no longer serves; its error event names no code. */
export const openCodeModelRetired = (message: string): boolean => /deprecated|retired/i.test(message);
