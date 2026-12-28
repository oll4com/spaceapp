import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Where a worker takes its workflows from: the desktop install ships them bundled (scripts/spaceapp-native-app-bundle.mjs) and has no webpack; a server bundles them at start. */
export function workflowSource(name: string, base: string | URL = import.meta.url) {
  const codePath = fileURLToPath(new URL(`./${name}.bundle.js`, base));
  return existsSync(codePath) ? { workflowBundle: { codePath } } : { workflowsPath: fileURLToPath(new URL(`./${name}.js`, base)) };
}
