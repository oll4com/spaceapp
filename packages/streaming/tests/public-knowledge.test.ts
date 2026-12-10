import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  PUBLIC_SPACEAPP_KNOWLEDGE,
  searchPublicSpaceappKnowledge,
} from "../src/public-knowledge.js";

// tests -> streaming -> packages -> repo root
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

/**
 * Mirror of GitHub's heading -> anchor slug (github-slugger): lower-case, drop
 * emoji and other symbols, keep letters/numbers, turn spaces into hyphens. Good
 * enough for the README's `## Emoji Heading` style, where the dropped leading
 * emoji leaves the familiar leading hyphen (e.g. `#-quick-start`).
 */
function githubSlug(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "")
    .replace(/[^\p{L}\p{N} -]/gu, "")
    .replace(/ /g, "-");
}

/** Every anchor GitHub generates for README.md markdown headings, de-duped as GitHub does. */
function readmeAnchors(): Set<string> {
  const markdown = readFileSync(resolve(repoRoot, "README.md"), "utf8");
  const anchors = new Set<string>();
  const seen = new Map<string, number>();
  for (const line of markdown.split("\n")) {
    const heading = /^#{1,6}\s+(.+?)\s*$/.exec(line);
    if (!heading) continue;
    const base = githubSlug(heading[1]);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    anchors.add(count === 0 ? base : `${base}-${count}`);
  }
  return anchors;
}

describe("PUBLIC_SPACEAPP_KNOWLEDGE sources", () => {
  const anchors = readmeAnchors();

  it.each(PUBLIC_SPACEAPP_KNOWLEDGE.map(fact => [fact.id, fact.source] as const))(
    "%s has a source whose file, and README anchor, exist",
    (_id, source) => {
      const hash = source.indexOf("#");
      const file = hash === -1 ? source : source.slice(0, hash);
      const anchor = hash === -1 ? "" : source.slice(hash + 1);

      expect(existsSync(resolve(repoRoot, file)), `${file} is missing`).toBe(true);

      if (anchor && file === "README.md") {
        expect(anchors.has(anchor), `README.md#${anchor} matches no heading`).toBe(true);
      }
    },
  );
});

describe("searchPublicSpaceappKnowledge", () => {
  it("returns [] when the query has no searchable words", () => {
    expect(searchPublicSpaceappKnowledge("")).toEqual([]);
    expect(searchPublicSpaceappKnowledge("   --- ...   ")).toEqual([]);
  });

  it("ranks facts by the number of keyword hits", () => {
    const results = searchPublicSpaceappKnowledge("backup restore database");
    expect(results[0]?.id).toBe("backups");
  });

  it("clamps the result limit between 1 and 8", () => {
    const broad =
      "install room provider memory streaming limit backup container workspace privacy live";
    expect(searchPublicSpaceappKnowledge(broad, 100).length).toBe(8);
    expect(searchPublicSpaceappKnowledge(broad, 0).length).toBe(1);
  });
});
