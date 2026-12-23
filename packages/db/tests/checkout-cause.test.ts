import { describe, expect, it } from "vitest";
import pg from "pg";
import { databaseDown, tagCheckoutFailures } from "../src/checkout-cause.js";
import { InMemoryControlRepository, PostgresControlRepository } from "../src/space-control-repository.js";

// Φ2: pg-pool's checkout timeout and pg's "Connection terminated" carry no code; the pool tags them so callers read causeCode, never words.
type Callback = (error: Error | undefined, client?: unknown, done?: unknown) => void;
const failingPool = (error: Error) => ({
  connect(cb?: Callback) { if (cb) { cb(error); return undefined; } return Promise.reject(error); }
}) as unknown as pg.Pool;

describe("checkout failures", () => {
  it("tags a codeless checkout failure on the promise path", async () => {
    const pool = tagCheckoutFailures(failingPool(new Error("timeout exceeded when trying to connect")));
    await expect(pool.connect()).rejects.toMatchObject({ causeCode: "DATABASE_DOWN" });
  });

  it("tags it on the callback path pool.query uses", async () => {
    const pool = tagCheckoutFailures(failingPool(new Error("Connection terminated unexpectedly")));
    const seen = await new Promise<unknown>((resolve) => (pool.connect as unknown as (cb: Callback) => void)((error) => resolve(error)));
    expect(seen).toMatchObject({ causeCode: "DATABASE_DOWN" });
  });

  it("leaves a coded error's code alone and adds nothing to it", async () => {
    const pool = tagCheckoutFailures(failingPool(Object.assign(new Error("password authentication failed"), { code: "28P01" })));
    const error = await pool.connect().catch((reason: unknown) => reason);
    expect(error).toMatchObject({ code: "28P01" });
    expect(error).not.toHaveProperty("causeCode");
    expect(databaseDown(null)).toBeNull();
    // Φ2: node's errno names no owner (any socket); on a checkout it is the database's, so it is tagged too and keeps its code.
    const refused = await tagCheckoutFailures(failingPool(Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), { code: "ECONNREFUSED" }))).connect().catch((reason: unknown) => reason);
    expect(refused).toMatchObject({ code: "ECONNREFUSED", causeCode: "DATABASE_DOWN" });
  });

  it("tags a real pg pool's codeless connect timeout through pool.query", async () => {
    // A TEST-NET-1 address (RFC 5737) never answers, so pg gives up after 50 ms with its codeless timeout.
    const pool = tagCheckoutFailures(new pg.Pool({ host: "192.0.2.1", port: 5432, connectionTimeoutMillis: 50, max: 1 }));
    const error = await pool.query("SELECT 1").catch((reason: unknown) => reason);
    expect(error).toMatchObject({ causeCode: "DATABASE_DOWN" });
    expect((error as { code?: unknown }).code).toBeUndefined();
    await pool.end();
  });

  it("passes a good checkout through", async () => {
    const client = { release() {} };
    const pool = tagCheckoutFailures({ connect: async () => client } as unknown as pg.Pool);
    await expect(pool.connect()).resolves.toBe(client);
  });
});

describe("room lock wait", () => {
  it("fails with causeCode ROOM_LOCK, not only its words", async () => {
    const repository = new InMemoryControlRepository();
    let release!: () => void;
    const held = repository.withLock("room:a", () => new Promise<void>((resolve) => { release = resolve; }), 1_000);
    await expect(repository.withLock("room:a", async () => 1, 20)).rejects.toMatchObject({ causeCode: "ROOM_LOCK", key: "room:a", phase: "WAITING" });
    release();
    await held;
    await expect(repository.withLock("room:a", () => new Promise(() => {}), 20)).rejects.toMatchObject({ causeCode: "ROOM_LOCK", phase: "HOLDING" });
  });

  it("carries the same cause and phase from Postgres", async () => {
    let acquired = false;
    const repository = new PostgresControlRepository({ connect: async () => ({ query: async () => ({ rows: [{ acquired }] }), release() {} }) } as never);
    await expect(repository.withLock("room:a", async () => 1, 20)).rejects.toMatchObject({ causeCode: "ROOM_LOCK", key: "room:a", phase: "WAITING" });
    acquired = true;
    await expect(repository.withLock("room:a", () => new Promise(() => {}), 20)).rejects.toMatchObject({ causeCode: "ROOM_LOCK", phase: "HOLDING" });
  });
});
