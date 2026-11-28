import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { catalogStore } from "../src/core/runtime/models-store.js";

const entry = (id: string) => ({ models: [{ id, name: id }] as never[], checkedAt: 1 });

test("the model catalog cache keeps Pi's file format: an existing file is read, changes are written whole and in order", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "pispark-models-store-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "models-store.json");
  // As Pi's own store left it.
  await writeFile(path, "\uFEFF" + JSON.stringify({ openai: entry("gpt") }));
  const store = catalogStore(path);
  assert.equal(catalogStore(path), store, "one store per file");
  assert.deepEqual(await store.read("openai"), entry("gpt"));
  assert.equal(await store.read("toString"), undefined, "only the providers in the file");

  await Promise.all([store.write("anthropic", entry("claude")), store.write("openrouter", entry("mix")), store.delete("openai")]);
  assert.deepEqual(Object.keys(JSON.parse(await readFile(path, "utf8"))), ["anthropic", "openrouter"]);
  // What it hands out is a copy.
  const read = (await store.read("anthropic"))!;
  read.checkedAt = 99;
  assert.equal((await store.read("anthropic"))!.checkedAt, 1);
});

test("a catalog cache that can't be read is empty, and is written again", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "pispark-models-store-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "models-store.json");
  await writeFile(path, "{ not json");
  const store = catalogStore(path);
  assert.equal(await store.read("openai"), undefined);
  await store.write("openai", entry("gpt"));
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), { openai: entry("gpt") });
  const aborted = AbortSignal.abort();
  await assert.rejects(store.read("openai", { signal: aborted }));
});
