// SpaceApp with a personal API token (Settings > Account > API tokens): only the routes its scopes allow
// (apiTokenScopeRoutes in packages/contracts/src/broker-scopes.ts). Plain ESM so the API tests run it unchanged.
const PAGE_SIZE = 100;

export function spaceClient(base, token, fetcher = fetch) {
  const call = async (method, path, body) => {
    const response = await fetcher(new URL(path, base).href, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok) return data;
    if (data?.error?.code === "BROKER_SCOPE_DENIED") throw new Error("This token cannot do that. Create one with \"Allow sending prompts to agent panes\" on (Settings > Account > API tokens).");
    throw new Error(data?.error?.message ?? `SpaceApp answered HTTP ${response.status}.`);
  };
  const id = encodeURIComponent;
  return {
    async rooms() {
      const rooms = [];
      for (let page = 1, pages = 1; page <= pages; page += 1) {
        const answer = await call("GET", `/api/rooms?page=${page}&pageSize=${PAGE_SIZE}`);
        rooms.push(...answer.data);
        pages = answer.pagination?.totalPages ?? 1;
      }
      return rooms.map(({ id: roomId, name }) => ({ id: roomId, name }));
    },
    // Agent panes only: SpaceApp refuses a prompt to a plain shell.
    async panes(roomId) {
      return (await call("GET", `/api/panes?roomId=${id(roomId)}`)).data
        .filter((pane) => pane.mode === "CHAT" || pane.terminalRuntimeId)
        .map((pane) => ({ id: pane.id, title: pane.paneName ?? pane.title }));
    },
    sendToNous: (text) => call("POST", "/api/nous/messages", { content: text, clientId: crypto.randomUUID().replaceAll("-", "") }),
    sendToPane: (paneId, text) => call("POST", `/api/panes/${id(paneId)}/cli/prompt`, { text }),
    needsYou: async () => (await call("GET", "/api/notifications?status=NEEDS_YOU")).notifications
  };
}

/** What is sent: the person's note, then the selected text quoted, then the page. */
export function composeMessage({ note = "", selection = "", title = "", url = "" }) {
  const quoted = selection.trim() ? selection.trim().split("\n").map((line) => `> ${line}`).join("\n") : "";
  return [note.trim(), quoted, [title.trim(), url].filter(Boolean).join("\n")].filter(Boolean).join("\n\n");
}
