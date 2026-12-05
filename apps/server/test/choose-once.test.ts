import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, rm, writeFile, readFile, realpath } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, sep } from "node:path";

import { ModelDefaults, parseModelPattern, modelPattern } from "../src/core/runtime/provider-storage.js";
import { listFolder } from "../src/core/runtime/folders.js";
import { SessionRuntime } from "../src/core/runtime/session-runtime.js";
import { providerErrorMessages } from "../src/contract/provider-protocol.js";
import { localProviderSettings } from "./fixtures/provider-settings.js";

const id = "pispark-local-test";

test("Your models: Pi's enabledModels patterns, with a thinking level and ids holding a slash", () => {
  assert.deepEqual(parseModelPattern("openrouter/anthropic/claude-opus:high"), {
    provider: "openrouter",
    id: "anthropic/claude-opus",
    thinking: "high",
  });
  assert.deepEqual(parseModelPattern("openai/gpt-6:latest"), { provider: "openai", id: "gpt-6:latest" });
  assert.equal(parseModelPattern("no-slash"), undefined);
  assert.equal(parseModelPattern(42), undefined);
  assert.equal(modelPattern({ provider: "openai", id: "gpt-6", thinking: "low" }), "openai/gpt-6:low");
});

test("Your models: an older file starts with its default; the default is always one of the models", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "pispark-models-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "settings.json"), JSON.stringify({ version: 1, defaultModel: { provider: "a", id: "one" } }));
  const defaults = new ModelDefaults(root);
  await defaults.load();
  assert.deepEqual(defaults.models, [{ provider: "a", id: "one" }]);

  await defaults.saveModels([
    { provider: "a", id: "one" },
    { provider: "b", id: "two", thinking: "high" },
    { provider: "a", id: "one" },
  ]);
  assert.deepEqual(defaults.patterns, ["a/one", "b/two:high"], "duplicates go");
  assert.deepEqual(defaults.value, { provider: "a", id: "one" }, "a default still there stays");

  await defaults.saveModels([{ provider: "b", id: "two", thinking: "high" }]);
  assert.deepEqual(defaults.value, { provider: "b", id: "two" }, "the first model takes over a removed default");

  await defaults.save({ provider: "c", id: "three" });
  assert.deepEqual(defaults.patterns, ["b/two:high", "c/three"], "a new default joins the list");

  await defaults.saveModels([]);
  assert.equal(defaults.value, null, "no models, no default");
  const stored = JSON.parse(await readFile(join(root, "settings.json"), "utf8"));
  assert.deepEqual(stored, { version: 1, defaultModel: null, enabledModels: [] });
});

test("Model choice: no default or a default that can't run says so; a kept thinking level starts the session", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "pispark-choice-"));
  const f = await localProviderSettings(root);
  const sessions = new SessionRuntime({ home: join(root, "pispark") }, f.settings);
  t.after(async () => {
    await sessions.shutdown();
    await f.settings.close();
    await rm(root, { recursive: true, force: true });
  });
  f.control.automatic = true;

  await assert.rejects(sessions.create({ folder: root }), (error: { code?: string; detail?: string }) => {
    assert.equal(error.code, "model-unavailable");
    assert.equal(error.detail, providerErrorMessages["no-default-model"]);
    return true;
  });

  await writeFile(f.authPath, JSON.stringify({ [id]: { type: "api_key", key: "test-key" } }));
  await f.runtime.refresh({ allowNetwork: false });
  await f.settings.setModels([{ provider: id, id: "deterministic", thinking: "high" }]);
  const catalog = await f.settings.catalog();
  assert.deepEqual(catalog.defaultModel, { provider: id, id: "deterministic" });
  assert.deepEqual(catalog.models, [{ provider: id, id: "deterministic", thinking: "high" }]);
  assert.ok(catalog.providers.find((p) => p.id === id)!.models.every((m) => Array.isArray(m.thinking) && m.thinking.length));

  await assert.rejects(f.settings.setModels([{ provider: id, id: "missing" }]), /provider-unavailable/);

  const created = await sessions.create({ folder: root });
  const thinking = created.thinking;
  if (thinking && thinking.levels.includes("high")) assert.equal(thinking.level, "high", "the level kept with the model");
  const picked = await sessions.create({ folder: root, thinking: "off" });
  assert.equal(picked.thinking?.level ?? "off", "off", "a level picked for the session wins");
  await assert.rejects(sessions.create({ folder: root, thinking: "loud" as never }), /invalid-input/);

  await f.settings.logout(id);
  await assert.rejects(sessions.create({ folder: root }), (error: { code?: string; detail?: string }) => {
    assert.equal(error.code, "model-unavailable");
    assert.equal(error.detail, providerErrorMessages["default-unavailable"]);
    return true;
  });
});

test("Recent folders are the folders chosen, newest first, and only those still there", async (t) => {
  // The folder as the host writes it (on Windows a temporary folder may come in its short form).
  const root = await realpath(await mkdtemp(join(tmpdir(), "pispark-recent-")));
  const f = await localProviderSettings(root);
  const sessions = new SessionRuntime({ home: join(root, "pispark") }, f.settings);
  t.after(async () => {
    await sessions.shutdown();
    await f.settings.close();
    await rm(root, { recursive: true, force: true });
  });
  await writeFile(f.authPath, JSON.stringify({ [id]: { type: "api_key", key: "test-key" } }));
  await f.runtime.refresh({ allowNetwork: false });
  await f.settings.setModels([{ provider: id, id: "deterministic" }]);
  const one = join(root, "one");
  const two = join(root, "two");
  await mkdir(one);
  await mkdir(two);
  await sessions.create({ folder: one });
  await sessions.create({ folder: two });
  await sessions.create({ folder: one });
  assert.deepEqual(sessions.recentFolders().slice(0, 2), [one, two]);
  await rm(two, { recursive: true });
  assert.deepEqual(sessions.recentFolders(), [one]);
});

test("A folder's listing: folders by name, files when asked, ~ for home, nothing for a path that isn't a folder", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "pispark-folders-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "Beta"));
  await mkdir(join(root, "alpha"));
  await writeFile(join(root, "notes.md"), "x");

  const listing = await listFolder(root + sep);
  assert.equal(listing.exists, true);
  assert.deepEqual(listing.folders, ["alpha", "Beta"]);
  assert.equal(listing.files, undefined);
  assert.equal(listing.separator, sep);
  assert.deepEqual((await listFolder(root, true)).files, ["notes.md"]);

  assert.equal((await listFolder(join(root, "notes.md"))).exists, false);
  assert.equal((await listFolder(join(root, "missing"))).exists, false);
  assert.equal((await listFolder("relative/path")).exists, false);
  const home = await listFolder("~");
  assert.equal(home.path, homedir());
  assert.equal(home.exists, true);
});
