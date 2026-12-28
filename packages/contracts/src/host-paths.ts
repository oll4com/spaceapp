// The host paths this Space installation is built for (EXT-C-F18 R1). Source files take them from here instead of
// writing the path, so the public export rewrites this one file and the files that import it export byte-identical.
// SpaceApp Native (plan clipboard:h1Gkm3AUkEMV, Φ1-1): SPACE_HOST_* set them per installation; off Linux they default
// under the user's home. Not SPACE_INSTALL_ROOT: dev sets that for config.installRoot only. scripts/tests/host-paths.test.mjs
// keeps the converted packages free of the literals.

// The web bundle has no process: it keeps the server values.
const proc = (globalThis as { process?: { env: Record<string, string | undefined>; platform: string } }).process;
const env = proc?.env ?? {};
const server = !proc || proc.platform === "linux";
const userHome = env.HOME || env.USERPROFILE || "";
const fromEnv = (name: string, linux: string, other: () => string) => env[name] || (server ? linux : other());

/** Where Space is installed: bin, secrets, var and the default room project. */
export const SPACE_INSTALL_ROOT = fromEnv("SPACE_HOST_INSTALL_ROOT", "/opt/spaceapp", () => `${userHome}/.spaceapp`);
/** The install root the web bundle knows (it has no env): the one its rooms and panes name, also where the server's differs (Native). */
export const WEB_INSTALL_ROOT = "/opt/spaceapp";
/** The home of the user the CLI panes and agents run as (its .codex, skills and plugins). */
export const SPACE_AGENT_HOME = fromEnv("SPACE_HOST_AGENT_HOME", "/var/lib/spaceapp-user", () => userHome);
/** Where Space Memory and the agent guidance documents live. */
export const SPACE_DOCS_ROOT = fromEnv("SPACE_HOST_DOCS_ROOT", "/opt/spaceapp/docs", () => `${SPACE_INSTALL_ROOT}/docs`);
/** The user the CLI panes and agents run as (sudo -u, the parity wrappers); its home is SPACE_AGENT_HOME. */
export const SPACE_AGENT_USER = fromEnv("SPACE_HOST_AGENT_USER", "spaceapp-user", () => env.USER || env.USERNAME || "");
/** A host path as a literal inside a RegExp source: Windows paths carry backslashes. */
export const pathPattern = (path: string) => path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
