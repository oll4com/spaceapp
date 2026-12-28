import { createHash } from "node:crypto";
import path from "node:path";
import type { Plugin, Rollup } from "vite";

const short = (text: string): string => createHash("sha1").update(text).digest("base64url").slice(0, 8);
const HASHED = /^assets\/(.+)-[\w-]{8}\.(js|css)$/;
const DEBUG_ID = /sentry-dbid-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/;

/** main.tsx's own static imports go to one chunk of their own: no chunk imports the entry, so a browser without import maps never runs it twice. */
export function entrySharedChunk(): (id: string, api: Pick<Rollup.ManualChunkMeta, "getModuleInfo" | "getModuleIds">) => string | undefined {
  let shared: Set<string> | null = null;
  return (id, { getModuleInfo, getModuleIds }) => {
    if (!shared) {
      const main = [...getModuleIds()].find((module) => module.replaceAll("\\", "/").endsWith("/src/main.tsx"));
      shared = new Set(main ? [main] : []);
      for (const module of shared) for (const next of getModuleInfo(module)?.importedIds ?? []) shared.add(next);
      if (main) shared.delete(main);
    }
    return shared.has(id) ? "entry-shared" : undefined;
  };
}

/**
 * Speed audit 22/12: a chunk named its imports by their content hash, so one changed chunk renamed most of the others and every promote made
 * browsers fetch 4-4.7 MB of unchanged code again. Chunks now name each other by a stable name of the same length (source maps keep their
 * columns), each file's hash comes from that text, and the page's import map gives the stable names' files. Without import maps (Safari before
 * 16.4) server.mjs redirects a stable name to its file.
 */
export function stableImports(): Plugin {
  let root = "";
  return {
    name: "space-stable-imports",
    apply: "build",
    enforce: "post",
    configResolved(config) { root = config.root; },
    transform: {
      filter: { id: /vite\/preload-helper\.js$/ },
      handler(code) {
        // A preload is a <link>, which import maps do not cover: it asks the map for its file.
        const next = code.replace(/(const assetsURL = function\(dep\) \{ return )([^;}]+?)( \};)/, "$1import.meta.resolve ? new URL(import.meta.resolve($2)).pathname : $2$3");
        if (next === code) this.error("Vite's preload helper changed: update vite.stable-imports.ts.");
        return { code: next, map: null };
      }
    },
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const chunks = Object.values(bundle).filter((item): item is Rollup.OutputChunk => item.type === "chunk" && HASHED.test(item.fileName));
        const stable = new Map<string, string>();
        const taken = new Set<string>();
        const name = (file: string, seed: string) => {
          const parts = HASHED.exec(file);
          if (!parts || stable.has(file)) return;
          let next = "";
          for (let turn = 0; !next || taken.has(next); turn += 1) next = `assets/${parts[1]}-${short(`${parts[1]}|${seed}|${turn}`)}.${parts[2]}`;
          taken.add(next);
          stable.set(file, next);
        };
        const entries = new Set(chunks.filter((chunk) => chunk.isEntry).map((chunk) => chunk.fileName));
        for (const chunk of chunks) {
          const seed = path.relative(root, chunk.facadeModuleId ?? chunk.moduleIds.at(-1) ?? "");
          if (!entries.has(chunk.fileName)) name(chunk.fileName, seed);
          for (const css of chunk.viteMetadata?.importedCss ?? []) name(css, seed);
        }

        const files = new Map<string, string>();
        for (const chunk of chunks) {
          chunk.code = chunk.code.replace(/(["'`])(\.\/|assets\/)([\w.-]+-[\w-]{8}\.(?:js|css))(?=\1)/g, (whole, quote: string, folder: string, file: string) => {
            const next = stable.get(`assets/${file}`);
            return next ? `${quote}${folder}${next.slice("assets/".length)}` : whole;
          });
          // Sentry's debug id is a UUID of the code with its old import names: made again from the stable code, or it renames the file by itself.
          const debugId = DEBUG_ID.exec(chunk.code)?.[1];
          const text = debugId ? chunk.code.replaceAll(debugId, "") : chunk.code;
          if (debugId) {
            const hex = createHash("sha1").update(text).digest("hex");
            chunk.code = chunk.code.replaceAll(debugId, `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`);
          }
          files.set(chunk.fileName, chunk.fileName.replace(/[\w-]{8}\.js$/, `${short(text)}.js`));
        }
        const imports = Object.fromEntries([...stable].map(([file, key]) => [`/${key}`, `/${files.get(file) ?? file}`]));
        // Open tabs know a new build by the entry's name (AppUpdateNotice.tsx, fingerprints-<entry>.json): it changes with any file.
        for (const entry of entries) files.set(entry, files.get(entry)!.replace(/[\w-]{8}\.js$/, (own) => `${short(own + JSON.stringify(imports))}.js`));
        for (const chunk of chunks) for (const file of files.keys()) {
          if (chunk.code.includes(path.basename(file))) this.error(`${chunk.fileName} still names ${file}: no chunk may import the entry or name a chunk in another form.`);
        }

        for (const [file, next] of files) for (const [from, to] of [[file, next], [`${file}.map`, `${next}.map`]] as const) {
          const item = bundle[from];
          if (!item || from === to) continue;
          delete bundle[from];
          item.fileName = to;
          bundle[to] = item;
        }
        const page = bundle["index.html"];
        if (page?.type !== "asset") return this.error("index.html is not in the bundle.");
        let html = String(page.source);
        for (const [file, next] of files) html = html.replaceAll(file, next);
        page.source = html.replace(/<script type="module"/, `<script type="importmap">${JSON.stringify({ imports })}</script>\n    $&`);
      }
    }
  };
}
