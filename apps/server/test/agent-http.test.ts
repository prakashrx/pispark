import assert from "node:assert/strict";
import { once } from "node:events";
import { test, type TestContext } from "node:test";
import { join } from "node:path";
import { writeFile } from "node:fs/promises";
import { createAppServer } from "../src/http/server.js";
import { SessionRuntime } from "../src/core/runtime/session-runtime.js";
import { SessionHttp } from "../src/http/session-http.js";
import { SafeLogger } from "../src/core/logger.js";
import type { AgentSummary, AgentView } from "../src/contract/agent-protocol.js";
import { testHome } from "./fixtures/home.js";

async function fixture(t: TestContext) {
  const h = await testHome("pispark-agent-http-");
  const logs: string[] = [];
  const logger = new SafeLogger({
    sink: async (line) => {
      logs.push(line);
    },
  });
  h.provider.automatic = true;
  const runtime = new SessionRuntime(h.configuration, undefined, logger);
  const http = new SessionHttp(runtime, undefined, undefined, logger);
  const server = createAppServer({ sessions: http, logger });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  t.after(async () => {
    await http.shutdown();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await logger.close();
    await h.remove();
  });
  const post = (operation: string, value: unknown, origin = base) =>
    fetch(`${base}/api/agents/${operation}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify(value),
    });
  const ok = async <T>(operation: string, value: unknown): Promise<T> => {
    const response = await post(operation, value);
    assert.equal(response.status, 200, await response.clone().text());
    return response.json() as Promise<T>;
  };
  const list = async () =>
    (
      (await (await fetch(`${base}/api/agents`)).json()) as {
        agents: AgentSummary[];
      }
    ).agents;
  return { ...h, runtime, base, logs, post, ok, list };
}

test("agent HTTP: list Default, create, view the resolved layers, revision-checked save", async (t) => {
  const f = await fixture(t);
  assert.deepEqual(
    (await f.list()).map((p) => [p.id, p.builtIn, p.bundled]),
    [
      ["default", true, undefined],
      ["agent-builder", false, true],
      ["app-builder", false, true],
    ],
  );
  const { id } = await f.ok<{ id: string }>("create", {
    name: "Dev helper",
    description: "Coding",
  });
  assert.equal(id, "dev-helper");
  const view = await f.ok<AgentView>("read", { target: { agent: id } });
  assert.deepEqual(
    view.layers.map((l) => l.id),
    ["default", "dev-helper"],
  );
  assert.ok(view.tools.find((tool) => tool.name === "bash")!.on);
  const saved = await f.ok<{ revision: string }>("save", {
    target: { agent: id },
    expectedRevision: view.revision,
    definition: { ...view.definition, off: ["tool:bash"] },
  });
  const stale = await f.post("save", {
    target: { agent: id },
    expectedRevision: view.revision,
    definition: view.definition,
  });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).error, "revision-conflict");
  const after = await f.ok<AgentView>("read", { target: { agent: id } });
  assert.equal(after.revision, saved.revision);
  assert.equal(after.tools.find((tool) => tool.name === "bash")!.on, false);
  const cycle = await f.post("save", {
    target: { agent: "default" },
    expectedRevision: (await f.ok<AgentView>("read", { target: { agent: "default" } })).revision,
    definition: { name: "Default", base: ["dev-helper"] },
  });
  assert.equal(cycle.status, 400);
});

test("agent HTTP: an agent's icon is its icon.svg or icon.png, versioned, served so it can't run anything", async (t) => {
  const f = await fixture(t);
  const { id } = await f.ok<{ id: string }>("create", { name: "Feed" });
  const summary = async (agent: string) => (await f.list()).find((each) => each.id === agent)!;
  // None yet: no icon, and asking for it is a plain 404.
  assert.equal((await summary(id)).icon, undefined);
  assert.equal((await fetch(`${f.base}/api/agents/${id}/icon`)).status, 404);
  // A PNG, then an SVG beside it: the SVG wins, and the version changes with the file.
  await writeFile(join(f.home, "agents", id, "icon.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  const png = (await summary(id)).icon;
  assert.ok(png);
  await writeFile(join(f.home, "agents", id, "icon.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"/>');
  const svg = (await summary(id)).icon;
  assert.ok(svg && svg !== png);
  const served = await fetch(`${f.base}/api/agents/${id}/icon?v=${svg}`);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get("content-type"), "image/svg+xml");
  assert.match(served.headers.get("content-security-policy") ?? "", /sandbox/);
  assert.equal(served.headers.get("x-content-type-options"), "nosniff");
  // Too big is no icon; an id that isn't one is not found.
  await writeFile(join(f.home, "agents", id, "icon.svg"), "x".repeat(256 * 1024 + 1));
  assert.equal((await summary(id)).icon, png);
  assert.notEqual((await fetch(`${f.base}/api/agents/..%2Fx/icon`)).status, 200);
  // A bundled agent ships one.
  assert.ok((await summary("app-builder")).icon);
  // Default falls back to the app's mark until its own folder has one.
  assert.ok((await summary("default")).icon);
  assert.equal((await fetch(`${f.base}/api/agents/default/icon`)).headers.get("content-type")?.split(";")[0], "image/svg+xml");
});

test("agent HTTP: item files, session layers and delete rules", async (t) => {
  const f = await fixture(t);
  await f.ok("create", { name: "Dev" });
  const target = { agent: "dev" };
  const file = await f.ok<{ revision: string }>("file/write", {
    target,
    path: "skills/review/SKILL.md",
    expectedRevision: null,
    text: "---\nname: review\ndescription: Review code\n---\nSteps",
  });
  const view = await f.ok<AgentView>("read", { target });
  const skill = view.items.find((item) => item.name === "review")!;
  assert.equal(skill.description, "Review code");
  assert.equal(skill.path, "skills/review/SKILL.md");
  assert.equal((await f.ok<{ text: string }>("file/read", { target, path: skill.path })).text.includes("Steps"), true);
  // A session layer is created by its first edit and stacks on the session's agent.
  const session = await f.runtime.create({ folder: await f.folder("work"), agent: "dev" });
  const layer = { session: session.id };
  const before = await f.ok<AgentView>("read", { target: layer });
  assert.equal(before.revision, "");
  assert.deepEqual(before.definition, { base: ["dev"] });
  await f.ok("save", {
    target: layer,
    expectedRevision: "",
    definition: { base: ["dev"], off: ["skill:review"] },
  });
  const layered = await f.ok<AgentView>("read", { target: layer });
  assert.deepEqual(
    layered.layers.map((l) => l.id),
    ["default", "dev", "session"],
  );
  assert.equal(layered.items.find((i) => i.name === "review")!.on, false);
  assert.equal(f.runtime.list()[0]!.agent.layered, true);
  await f.ok("file/delete", { target, path: skill.path, expectedRevision: file.revision });
  assert.equal((await f.ok<AgentView>("read", { target })).items.length, 0);
  const builtIn = await f.post("delete", { id: "default" });
  assert.equal((await builtIn.json()).error, "built-in");
  await f.ok("delete", { id: "dev" });
  assert.deepEqual(
    (await f.list()).map((p) => p.id),
    ["default", "agent-builder", "app-builder"],
  );
});

test("agent HTTP: strict inputs, same-origin guard and content-free failure logs", async (t) => {
  const f = await fixture(t);
  for (const [operation, value] of [
    ["read", { target: { agent: "../x" } }],
    ["read", { target: { agent: "a", session: "b" } }],
    ["read", { target: { agent: "default" }, extra: true }],
    ["create", { name: "X", tools: ["bash"] }],
    ["save", { target: { agent: "default" }, expectedRevision: "nope", definition: {} }],
    ["file/read", { target: { agent: "default" }, path: "../../etc/passwd" }],
    ["file/read", { target: { agent: "default" }, path: 4 }],
    ["file/write", { target: { agent: "default" }, path: "x", expectedRevision: null, text: 4 }],
    ["create", { name: "X", description: 4 }],
    ["create", { name: "X", base: ["valid", 4] }],
    ["file/write", { target: { agent: "default" }, path: "agent.json", expectedRevision: null, text: "{}" }],
  ] as const) {
    const response = await f.post(operation, value);
    assert.equal(response.status, 400, `${operation} ${JSON.stringify(value)}`);
  }
  assert.equal((await f.post("unknown", {})).status, 404);
  assert.equal((await f.post("read", { target: { agent: "missing" } })).status, 404);
  assert.equal((await f.post("create", { name: "Evil" }, "http://evil.invalid")).status, 403);
  await f.post("create", { name: "PRIVATE-NAME", base: ["missing"] });
  assert.doesNotMatch(f.logs.join(""), /PRIVATE-NAME/);
  assert.match(f.logs.join(""), /missing-parent/);
});

test("agent HTTP: a working folder is refused when it is not there, then listed and shown in the view", async (t) => {
  const f = await fixture(t);
  const folder = await f.folder("project");
  const { id } = await f.ok<{ id: string }>("create", { name: "Project" });
  const view = await f.ok<AgentView>("read", { target: { agent: id } });
  const missing = await f.post("save", {
    target: { agent: id },
    expectedRevision: view.revision,
    definition: { ...view.definition, folder: join(folder, "missing") },
  });
  assert.equal(missing.status, 400);
  assert.equal((await missing.json()).error, "folder");
  await f.ok("save", { target: { agent: id }, expectedRevision: view.revision, definition: { ...view.definition, folder } });
  assert.equal((await f.ok<AgentView>("read", { target: { agent: id } })).folder, folder);
  assert.equal((await f.list()).find((agent) => agent.id === id)!.folder, folder);
  // A home view is saved and listed the same way.
  const current = await f.ok<AgentView>("read", { target: { agent: id } });
  await f.ok("save", { target: { agent: id }, expectedRevision: current.revision, definition: { ...current.definition, home: "desk" } });
  assert.equal((await f.ok<AgentView>("read", { target: { agent: id } })).home, "desk");
  assert.equal((await f.list()).find((agent) => agent.id === id)!.home, "desk");
});

test("agent HTTP: library files and Move to Shared library", async (t) => {
  const f = await fixture(t);
  const { id } = await f.ok<{ id: string }>("create", { name: "Owner" });
  const target = { agent: id };
  await f.ok("file/write", {
    target,
    path: "skills/notes/SKILL.md",
    expectedRevision: null,
    text: "---\nname: notes\ndescription: Notes\n---\n# Notes\n",
  });
  const view = await f.ok<AgentView>("read", { target });
  await f.ok("resource/promote", { target, type: "skills", name: "notes", expectedRevision: view.revision });
  const after = await f.ok<AgentView>("read", { target });
  const notes = after.items.find((item) => item.name === "notes")!;
  assert.deepEqual([notes.reference, notes.path, notes.usedBy], ["shared:notes", "skills/notes/SKILL.md", 1]);

  const shared = { library: "shared" };
  const file = await f.ok<{ text: string; revision: string }>("file/read", { target: shared, path: notes.path });
  await f.ok("file/write", { target: shared, path: notes.path, expectedRevision: file.revision, text: file.text + "More.\n" });
  assert.equal(
    (await f.post("file/write", { target: { library: "bundled" }, path: "skills/x/SKILL.md", expectedRevision: null, text: "x" })).status,
    400,
  );
  assert.equal((await f.post("file/read", { target: { library: "other" }, path: notes.path })).status, 400);
  // A path or a text that is not text is refused as bad input, not handed to the store.
  assert.equal((await f.post("file/read", { target: shared, path: { a: 1 } })).status, 400);
  assert.equal((await f.post("file/write", { target: shared, path: notes.path, expectedRevision: file.revision, text: 7 })).status, 400);
  assert.equal((await f.post("file/delete", { target: shared, path: notes.path, expectedRevision: file.revision })).status, 400);
  assert.equal(
    (await f.post("resource/promote", { target, type: "skills", name: "notes", expectedRevision: after.revision, extra: 1 })).status,
    400,
  );
});

/** An extension that fills in its `model` choice, and declares choices it doesn't (or can't) fill. */
const TALK = {
  "extensions/talk/package.json": JSON.stringify({
    type: "module",
    pispark: {
      settings: {
        model: { type: "choice", label: "Model" },
        broken: { type: "choice" },
        fixed: { type: "choice", options: ["a", "b"] },
        malformed: { type: "choice", options: "a,b" },
        empty: { type: "choice", options: [] },
      },
    },
  }),
  "extensions/talk/index.mjs": `import { extension } from "@pispark/extension";
export default extension((pi, pispark) => {
  pispark.settings.choices("model", async ({ signal }) => {
    const models = await pispark.models.getAvailableOfType("automatic-speech-recognition", { signal });
    return [{ value: "a/one", label: "One", group: "A" }, { bad: true }, ...models.map((m) => ({ value: m.id, label: m.name }))];
  });
  pispark.settings.choices("broken", () => { throw new Error("no list today"); });
});`,
};

test("agent HTTP: an extension's own choices, asked for when shown; only for a choice it declares to fill", async (t) => {
  const f = await fixture(t);
  const folder = await f.agent("talker", { name: "Talker" }, TALK);
  const choices = (setting: string, agent?: string) =>
    fetch(`${f.base}/api/extensions/talk/choices/${setting}${agent ? `?agent=${agent}` : ""}`);

  // Declared without options, a choice is the extension's to fill; a list, or a malformed or empty one, is not.
  const { declaredSettings } = await import("../src/core/agents/extension-settings.js");
  assert.deepEqual(
    declaredSettings(join(folder, "extensions/talk/index.mjs")).map((s) => [s.name, s.supplied ?? false]),
    [
      ["model", true],
      ["broken", true],
      ["fixed", false],
    ],
  );

  // From the agent's own setup; no providers here, so only the extension's own option, checked.
  const response = await choices("model", "talker");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { choices: [{ value: "a/one", label: "One", group: "A" }] });
  // Settings doesn't list an agent's own extension; one Default has, it does.
  assert.equal((await choices("model")).status, 404);
  await f.agent("default", { name: "Default" }, TALK);
  assert.equal((await choices("model")).status, 200);
  // A setting it doesn't fill in is not found, without running anything; a list that fails says so, and is logged.
  assert.equal((await choices("fixed", "talker")).status, 404);
  assert.equal((await choices("nothing", "talker")).status, 404);
  assert.equal((await choices("model", "no-such-agent")).status, 404);
  assert.equal((await choices("model", "Bad_Id")).status, 400);
  assert.equal((await choices("broken", "talker")).status, 502);
  // An extension that doesn't load says so too, rather than looking as if it fills in nothing.
  await f.agent(
    "breaker",
    { name: "Breaker" },
    {
      "extensions/boom/package.json": JSON.stringify({ type: "module", pispark: { settings: { model: { type: "choice" } } } }),
      "extensions/boom/index.mjs": `throw new Error("will not load");`,
    },
  );
  assert.equal((await fetch(`${f.base}/api/extensions/boom/choices/model?agent=breaker`)).status, 502);
  for (let i = 0; i < 50 && !f.logs.some((line) => line.includes('"code":"extension"')); i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok(f.logs.some((line) => line.includes('"code":"extension"')));
});
