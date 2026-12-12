// versionTuple, compareVersions and memoryShareLimit (public issue #414): direct cases for valid input, invalid input and boundaries.
import test from "node:test";
import assert from "node:assert/strict";
import { compareVersions, memoryShareLimit, versionTuple } from "../src/index.mjs";

test("versionTuple reads major.minor.patch and ignores a pre-release tag", () => {
  assert.deepEqual(versionTuple("1.2.3"), [1, 2, 3]);
  assert.deepEqual(versionTuple("1.2.5-rc.1"), [1, 2, 5]);
  assert.deepEqual(versionTuple("0.0.0"), [0, 0, 0]);
  for (const bad of ["1.2", "v1.2.3", "1.2.3.4", "", " 1.2.3", null, undefined, 123, [1, 2, 3]]) {
    assert.equal(versionTuple(bad), null, String(bad));
  }
});

test("compareVersions orders numerically and returns null for an invalid side", () => {
  assert.equal(compareVersions("1.2.3", "1.2.4"), -1);
  assert.equal(compareVersions("1.2.3", "1.2.3"), 0);
  assert.equal(compareVersions("2.0.0", "1.99.99"), 1);
  assert.equal(compareVersions("1.10.0", "1.9.0"), 1);
  assert.equal(compareVersions("1.2.3-rc.1", "1.2.3"), 0);
  assert.equal(compareVersions("1.2", "1.2.0"), null);
  assert.equal(compareVersions("1.2.0", null), null);
});

test("memoryShareLimit keeps the profile limit unless the share of memory is smaller", () => {
  const gib = 1024 ** 3;
  assert.equal(memoryShareLimit("4g", 0.5, 64 * gib), "4g");
  assert.equal(memoryShareLimit("4g", 0.5, 8 * gib), "4g"); // share exactly 4096m: not smaller
  assert.equal(memoryShareLimit("4g", 0.5, 4 * gib), "2048m");
  assert.equal(memoryShareLimit("4g", 0.25, 2 * gib - 1), "511m"); // rounds down
  assert.equal(memoryShareLimit("512m", 0.5, 16 * gib), "512m");
  assert.equal(memoryShareLimit("512m", 0.5, gib), "512m");
  assert.equal(memoryShareLimit("512m", 0.25, gib), "256m");
});
