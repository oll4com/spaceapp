import { describe, expect, it } from "vitest";
import { InMemorySpaceStore } from "@space/runtime";
import { defaultUserSettings, ownerChosenTimeZone } from "@space/contracts";
import { PostgresSpaceStore, type PgClientLike } from "../src/index.js";
import { parseStoredUserSettings } from "../src/space-store.js";

class FakeUserSettingsPgClient implements PgClientLike {
  readonly calls: Array<{ sql: string; values: unknown[] }> = [];
  private settingsMap = new Map<string, { settings: unknown; version: string }>();
  private writes = 0;

  async query<R = unknown>(sql: string, values: unknown[] = []): Promise<{ rows: R[]; rowCount: number }> {
    this.calls.push({ sql, values });

    if (sql.includes("FROM user_settings WHERE user_id = $1")) {
      const userId = values[0] as string;
      const row = this.settingsMap.get(userId);
      // Like Postgres: the row's version, and its JSON only when it is not the version the store already knows ($2).
      return {
        rows: row ? [{ version: row.version, settings: row.version === values[1] ? null : row.settings } as R] : [],
        rowCount: row ? 1 : 0
      };
    }

    if (sql.includes("INSERT INTO user_settings") || sql.includes("UPDATE user_settings SET settings")) {
      const userId = values[0] as string;
      if (sql.includes("DO NOTHING") && this.settingsMap.has(userId)) return { rows: [], rowCount: 0 };
      const settingsJson = values[1] as string;
      this.settingsMap.set(userId, { settings: JSON.parse(settingsJson), version: String(++this.writes) });
      return {
        rows: [],
        rowCount: 1
      };
    }

    return { rows: [], rowCount: 0 };
  }

  /** A row as an older build stored it. */
  seed(userId: string, settings: unknown): void {
    this.settingsMap.set(userId, { settings, version: String(++this.writes) });
  }

  // Writes run in a transaction on a pooled client.
  async connect(): Promise<PgClientLike> {
    return this;
  }

  release(): void {}
}

describe("User settings store", () => {
  it("returns default settings in InMemorySpaceStore when none are stored", () => {
    const store = new InMemorySpaceStore();
    const settings = store.getUserSettings("user:alice");
    expect(settings.uiTheme).toBe(defaultUserSettings.uiTheme);
    expect(settings.dateTime.timeZone).toBe("UTC"); // 6561e1f015: a new user's default zone is UTC
    expect(settings.suppressNotifications).toBe(false);
  });

  it("updates and retrieves settings per user in InMemorySpaceStore without bleeding to other users", () => {
    const store = new InMemorySpaceStore();
    store.updateUserSettings("user:alice", {
      uiTheme: "classic",
      suppressNotifications: true,
      dateTime: { timeFormat: "12h" }
    });

    const aliceSettings = store.getUserSettings("user:alice");
    expect(aliceSettings.uiTheme).toBe("classic");
    expect(aliceSettings.suppressNotifications).toBe(true);
    expect(aliceSettings.dateTime.timeFormat).toBe("12h");
    expect(aliceSettings.dateTime.timeZone).toBe("UTC");

    // Bob has defaults
    const bobSettings = store.getUserSettings("user:bob");
    expect(bobSettings.uiTheme).toBe("modern");
    expect(bobSettings.suppressNotifications).toBe(false);
    expect(bobSettings.dateTime.timeFormat).toBe("24h");
  });

  it("marks the zone chosen only when an update changes it, so a chosen UTC differs from the default (both stores)", async () => {
    for (const store of [new InMemorySpaceStore(), new PostgresSpaceStore(new FakeUserSettingsPgClient())]) {
      const owner = "user:operator";
      // The web sends the whole dateTime group on any date setting: an unchanged default zone is no choice.
      await store.updateUserSettings(owner, { dateTime: { timeZone: "UTC", timeFormat: "12h" } });
      expect(ownerChosenTimeZone(await store.getUserSettings(owner))).toBeNull();
      await store.updateUserSettings(owner, { dateTime: { timeZone: "Europe/Athens" } });
      await store.updateUserSettings(owner, { dateTime: { timeZone: "UTC" } });
      await store.updateUserSettings(owner, { dateTime: { timeFormat: "24h" } });
      expect((await store.getUserSettings(owner)).dateTime).toMatchObject({ timeZone: "UTC", timeZoneChosen: true, timeFormat: "24h" });
      expect(ownerChosenTimeZone(await store.getUserSettings(owner))).toBe("UTC");
    }
  });

  it("persists and reads user settings via PostgresSpaceStore", async () => {
    const fakeClient = new FakeUserSettingsPgClient();
    const store = new PostgresSpaceStore(fakeClient);

    const initial = await store.getUserSettings("user:operator");
    expect(initial.uiTheme).toBe(defaultUserSettings.uiTheme);

    const updated = await store.updateUserSettings("user:operator", {
      uiTheme: "codex",
      voice: {
        language: "el",
        voice: "Fenrir"
      },
      keyboardAutocorrect: {
        soundEnabled: false
      }
    });

    expect(updated.uiTheme).toBe("codex");
    expect(updated.voice.language).toBe("el");
    expect(updated.voice.voice).toBe("Fenrir");
    expect(updated.keyboardAutocorrect.soundEnabled).toBe(false);
    expect(updated.keyboardAutocorrect.enabled).toBe(true);

    const retrieved = await store.getUserSettings("user:operator");
    expect(retrieved.uiTheme).toBe("codex");
    expect(retrieved.voice.language).toBe("el");
    expect(retrieved.keyboardAutocorrect.soundEnabled).toBe(false);
  });

  // Operator 1/11: Alt+G off and the CLI shortcuts menu choices vanished again. One stored field that stopped fitting the schema read
  // the whole row as the defaults, and the next PATCH wrote those defaults back for good.
  it("keeps every valid setting when stored fields no longer fit the schema, and a PATCH after it keeps them too", async () => {
    const stored = {
      ...defaultUserSettings,
      uiTheme: "codex",
      keyboardAutocorrect: { ...defaultUserSettings.keyboardAutocorrect, enabled: false },
      voice: { ...defaultUserSettings.voice, terminalHiddenShortcuts: ["clear", "deploy"], terminalContextMenu: false, provider: "retired-provider" },
      // A strict group with a key an older build wrote, and a refine that fails again after its field is dropped.
      nous: { enabled: true, keyThatLeft: true, lowSpend: { lowBudgetRemainingPercent: 10, criticalBudgetRemainingPercent: 30 } },
      youtubeSummaryModel: "gone-model",
      promptVariables: [{ id: "v1", name: "ok", value: "x" }, { id: "v2", name: "bad name", value: "" }, { id: "v3", name: "fine", value: "y" }]
    };
    const warnings: string[] = [];
    const read = parseStoredUserSettings(stored, (text) => warnings.push(text));
    expect(read.uiTheme).toBe("codex");
    expect(read.keyboardAutocorrect.enabled).toBe(false);
    expect(read.voice.terminalHiddenShortcuts).toEqual(["clear", "deploy"]);
    expect(read.voice.terminalContextMenu).toBe(false);
    expect(read.voice.provider).toBe(defaultUserSettings.voice.provider);
    expect(read.nous?.enabled).toBe(true);
    expect(read.nous?.lowSpend.criticalBudgetRemainingPercent).toBe(20);
    expect(read.promptVariables).toEqual([{ id: "v1", name: "ok", value: "x" }, { id: "v3", name: "fine", value: "y" }]);
    expect(read.youtubeSummaryModel).toBeUndefined();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("voice.provider");
    expect(warnings[0]).toContain("nous.keyThatLeft");
    expect(warnings[0]).toContain("promptVariables.1");
    expect(parseStoredUserSettings(defaultUserSettings, (text) => warnings.push(text))).toEqual(defaultUserSettings);
    expect(parseStoredUserSettings("not a row")).toEqual(defaultUserSettings);
    expect(warnings).toHaveLength(1);

    const fakeClient = new FakeUserSettingsPgClient();
    fakeClient.seed("user:operator", stored);
    const store = new PostgresSpaceStore(fakeClient);
    expect((await store.getUserSettings("user:operator")).voice.terminalHiddenShortcuts).toEqual(["clear", "deploy"]);
    const updated = await store.updateUserSettings("user:operator", { uiZoom: 110 });
    expect(updated.uiZoom).toBe(110);
    expect(updated.uiTheme).toBe("codex");
    expect(updated.keyboardAutocorrect.enabled).toBe(false);
    expect(updated.voice.terminalHiddenShortcuts).toEqual(["clear", "deploy"]);
    expect(updated.voice.terminalContextMenu).toBe(false);
    expect((await store.getUserSettings("user:operator")).keyboardAutocorrect.enabled).toBe(false);
  });

  // CPU report 12/11 (plan 1.4): a read of an unchanged row gets no JSON and parses nothing; a write from another process is read next time.
  it("parses a user's settings again only after their row changed, whichever process wrote it", async () => {
    const fakeClient = new FakeUserSettingsPgClient();
    fakeClient.seed("user:operator", { ...defaultUserSettings, uiTheme: "codex" });
    const store = new PostgresSpaceStore(fakeClient);
    const other = new PostgresSpaceStore(fakeClient);

    const first = await store.getUserSettings("user:operator");
    expect(first.uiTheme).toBe("codex");
    expect(await store.getUserSettings("user:operator")).toBe(first);
    expect(fakeClient.calls.at(-1)?.values).toEqual(["user:operator", "1"]);

    await other.updateUserSettings("user:operator", { uiZoom: 130 });
    const changed = await store.getUserSettings("user:operator");
    expect(changed).not.toBe(first);
    expect(changed).toMatchObject({ uiTheme: "codex", uiZoom: 130 });
    expect(await store.getUserSettings("user:operator")).toBe(changed);
    expect(await store.getUserSettings("user:nobody")).toEqual(defaultUserSettings);
  });

  it("stores, retrieves and merges all per-user cloud sync fields", async () => {
    const store = new InMemorySpaceStore();
    const userId = "user:charlie";

    // 1. Initial partial update
    const firstUpdate = store.updateUserSettings(userId, {
      docksHidden: ["streaming", "tasks"],
      panesHidden: ["vnc"],
      uiZoom: 110,
      worktreeDefaultEnabled: false,
      roomExtraEmptySlots: { "room-a": 2 },
      desktopWidgets: { clock: { enabled: true, x: 20, y: 30 } },
      vibeMusicVolume: 0.8,
      vibeMusicPlaylistLinkId: "playlist-1"
    });

    expect(firstUpdate.docksHidden).toEqual(["streaming", "tasks"]);
    expect(firstUpdate.panesHidden).toEqual(["vnc"]);
    expect(firstUpdate.uiZoom).toBe(110);
    expect(firstUpdate.worktreeDefaultEnabled).toBe(false);
    expect(firstUpdate.roomExtraEmptySlots).toEqual({ "room-a": 2 });
    expect(firstUpdate.desktopWidgets?.clock).toEqual({ enabled: true, x: 20, y: 30 });
    expect(firstUpdate.vibeMusicVolume).toBe(0.8);
    expect(firstUpdate.vibeMusicPlaylistLinkId).toBe("playlist-1");

    // 2. Second update should merge desktopWidgets and roomExtraEmptySlots without overwriting previous keys
    const secondUpdate = store.updateUserSettings(userId, {
      roomExtraEmptySlots: { "room-b": 4 },
      desktopWidgets: { timer: { enabled: true, x: 100, y: 100 } },
      osk: { scale: 1.5 },
      accountFilters: { provider: "codex" }
    });

    expect(secondUpdate.roomExtraEmptySlots).toEqual({ "room-a": 2, "room-b": 4 });
    expect(secondUpdate.desktopWidgets?.clock).toEqual({ enabled: true, x: 20, y: 30 });
    expect(secondUpdate.desktopWidgets?.timer).toEqual({ enabled: true, x: 100, y: 100 });
    expect(secondUpdate.osk).toEqual({ scale: 1.5 });
    expect(secondUpdate.accountFilters).toEqual({ provider: "codex" });
    // Preserves previously set fields
    expect(secondUpdate.docksHidden).toEqual(["streaming", "tasks"]);
    expect(secondUpdate.panesHidden).toEqual(["vnc"]);
    expect(secondUpdate.uiZoom).toBe(110);
    expect(secondUpdate.worktreeDefaultEnabled).toBe(false);
  });
});
