import { describe, expect, it } from "vitest";
import { shortTmpRoot } from "./support/short-tmp.js";

describe("shortTmpRoot (socket dirs under a deep CI TMPDIR)", () => {
  it("keeps a short TMPDIR and moves a deep one to /tmp", () => {
    expect(shortTmpRoot("/tmp")).toBe("/tmp");
    const deep = `/home/runner/work/${"x".repeat(60)}/tmp`;
    expect(shortTmpRoot(deep)).toBe(process.platform === "win32" ? deep : "/tmp");
    // The test runners' bound (vitest.config.ts): a Claude pane's 63-byte TMPDIR stays, a Codex pane's 83-byte one moves.
    // A 10-letter home folder (the host user's), written so the public export's home rewrite cannot lengthen it.
    const HOME10 = "u".repeat(10);
    const claude = `/home/${HOME10}/.codex/space-claude/profiles/space-gateway/tmp`;
    const codex = `/home/${HOME10}/.codex/space-codex-homes/pane_y9Yg3VVvhcKk--cli_session_XoMUHqO5bQa0/tmp`;
    expect(shortTmpRoot(claude, 66)).toBe(claude);
    expect(shortTmpRoot(codex, 66)).toBe(process.platform === "win32" ? codex : "/tmp");
  });
});
