// A minimal ACP agent for tests: FAKE_ACP_MODE picks the behaviour.
import { createInterface } from "node:readline";

const mode = process.env.FAKE_ACP_MODE ?? "ok";
const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const chunk = (sessionId, text) => send({ method: "session/update", params: { sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } } });
const waiting = new Map();
let nextId = 100;
const ask = (method, params) => new Promise((resolve) => { const id = nextId++; waiting.set(id, resolve); send({ id, method, params }); });

createInterface({ input: process.stdin }).on("line", async (line) => {
  const message = JSON.parse(line);
  if (!message.method) { waiting.get(message.id)?.(message); return; }
  if (message.method === "initialize") {
    send({ id: message.id, result: { protocolVersion: mode === "old-protocol" ? 0 : message.params.protocolVersion, agentCapabilities: {} } });
  } else if (message.method === "session/new") {
    send({ id: message.id, result: { sessionId: `sess-${message.params.cwd}` } });
  } else if (message.method === "session/prompt") {
    const { sessionId } = message.params;
    if (mode === "exit") process.exit(3);
    process.stdout.write("not json\n");
    if (mode === "permission") {
      const reply = await ask("session/request_permission", { sessionId, toolCall: { toolCallId: "t1", title: "Edit file" },
        options: [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Reject", kind: "reject_once" }] });
      chunk(sessionId, JSON.stringify(reply.result.outcome));
    } else if (mode === "fs") {
      const reply = await ask("fs/read_text_file", { sessionId, path: "/etc/passwd" });
      chunk(sessionId, String(reply.error?.code));
    } else if (mode === "hang") {
      waiting.set("cancel", () => send({ id: message.id, result: { stopReason: "cancelled" } }));
      return;
    } else {
      chunk(sessionId, "Hello ");
      chunk(sessionId, message.params.prompt[0].text);
      send({ method: "session/update", params: { sessionId, update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "hidden" } } } });
    }
    send({ id: message.id, result: { stopReason: "end_turn" } });
  } else if (message.method === "session/cancel") {
    waiting.get("cancel")?.();
  }
});
