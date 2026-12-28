import { rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { SPACE_INSTALL_ROOT, type Pane } from "@space/contracts";
import { InMemorySpaceStore } from "@space/runtime";
import { mkdtempShort } from "./support/short-tmp.js";
import { createApp } from "../src/app.js";
import { createCsrfToken, signSession } from "../src/auth.js";
import { publicRoomWorkspacePath } from "../src/cli-parity.js";
import { getApiConfig } from "../src/config.js";

const sessionSecret = "files-pane-public-cwd-test-secret";
const apps: FastifyInstance[] = [];
const roots: string[] = [];
afterEach(async () => {
  try { await Promise.all(apps.splice(0).map((app) => app.close())); }
  finally { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); }
});

async function setup(publicDistribution: boolean) {
  const root = await mkdtempShort("space-files-cwd-");
  roots.push(root);
  const store = new InMemorySpaceStore();
  const workspaces = join(root, "workspaces");
  const app = await createApp({ store, auth: { sessionSecret, devLogin: false, secureCookies: false },
    config: getApiConfig({ SPACE_ARTIFACT_ROOT: join(root, "artifacts"), SPACE_CLI_WORKSPACE_ROOT: workspaces,
      SPACE_CONNECTOR_KEY_FILE: join(root, "connector.key"), ...(publicDistribution ? { SPACE_PUBLIC_DISTRIBUTION: "true" } : {}) }) });
  apps.push(app);
  const session = signSession({ id: "user:admin", email: "admin@space.local", role: "ADMIN" }, sessionSecret);
  const headers = { cookie: `space_session=${session}`, "x-space-csrf-token": createCsrfToken(session, sessionSecret)! };
  const room = store.createRoom({ name: "Getting Started", projectPath: SPACE_INSTALL_ROOT, initialPaneCount: 0 });
  return { app, store, headers, room, folder: publicRoomWorkspacePath(workspaces, room.id) };
}

it("opens a public install's File Manager in the room folder its agents write to, not the install root", async () => {
  const { app, store, headers, room, folder } = await setup(true);
  const created = await app.inject({ method: "POST", url: "/api/panes", headers,
    payload: { roomId: room.id, title: "Files", mode: "FILES", cwd: SPACE_INSTALL_ROOT } });
  expect(created.statusCode).toBe(200);
  const pane = created.json() as Pane;
  expect(pane.cwd).toBe(folder);
  expect((await stat(folder)).mode & 0o777).toBe(0o770);
  // Reopening a closed File Manager the way the web does (PATCH with the room's project path) keeps the room folder.
  store.updatePane(pane.id, { isClosed: true, status: "CLOSED" });
  const reopened = await app.inject({ method: "PATCH", url: `/api/panes/${pane.id}`, headers,
    payload: { isClosed: false, status: "IDLE", cwd: SPACE_INSTALL_ROOT } });
  expect(reopened.json().cwd).toBe(folder);
  // A project of its own is kept.
  const project = await app.inject({ method: "POST", url: "/api/panes", headers,
    payload: { roomId: room.id, title: "Files", mode: "FILES", cwd: "/workspaces/my-project" } });
  expect(project.json().cwd).toBe("/workspaces/my-project");
});

it("names the install root only to a signed-in user of a public install", async () => {
  const installRoot = async (publicDistribution: boolean, signedIn: boolean) => {
    const { app, headers } = await setup(publicDistribution);
    return (await app.inject({ url: "/api/auth/me", ...(signedIn ? { headers } : {}) })).json().installRoot;
  };
  expect(await installRoot(true, true)).toBe(SPACE_INSTALL_ROOT);
  expect(await installRoot(true, false)).toBeUndefined();
  expect(await installRoot(false, true)).toBeUndefined();
});

it("leaves the operator install's File Manager in the room's project path", async () => {
  const { app, headers, room } = await setup(false);
  const created = await app.inject({ method: "POST", url: "/api/panes", headers,
    payload: { roomId: room.id, title: "Files", mode: "FILES", cwd: SPACE_INSTALL_ROOT } });
  expect(created.json().cwd).toBe(SPACE_INSTALL_ROOT);
});
