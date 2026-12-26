import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { KeyStore } from "../src/core/runtime/keys.js";

test("an agent's keys are kept in one owner-only file, with nothing left beside it, and go when the last one does", (t) => {
  const dir = join(mkdtempSync(join(tmpdir(), "pispark-keys-")), "keys");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const keys = new KeyStore(dir);

  assert.deepEqual(keys.answer("main", { action: "set", name: "token", value: "one" }), { ok: true });
  assert.deepEqual(keys.answer("main", { action: "set", name: "token", value: "two" }), { ok: true });
  assert.deepEqual(keys.answer("main", { action: "get", name: "token" }), { ok: true, value: "two" });
  assert.deepEqual(readdirSync(dir), ["main.json"]);
  if (process.platform !== "win32") assert.equal(statSync(join(dir, "main.json")).mode & 0o777, 0o600);

  assert.deepEqual(keys.answer("main", { action: "delete", name: "token" }), { ok: true });
  assert.deepEqual(keys.answer("main", { action: "names" }), { ok: true, names: [] });
  assert.deepEqual(readdirSync(dir), []);
});
