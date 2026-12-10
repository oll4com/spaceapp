import assert from "node:assert/strict";
import test from "node:test";
import { compareVersions, memoryShareLimit, versionTuple } from "../src/index.mjs";

const GiB = 1024 ** 3;
const MiB = 1024 ** 2;

test("versionTuple parses semver strings, drops pre-release tags, and rejects invalid inputs", () => {
  assert.deepEqual(versionTuple("1.2.3"), [1, 2, 3]);
  assert.deepEqual(versionTuple("1.2.5-rc.1"), [1, 2, 5]);
  assert.deepEqual(versionTuple("0.0.0-alpha.0"), [0, 0, 0]);
  assert.equal(versionTuple("1.2"), null);
  assert.equal(versionTuple("v1.2.3"), null);
  assert.equal(versionTuple(null), null);
  assert.equal(versionTuple(undefined), null);
  assert.equal(versionTuple(123), null);
});

test("compareVersions compares numeric segments accurately and returns null on invalid versions", () => {
  assert.equal(compareVersions("1.10.0", "1.9.0"), 1);
  assert.equal(compareVersions("1.9.0", "1.10.0"), -1);
  assert.equal(compareVersions("1.2.3", "1.2.3"), 0);
  assert.equal(compareVersions("1.2.5-rc.1", "1.2.5"), 0);
  assert.equal(compareVersions("2.0.0", "1.99.99"), 1);
  assert.equal(compareVersions("1.2", "1.2.0"), null);
  assert.equal(compareVersions("1.2.0", "bad"), null);
});

test("memoryShareLimit keeps profile limit when host share suffices and caps in m otherwise", () => {
  assert.equal(memoryShareLimit("4g", 0.5, 16 * GiB), "4g");
  assert.equal(memoryShareLimit("4g", 0.5, 8 * GiB), "4g");
  assert.equal(memoryShareLimit("4g", 0.5, 4 * GiB), "2048m");
  assert.equal(memoryShareLimit("1024m", 0.5, 4 * GiB), "1024m");
  assert.equal(memoryShareLimit("1024m", 0.25, 2 * GiB), "512m");
  assert.equal(memoryShareLimit("512m", 0.25, 1000 * MiB), "250m");
});
