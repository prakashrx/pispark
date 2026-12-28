import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { AgentStore } from "../src/core/agents/store.js";
import {
  bindingOf,
  catalogIcon,
  checkCycles,
  extensionCatalog,
  listAgents,
  resolveSetup,
  setExtensionValue,
  viewAgent,
} from "../src/core/agents/resolve.js";
import { DEFAULT_TOOLS, frontmatter, AgentError, slug, validateDefinition } from "../src/core/agents/format.js";
import { missingSetting } from "../src/contract/agent-protocol.js";
import { testHome } from "./fixtures/home.js";

const code = (expected: string) => (error: unknown) => error instanceof AgentError && error.code === expected;
const SESSION = "11111111-1111-4111-8111-111111111111";

async function store() {
  const h = await testHome("pispark-agents-");
  const s = new AgentStore(join(h.home, "agents"), join(h.home, "sessions"), () => "dev");
  // The store watches its folder; stop watching before the folder is removed.
  return {
    ...h,
    store: s,
    remove: async () => {
      await s.shutdown();
      await h.remove();
    },
  };
}

test("first start creates a Default agent with Pi's built-in tools", async (t) => {
  const { store: s, home, remove } = await store();
  t.after(remove);
  const saved = JSON.parse(readFileSync(join(home, "agents", "default", "agent.json"), "utf8"));
  assert.equal(saved.name, "Default");
  assert.deepEqual(
    saved.on,
    DEFAULT_TOOLS.map((tool) => `tool:${tool}`),
  );
  const setup = resolveSetup(s, { agent: "default" });
  assert.deepEqual(setup.toolsOn, [...DEFAULT_TOOLS]);
  assert.deepEqual(setup.layers, [{ id: "default", name: "Default" }]);
  assert.equal(s.list()[0]!.builtIn, true);
});

test("readable slug IDs, revision-checked saves, delete rules", async (t) => {
  const { store: s, remove } = await store();
  t.after(remove);
  assert.equal(
    slug("My Dev Helper!", () => false),
    "my-dev-helper",
  );
  assert.equal(
    slug("Default", () => false),
    "default-2",
  );
  const dev = s.create({ name: "Dev" });
  assert.equal(dev.id, "dev");
  assert.equal(s.create({ name: "Dev" }).id, "dev-2");
  const saved = s.save({ agent: "dev" }, dev.revision, { name: "Dev", description: "Coding" });
  assert.throws(() => s.save({ agent: "dev" }, dev.revision, { name: "Stale" }), code("revision-conflict"));
  assert.equal(s.read({ agent: "dev" }).revision, saved.revision);
  s.create({ name: "Child", base: ["dev"] });
  assert.throws(() => s.remove("dev"), code("in-use"));
  assert.throws(() => s.remove("default"), code("built-in"));
  s.remove("child");
  s.remove("dev");
  assert.equal(s.exists({ agent: "dev" }), false);
  assert.throws(() => s.create({ name: "X", base: ["nope"] }), code("missing-parent"));
});

test("frontmatter undoes what quotes escape", () => {
  const { data } = frontmatter(
    ["---", String.raw`double: "Use when: he says \"ship it\""`, "single: 'When it''s done'", String.raw`other: "a \x41"`, "---", ""].join(
      "\n",
    ),
  );
  assert.deepEqual(data, { double: 'Use when: he says "ship it"', single: "When it's done", other: String.raw`a \x41` });
});

test("frontmatter reads plain, quoted, folded and literal values", () => {
  const { data, body } = frontmatter(
    '---\nname: review\ndescription: >-\n  Split work into\n  small PRs.\nnote: |\n  line one\n  line two\nquoted: "hi"\n---\nBody',
  );
  assert.deepEqual(data, {
    name: "review",
    description: "Split work into small PRs.",
    note: "line one\nline two",
    quoted: "hi",
  });
  assert.equal(body, "Body");
});

test("the format is strict: unknown keys, bad switches and Default as a parent are refused", () => {
  for (const bad of [
    { name: "A", tools: ["read"] },
    { name: "A", base: ["default"] },
    { name: "A", off: ["skill"] },
    { name: "A", on: ["tool:x"], off: ["tool:x"] },
    { name: "A", settings: { temperature: 1 } },
    { name: " padded " },
    {},
  ])
    assert.throws(() => validateDefinition(bad), code("invalid-definition"));
  assert.deepEqual(validateDefinition({ base: ["dev"] }, { sessionLayer: true }), {
    base: ["dev"],
  });
});

test("resolution: Default first, diamond parents once, later layers win, off and back on", async (t) => {
  const { store: s, agent, remove } = await store();
  t.after(remove);
  await agent("default", { name: "Default", on: ["tool:read", "tool:bash"] }, { "instructions/tone.md": "Be friendly." });
  await agent(
    "dev",
    { name: "Dev", off: ["instruction:tone", "tool:bash"] },
    { "skills/review/SKILL.md": "---\nname: review\ndescription: Review code\n---\nSteps" },
  );
  await agent(
    "writer",
    { name: "Writer", settings: { thinking: "low" } },
    { "prompts/outline.md": "---\ndescription: Outline a piece\n---\nOutline $1" },
  );
  await agent("mine", { name: "Mine", base: ["dev", "writer"] });
  const setup = resolveSetup(s, { agent: "mine" });
  assert.deepEqual(
    setup.layers.map((l) => l.id),
    ["default", "dev", "writer", "mine"],
  );
  // Writer doesn't re-apply Default, so Dev's off holds.
  const tone = setup.items.find((i) => i.name === "tone")!;
  assert.equal(tone.on, false);
  assert.deepEqual(tone.switchedBy, { id: "dev", name: "Dev" });
  assert.deepEqual(setup.instructions, []);
  assert.deepEqual(setup.toolsOn, ["read"]);
  assert.ok(setup.toolsOff.includes("bash"));
  assert.equal(setup.skillDirs.length, 1);
  assert.equal(setup.prompts[0]!.name, "outline");
  assert.equal(setup.prompts[0]!.description, "Outline a piece");
  assert.equal(setup.settings.thinking, "low");

  // Turning it back on, and replacing an inherited item by name.
  await agent(
    "mine",
    { name: "Mine", base: ["dev", "writer"], on: ["instruction:tone", "tool:bash"] },
    { "skills/review/SKILL.md": "---\nname: review\n---\nMy steps" },
  );
  const again = resolveSetup(s, { agent: "mine" });
  assert.deepEqual(again.instructions, [{ name: "tone", text: "Be friendly." }]);
  assert.deepEqual(again.toolsOn, ["read", "bash"]);
  const review = again.items.find((i) => i.name === "review")!;
  assert.deepEqual(review.origin, { id: "mine", name: "Mine" });
  assert.deepEqual(review.replaced, [{ id: "dev", name: "Dev" }]);
  assert.notEqual(again.fingerprint, setup.fingerprint);
});

test("fingerprints follow content; cycles are refused; a missing parent is reported in the view", async (t) => {
  const { store: s, agent, home, remove } = await store();
  t.after(remove);
  await agent("dev", { name: "Dev" }, { "instructions/a.md": "one" });
  const first = resolveSetup(s, { agent: "dev" }).fingerprint;
  assert.equal(resolveSetup(s, { agent: "dev" }).fingerprint, first);
  await writeFile(join(home, "agents", "dev", "instructions", "a.md"), "two");
  assert.notEqual(resolveSetup(s, { agent: "dev" }).fingerprint, first);

  await agent("a", { name: "A", base: ["b"] });
  await agent("b", { name: "B" });
  assert.throws(() => checkCycles(s, { agent: "b" }, { name: "B", base: ["a"] }), code("cycle"));
  assert.throws(() => s.save({ agent: "a" }, s.read({ agent: "a" }).revision, { name: "A", base: ["a"] }), code("cycle"));
  await agent("orphan", { name: "Orphan", base: ["gone"] });
  const view = viewAgent(s, { agent: "orphan" });
  assert.equal(view.error, "missing-parent");
  assert.equal(view.detail, "gone");
  assert.throws(() => resolveSetup(s, { agent: "orphan" }), code("missing-parent"));
});

test("item files: create, revision-checked replace, path rules, skill folders delete whole", async (t) => {
  const { store: s, home, remove } = await store();
  t.after(remove);
  s.create({ name: "Dev" });
  const target = { agent: "dev" };
  const created = s.writeFile(target, "instructions/tone.md", null, "Short.");
  assert.throws(() => s.writeFile(target, "instructions/tone.md", null, "again"), code("revision-conflict"));
  const replaced = s.writeFile(target, "instructions/tone.md", created.revision, "Shorter.");
  assert.equal(s.readFile(target, "instructions/tone.md").text, "Shorter.");
  for (const bad of [
    "../x.md",
    "instructions/a/b.md",
    "agent.json",
    "instructions/.hidden.md",
    "skills/x/.env",
    "skills/x/../../agent.json",
  ])
    assert.throws(() => s.readFile(target, bad), code("invalid-path"));
  // A skill's other files can be read, not written.
  assert.throws(() => s.readFile(target, "skills/x/run.sh"), code("not-found"));
  assert.throws(() => s.writeFile(target, "skills/x/run.sh", null, "echo"), code("invalid-path"));
  const skill = s.writeFile(target, "skills/review/SKILL.md", null, "---\nname: review\n---\n");
  await mkdir(join(home, "agents", "dev", "skills", "review", "scripts"));
  s.deleteFile(target, "skills/review/SKILL.md", skill.revision);
  assert.equal(existsSync(join(home, "agents", "dev", "skills", "review")), false);
  s.deleteFile(target, "instructions/tone.md", replaced.revision);
  assert.equal(resolveSetup(s, target).items.length, 0);
});

test("session layers: a session reads its agent until edited, then layers on top without changing it", async (t) => {
  const { store: s, agent, remove } = await store();
  t.after(remove);
  await agent("dev", { name: "Dev" }, { "instructions/a.md": "agent" });
  const session = { session: SESSION };
  assert.equal(s.exists(session), false);
  assert.deepEqual(s.read(session), { definition: { base: ["dev"] }, revision: "" });
  assert.equal(resolveSetup(s, session).fingerprint, resolveSetup(s, { agent: "dev" }).fingerprint);
  const changes: unknown[] = [];
  s.onChange((target) => changes.push(target));
  s.writeFile(session, "instructions/b.md", null, "session only");
  assert.equal(s.exists(session), true);
  const setup = resolveSetup(s, session);
  assert.deepEqual(
    setup.layers.map((l) => l.id),
    ["default", "dev", "session"],
  );
  assert.deepEqual(
    setup.instructions.map((i) => i.text),
    ["agent", "session only"],
  );
  assert.deepEqual(
    resolveSetup(s, { agent: "dev" }).instructions.map((i) => i.text),
    ["agent"],
  );
  assert.ok(changes.length >= 1);
});

test("a session on Default gets a layer with no listed parents", async (t) => {
  const h = await testHome("pispark-agents-");
  const s = new AgentStore(join(h.home, "agents"), join(h.home, "sessions"), () => "default");
  t.after(async () => {
    await s.shutdown();
    await h.remove();
  });
  const session = { session: SESSION };
  assert.deepEqual(s.read(session), { definition: {}, revision: "" });
  assert.equal(resolveSetup(s, session).fingerprint, resolveSetup(s, { agent: "default" }).fingerprint);
  s.save(session, "", { off: ["tool:bash"] });
  const setup = resolveSetup(s, session);
  assert.deepEqual(
    setup.layers.map((l) => l.id),
    ["default", "session"],
  );
  assert.ok(!setup.toolsOn.includes("bash"));
  assert.ok(resolveSetup(s, { agent: "default" }).toolsOn.includes("bash"));
});

test("a working folder: absolute, inherited from the nearest layer, not for Default or a session's own layer, checked when it is set", async (t) => {
  const { store: s, agent, folder, remove } = await store();
  t.after(remove);
  const project = await folder("project");
  const other = await folder("other");
  for (const bad of [
    { name: "A", folder: "relative/path" },
    { name: "A", folder: "" },
    { name: "A", folder: 3 },
  ])
    assert.throws(() => validateDefinition(bad), code("invalid-definition"));
  assert.throws(() => validateDefinition({ base: ["dev"], folder: project }, { sessionLayer: true }), code("invalid-definition"));

  await agent("role", { name: "Role" });
  await agent("project", { name: "Project", base: ["role"], folder: project });
  await agent("reviewer", { name: "Reviewer", base: ["project"] });
  await agent("moved", { name: "Moved", base: ["project"], folder: other });
  const setup = (id: string) => resolveSetup(s, { agent: id });
  assert.equal(setup("role").folder, undefined);
  assert.equal(setup("project").folder, project);
  assert.equal(viewAgent(s, { agent: "reviewer" }).folder, project);
  assert.equal(bindingOf(s, { agent: "moved" }).folder, other);
  assert.deepEqual(
    listAgents(s)
      .filter((summary) => !summary.bundled)
      .map((summary) => [summary.id, summary.folder]),
    [
      ["default", undefined],
      ["moved", other],
      ["project", project],
      ["reviewer", project],
      ["role", undefined],
    ],
  );
  // A project agent's sessions read their folder's AGENTS.md: becoming one changes the setup, which folder does not.
  assert.notEqual(setup("project").fingerprint, setup("role").fingerprint);
  assert.equal(setup("moved").fingerprint, setup("project").fingerprint);

  // The folder must be there when it is set. One that has since gone does not stop other edits.
  const role = s.read({ agent: "role" });
  assert.throws(() => s.save({ agent: "role" }, role.revision, { name: "Role", folder: join(project, "missing") }), code("folder"));
  s.save({ agent: "role" }, role.revision, { name: "Role", folder: project });
  assert.equal(setup("role").folder, project);
  await rm(other, { recursive: true });
  const moved = s.read({ agent: "moved" });
  s.save({ agent: "moved" }, moved.revision, { ...moved.definition, description: "Still editable" });
  // Every agent builds on Default, so it names none.
  const base = s.read({ agent: "default" });
  assert.throws(() => s.save({ agent: "default" }, base.revision, { ...base.definition, folder: project }), code("invalid-definition"));
});

test("a home view: a view key, inherited from the nearest layer, not for Default or a session's own layer, and no part of the setup", async (t) => {
  const { store: s, agent, remove } = await store();
  t.after(remove);
  for (const bad of [
    { name: "A", home: "two words" },
    { name: "A", home: "" },
    { name: "A", home: 3 },
    { name: "A", home: "x".repeat(65) },
  ])
    assert.throws(() => validateDefinition(bad), code("invalid-definition"));
  assert.throws(() => validateDefinition({ base: ["dev"], home: "desk" }, { sessionLayer: true }), code("invalid-definition"));

  await agent("role", { name: "Role" });
  await agent("app", { name: "App", base: ["role"], home: "desk" });
  await agent("variant", { name: "Variant", base: ["app"] });
  await agent("other", { name: "Other", base: ["app"], home: "board" });
  assert.deepEqual(bindingOf(s, { agent: "role" }), {});
  assert.deepEqual(bindingOf(s, { agent: "variant" }), { home: "desk" });
  assert.equal(viewAgent(s, { agent: "other" }).home, "board");
  assert.deepEqual(
    listAgents(s)
      .filter((summary) => !summary.bundled)
      .map((summary) => [summary.id, summary.home]),
    [
      ["default", undefined],
      ["app", "desk"],
      ["other", "board"],
      ["role", undefined],
      ["variant", "desk"],
    ],
  );
  // Which view shows first is the client's business: the agent's setup is the same.
  assert.equal(resolveSetup(s, { agent: "app" }).fingerprint, resolveSetup(s, { agent: "role" }).fingerprint);
  const base = s.read({ agent: "default" });
  assert.throws(() => s.save({ agent: "default" }, base.revision, { ...base.definition, home: "desk" }), code("invalid-definition"));
});

test("extension settings: declared in package.json, set per agent, nearest layer wins, and become Pi flag values", async (t) => {
  const { store: s, agent, remove } = await store();
  t.after(remove);
  const manifest = JSON.stringify({
    name: "search",
    pi: { extensions: ["./index.ts"] },
    pispark: {
      settings: {
        "api-key": { type: "secret", label: "API key", required: true },
        results: { type: "number", default: 5 },
        depth: { type: "choice", options: ["basic", "advanced"], default: "basic" },
        "safe-search": { type: "boolean", default: true },
        "Bad Name": { type: "text" },
        mystery: { type: "colour" },
      },
    },
  });
  await agent(
    "default",
    { name: "Default", on: ["tool:read"], extensionSettings: { search: { "api-key": "SEARCH_KEY", results: 8 } } },
    { "extensions/search/index.ts": "export default () => {}", "extensions/search/package.json": manifest },
  );
  await agent("dev", { name: "Dev", extensionSettings: { search: { results: 3, depth: "nonsense" } } });

  const setup = resolveSetup(s, { agent: "dev" });
  const settings = setup.items.find((i) => i.name === "search")!.settings!;
  assert.deepEqual(
    settings.map((x) => [x.name, x.value, x.setBy?.id]),
    [
      ["api-key", "SEARCH_KEY", "default"],
      ["results", 3, "dev"],
      // A value that doesn't suit its type is ignored: the default stands.
      ["depth", "basic", undefined],
      ["safe-search", true, undefined],
    ],
  );
  assert.equal(settings[0]!.required, true);
  assert.deepEqual(setup.flags, [
    { name: "results", value: "3" },
    { name: "depth", value: "basic" },
    { name: "safe-search", value: true },
  ]);
  // Secret settings are read when the extension's tools run, so they stay out of the fingerprint.
  assert.deepEqual(setup.secretSettings, [
    { extension: "search", flag: "api-key", label: "API key", required: true, secret: "SEARCH_KEY" },
  ]);
  const before = setup.fingerprint;
  await agent("dev", { name: "Dev", extensionSettings: { search: { results: 4 } } });
  assert.notEqual(resolveSetup(s, { agent: "dev" }).fingerprint, before, "a changed value restarts sessions");

  assert.throws(() => validateDefinition({ name: "X", extensionSettings: { search: { "Bad Name": 1 } } }), code("invalid-definition"));
  assert.throws(() => validateDefinition({ name: "X", extensionSettings: { search: { key: { nested: 1 } } } }), code("invalid-definition"));
});

test("an extension needs the first required setting that is empty, or names a secret that isn't there", () => {
  const key = { name: "key", type: "secret", label: "Tavily API key", required: true } as const;
  const has = (name: string) => name === "TAVILY_API_KEY";
  assert.equal(missingSetting([key], has)?.label, "Tavily API key");
  assert.equal(missingSetting([{ ...key, value: "GONE" }], has)?.name, "key");
  assert.equal(missingSetting([{ ...key, value: "TAVILY_API_KEY" }], has), undefined);
  assert.equal(missingSetting([{ name: "model", type: "text" }], has), undefined);
  assert.equal(missingSetting(undefined, has), undefined);
});

test("extension settings start from Settings: below Default, listed with their values, checked against the declaration", async (t) => {
  const { store: s, agent, home, remove } = await store();
  t.after(remove);
  const manifest = JSON.stringify({
    name: "search",
    pi: { extensions: ["./index.ts"] },
    pispark: { settings: { "api-key": { type: "secret" }, results: { type: "number", default: 5 }, region: { type: "text" } } },
  });
  await agent(
    "default",
    { name: "Default", on: ["tool:read"], extensionSettings: { search: { results: 8 } } },
    { "extensions/search/index.ts": "export default () => {}", "extensions/search/package.json": manifest },
  );
  await agent(
    "dev",
    { name: "Dev", extensionSettings: { search: { region: "eu" } } },
    { "extensions/app/index.ts": "export default () => {}", "extensions/app/package.json": manifest },
  );
  setExtensionValue(s, "search", "api-key", "SEARCH_KEY");
  setExtensionValue(s, "search", "results", 20);
  setExtensionValue(s, "search", "region", "us");
  // Settings, then Default, then the agent: the nearest value wins, setting by setting.
  assert.deepEqual(
    resolveSetup(s, { agent: "dev" })
      .items.find((i) => i.name === "search")!
      .settings!.map((x) => [x.name, x.value, x.setBy?.id]),
    [
      ["api-key", "SEARCH_KEY", "settings"],
      ["results", 8, "default"],
      ["region", "eu", "dev"],
    ],
  );
  // Listed for Settings with the values every agent starts from (PiSpark's own extensions too).
  const search = () => extensionCatalog(s).find((e) => e.name === "search")!;
  assert.deepEqual(
    search().settings.map((x) => x.value),
    ["SEARCH_KEY", 20, "us"],
  );
  assert.ok(extensionCatalog(s).some((e) => e.name === "browser"));
  // An agent's own extension is set on that agent, not for every agent.
  assert.ok(resolveSetup(s, { agent: "dev" }).items.some((i) => i.name === "app" && i.settings?.length));
  assert.ok(!extensionCatalog(s).some((e) => e.name === "app"));
  assert.throws(() => setExtensionValue(s, "app", "region", "eu"), code("not-found"));
  // An extension's own icon.svg is listed by its version and served by name; none, none.
  assert.equal(search().icon, undefined);
  writeFileSync(join(home, "agents", "default", "extensions", "search", "icon.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>");
  assert.match(search().icon ?? "", /^[a-z0-9]+$/);
  assert.match(catalogIcon(s, "search")!.file, /icon\.svg$/);
  assert.ok(catalogIcon(s, "browser"), "PiSpark's own extensions have icons");
  assert.equal(catalogIcon(s, "nothing"), undefined);
  // Cleared, a setting falls back to the extension's own default.
  setExtensionValue(s, "search", "results", null);
  assert.equal(search().settings[1]!.value, 5);
  assert.throws(() => setExtensionValue(s, "search", "results", "many"), code("invalid-input"));
  assert.throws(() => setExtensionValue(s, "search", "nothing", 1), code("not-found"));
});

test("on first start with Settings, values set on Default move there once and Default stops setting them", async (t) => {
  const h = await testHome("pispark-agents-");
  const dir = join(h.home, "agents", "default");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "agent.json"), JSON.stringify({ name: "Default", extensionSettings: { search: { results: 8 } } }));
  const s = new AgentStore(join(h.home, "agents"), join(h.home, "sessions"), () => "dev");
  t.after(async () => {
    await s.shutdown();
    await h.remove();
  });
  assert.deepEqual(s.extensionValues.all(), { search: { results: 8 } });
  assert.equal(s.read({ agent: "default" }).definition.extensionSettings, undefined);
  assert.deepEqual(JSON.parse(readFileSync(join(h.home, "extension-settings.json"), "utf8")), {
    version: 1,
    values: { search: { results: 8 } },
  });
});
