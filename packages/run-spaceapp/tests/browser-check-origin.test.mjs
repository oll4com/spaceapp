import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const template = (await readFile(new URL("../templates/compose.yml", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const service = (name) => template.match(new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z][a-z-]*:\\n|^[a-z])`, "m"))?.[1] ?? "";

// The API names the address and the Browser Host's guard allows only that one; both must agree (first setup failed on 1.3.0 rc).
test("core and browser share the Browser check origin, reachable from the browser container", () => {
  for (const name of ["spaceapp-core", "spaceapp-browser"]) {
    assert.match(service(name), /^      SPACE_BROWSER_EVIDENCE_TARGET_ORIGIN: http:\/\/spaceapp-core:4911$/m, name);
  }
});
