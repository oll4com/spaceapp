// eslint-disable-next-line no-control-regex -- matches terminal escape sequences and control keys on purpose
const terminalReportPattern = /\u001b(?:\[[0-?]*[ -/]*[@-~]|[\]P_^X][^\u0007\u001b]*(?:\u0007|\u001b\\|$)|O.|[@-_])?|[\u0000-\u001f\u007f]/g;

/** Terminal input with no text of the user's (mouse, focus, colours): saved as a task's first message, it hid the session from the history. */
export const isTerminalReport = (content: string): boolean => !content.replace(terminalReportPattern, "").trim();
