// @vitest-environment node

import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { build, type Plugin } from "vite";
import { entrySharedChunk, stableImports } from "../vite.stable-imports.js";

const roots: string[] = [];
afterAll(() => Promise.all(roots.map((root) => rm(root, { recursive: true, force: true }))));

// As Sentry's plugin: a debug id that changes with every build.
const debugIds: Plugin = { name: "debug-ids", generateBundle(_options, bundle) {
  for (const chunk of Object.values(bundle)) if (chunk.type === "chunk") {
    const id = randomUUID();
    chunk.code += `globalThis.ids=["${id}","sentry-dbid-${id}"];`;
  }
} };

async function buildApp(files: Record<string, string>) {
  const root = await mkdtemp(path.join(tmpdir(), "space-stable-imports-"));
  roots.push(root);
  const source: Record<string, string> = {
    "index.html": '<!doctype html><body><script type="module" src="/src/main.tsx"></script></body>',
    "src/main.tsx": 'import { shared } from "./shared"; shared("main"); void import("./App");',
    "src/shared.ts": "export const shared = (text: string) => console.log(text);",
    "src/App.tsx": 'import { shared } from "./shared"; import "./app.css"; shared("app"); export const tool = () => shared("tool"); void import("./Pane");',
    "src/app.css": "body { color: red }",
    "src/Pane.tsx": 'import { tool } from "./App"; import { shared } from "./shared"; tool(); shared("pane");',
    ...files
  };
  await mkdir(path.join(root, "src"));
  await Promise.all(Object.entries(source).map(([file, text]) => writeFile(path.join(root, file), text)));
  await build({ root, configFile: false, logLevel: "silent", plugins: [debugIds, stableImports()], build: { sourcemap: "hidden", rollupOptions: { output: { manualChunks: entrySharedChunk() } } } });
  const html = await readFile(path.join(root, "dist/index.html"), "utf8");
  const built = (await readdir(path.join(root, "dist/assets"))).sort();
  const names = built.filter((name) => !name.endsWith(".map"));
  // Sentry finds a file's source map by its name.
  expect(built.filter((name) => name.endsWith(".map"))).toEqual(names.filter((name) => name.endsWith(".js")).map((name) => `${name}.map`));
  const imports = JSON.parse(/<script type="importmap">(.*?)<\/script>/s.exec(html)![1]!).imports as Record<string, string>;
  const code = Object.fromEntries(await Promise.all(names.map(async (name) => [name, await readFile(path.join(root, "dist/assets", name), "utf8")] as const)));
  return { html, names, imports, code, entry: /src="\/assets\/(index-[\w-]{8}\.js)"/.exec(html)![1]! };
}
const renamed = (before: string[], after: string[]) => after.filter((name) => !before.includes(name)).map((name) => name.replace(/-[\w-]{8}\./, "."));

describe("stable chunk names behind the page's import map", () => {
  it("renames only the changed file and the entry, and every name in the code resolves to a built file", async () => {
    const first = await buildApp({});
    const second = await buildApp({ "src/Pane.tsx": 'import { tool } from "./App"; import { shared } from "./shared"; tool(); shared("another pane");' });

    expect(renamed(first.names, second.names).sort()).toEqual(["Pane.js", "index.js"]);
    for (const app of [first, second]) {
      expect(app.html.indexOf("importmap")).toBeLessThan(app.html.indexOf('type="module"'));
      for (const target of Object.values(app.imports)) expect(app.names).toContain(path.basename(target));
      for (const text of Object.values(app.code)) for (const [, name] of text.matchAll(/["'`](?:\.\/|assets\/)([\w.-]+-[\w-]{8}\.(?:js|css))["'`]/g)) {
        expect(app.imports[`/assets/${name}`]).toBeTruthy();
        expect(name).not.toBe(app.entry);
      }
    }
  });

  it("renames only the changed style and the entry", async () => {
    const first = await buildApp({});
    const second = await buildApp({ "src/app.css": "body { color: blue }" });
    expect(renamed(first.names, second.names).sort()).toEqual(["App.css", "index.js"]);
  });
});
