import { describe, expect, it } from "vitest";
import { memoryAsOf, memoryWhen, searchMemoryDocuments } from "../src/index.js";

// The 29/11 Hetzner rDNS incident: Nous reopened a done task because recall put stale "pending/NOT DONE" entries first.
const entry = (id: string, createdAt: string, title: string, body: string) => ({ id, title, body: `- created_at=${createdAt}\n${body}`, provenance: "/opt/spaceapp/docs/space_memory_2026-11.md", createdAt });
const incident = [
  entry("space_memory:a857818c", "2026-11-29T15:13:47.335Z", "Hetzner rDNS 192.0.2.10 -> example.invalid: browser login blocked (29/11)", "- Tags: hetzner, rdns\n- 29/11/2026 14:30-14:40Z. **NOT DONE.** The PTR is still example.invalid."),
  entry("space_memory:17646cce", "2026-11-29T16:42:29.811Z", "Hetzner rDNS 192.0.2.10 = example.invalid (verified 29/11)", "- Tags: hetzner, rdns, ptr\n- Verified 29/11 16:40Z: every resolver returns example.invalid; FCrDNS ok."),
  entry("space_memory:ca280ea2", "2026-11-29T16:38:23.180Z", "29/11 direct port 25 via Hetzner (rDNS example.invalid)", "- Tags: port25, hetzner\n- rDNS 192.0.2.10 = example.invalid set in Hetzner Robot. FCrDNS passes."),
  entry("space_memory:81223be5", "2026-11-29T13:53:28.219Z", "29/11 direct port 25 via Hetzner postfix-out; PTR example.invalid pending", "- Tags: mail, hetzner\n- OPEN: PTR of 192.0.2.10 is still example.invalid; rDNS must be set in Hetzner Robot."),
  // Saved last (a pane's "save to memory" at 16:43:45Z) but about what it saw at 14:21-14:29Z.
  entry("space_memory:590eea9a", "2026-11-29T16:43:45.187Z", "29/11 Hetzner Robot login blocked for agents; PTR example.invalid still unset", "- Tags: hetzner, rdns, ptr\n- 29/11 14:21-14:29Z: every Hetzner login answered 403; the rDNS is still example.invalid.")
];

describe("newest observation first on a topic", () => {
  it("puts the verified rDNS fix first and a later save of older observations below it", () => {
    const ids = searchMemoryDocuments(incident, "Hetzner rDNS").map(doc => doc.id.slice(13));
    expect(ids).toEqual(["17646cce", "ca280ea2", "a857818c", "590eea9a", "81223be5"]);
  });
  it("dates an entry by the latest UTC time it names before its save, and says when it was saved", () => {
    expect(memoryAsOf(incident[4]!)).toBe("2026-11-29T14:29:00.000Z");
    expect(memoryWhen(incident[4]!)).toBe("2026-11-29 14:29Z (saved 16:43Z)");
    expect(memoryWhen(incident[2]!)).toBe("2026-11-29 16:38Z");
    // A time after the save (16:43:45Z's own seconds, a later plan) is no observation.
    expect(memoryAsOf(entry("x", "2026-11-29T10:00:00.000Z", "t", "Retry at 23:00Z."))).toBe("2026-11-29T10:00:00.000Z");
  });
  it("keeps weaker matches after the topic, in relevance order", () => {
    const weak = entry("space_memory:old", "2026-11-30T00:00:00.000Z", "Mail notes", "- Hetzner hosts the mail.\n- Other facts.\n- An rdns note.");
    expect(searchMemoryDocuments([...incident, weak], "Hetzner rDNS")[0]!.id).toBe("space_memory:17646cce");
  });
});
