import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import type { AgentDefinition } from "../src/contract/agent-protocol.js";
import { AgentError, validateDefinition } from "../src/core/agents/format.js";
import { listAgents } from "../src/core/agents/resolve.js";
import { RuntimeError } from "../src/core/runtime/errors.js";
import { SessionRuntime } from "../src/core/runtime/session-runtime.js";
import { eventually } from "./fixtures/local-provider.js";
import { testHome } from "./fixtures/home.js";

const MORNING = { id: "morning", name: "Morning check", cron: "0 7 * * *", prompt: "check" };

/**
 * A trial app: one page, and a sign-in whose token it keeps in its keys. `version` is what its page
 * shows, so a test can see which code runs.
 */
const trial = (version: number, more = "") => `
${more}
export default function (pi) {
  let host;
  pi.events.emit("pispark:api", (api) => (host = api));
  const said = async (work) => {
    try {
      return await work();
    } catch (error) {
      return "refused: " + error.message;
    }
  };
  pi.on("session_start", () =>
    pi.events.emit("pispark:view", {
      point: "session.view",
      key: "home",
      title: "Home",
      component: new URL("./Home.svelte", import.meta.url),
      props: { version: ${version}${more ? ", greeting: greeting()" : ""} },
      calls: {
        signIn: (token) => said(async () => (await host.keys.set("token", token), "signed in")),
        signOut: () => said(async () => (await host.keys.delete("token"), "signed out")),
        token: async () => (await host.keys.get("token")) ?? null,
        names: () => host.keys.names(),
        set: ({ name, value }) => said(async () => (await host.keys.set(name, value), "set")),
      },
    }),
  );
}
`;
const files = (version: number, more?: string) => ({
  "extensions/trial/index.ts": trial(version, more),
  "extensions/trial/Home.svelte": "<p>Trial</p>\n",
});
const APP: AgentDefinition = { name: "Trial", home: "home" };

async function fixture() {
  const h = await testHome("pispark-drafts-");
  h.provider.automatic = true;
  const runtime = new SessionRuntime({ ...h.configuration, wakeTickMs: 0 });
  return {
    ...h,
    runtime,
    call: (id: string, name: string, data?: unknown) => runtime.call(id, "session.view", "home", name, data as never),
    /** What the app's page shows as its version; undefined while its session is not loaded, or is loading. */
    version: (id: string) => {
      try {
        return (runtime.session(id).extensions.views.find((view) => view.key === "home")?.props as { version?: number } | undefined)
          ?.version;
      } catch {
        return undefined;
      }
    },
    loaded: (id: string) => runtime.list().find((session) => session.id === id)?.status !== "unloaded",
    cleanup: async () => {
      await runtime.shutdown();
      await h.remove();
    },
  };
}

test("the draft mark names the app an agent is a draft of, and is the agent's own", () => {
  assert.equal(validateDefinition({ name: "X", draft: "feed" }).draft, "feed");
  for (const draft of ["", "Feed", "default", 1, true, "a/b"]) assert.throws(() => validateDefinition({ name: "X", draft }), AgentError);
  // Not for Default, nor for a session's own layer.
  assert.throws(() => validateDefinition({ name: "X", draft: "feed" }, { binds: false }), AgentError);
  assert.throws(() => validateDefinition({ draft: "feed" }, { sessionLayer: true }), AgentError);
});

test("a draft is listed as one, runs nothing on its own, and an agent built on it is no draft", async () => {
  const f = await fixture();
  try {
    await f.agent("feed", { ...APP, name: "Feed", routines: [MORNING], on: ["routine:morning"] }, files(1));
    await f.agent("feed-next", { ...APP, name: "Feed", draft: "feed", routines: [MORNING], on: ["routine:morning"] }, files(2));
    await f.agent("on-draft", { name: "On a draft", base: ["feed-next"] });
    const agents = new Map(listAgents(f.runtime.agents).map((agent) => [agent.id, agent]));
    assert.equal(agents.get("feed")!.draft, undefined);
    assert.equal(agents.get("feed-next")!.draft, "feed");
    assert.equal(agents.get("feed-next")!.home, "home");
    assert.equal(agents.get("on-draft")!.draft, undefined);
    // Switched on in its file or not, a draft's routine is no routine: not listed, never due, not run by hand.
    assert.deepEqual(
      f.runtime.listRoutines().routines.map((routine) => routine.agent.id),
      // An agent built on a draft is an agent like any other, with the routines it inherits.
      ["feed", "on-draft"],
    );
    await assert.rejects(
      f.runtime.runRoutine("feed-next", "morning"),
      (error) => error instanceof RuntimeError && error.code === "not-found",
    );
    // A draft of itself is refused when it is saved.
    const { revision, definition } = f.runtime.agents.read({ agent: "feed" });
    assert.throws(() => f.runtime.agents.save({ agent: "feed" }, revision, { ...definition, draft: "feed" }), AgentError);
    // Its sessions say so, so a client keeps them out of its lists and tells nobody about them.
    const own = await f.runtime.appSession("feed-next");
    const row = f.runtime.list().find((session) => session.id === own)!;
    assert.equal(row.agent.draft, true);
    assert.equal(row.app, true);
    assert.equal(f.runtime.list().find((session) => session.id === own)!.agent.home, "home");
    const published = await f.runtime.appSession("feed");
    assert.equal(f.runtime.list().find((session) => session.id === published)!.agent.draft, undefined);
  } finally {
    await f.cleanup();
  }
});

test("an app keeps its sign-in in its keys, which its draft shares and nothing else holds", async () => {
  const f = await fixture();
  try {
    await f.agent("trial", APP, files(1));
    await f.agent("trial-next", { ...APP, draft: "trial" }, files(2));
    await f.agent("other", { ...APP, name: "Other" }, files(1));
    const app = await f.runtime.appSession("trial");
    const draft = await f.runtime.appSession("trial-next");
    const other = await f.runtime.appSession("other");
    assert.equal(await f.call(app, "token"), null);
    assert.equal(await f.call(app, "signIn", "first-token"), "signed in");
    // The draft is signed in too: it reads the app's keys, not a copy.
    assert.equal(await f.call(draft, "token"), "first-token");
    assert.deepEqual(await f.call(draft, "names"), ["token"]);
    // The service replaces the token while the draft is used: the app has the new one, so neither is signed out.
    assert.equal(await f.call(draft, "signIn", "second-token"), "signed in");
    assert.equal(await f.call(app, "token"), "second-token");
    // Another agent has its own, and sees none of these.
    assert.equal(await f.call(other, "token"), null);
    assert.deepEqual(await f.call(other, "names"), []);

    // One private file for the app, outside its folder and its data; the draft has none.
    const file = join(f.home, "keys", "trial.json");
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { token: "second-token" });
    if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(await readdir(join(f.home, "keys")), ["trial.json"]);
    for (const dir of [join(f.home, "apps"), join(f.home, "agents"), join(f.home, "sessions")])
      for (const entry of await readdir(dir, { recursive: true, withFileTypes: true }))
        if (entry.isFile())
          assert.ok(!readFileSync(join(entry.parentPath, entry.name), "utf8").includes("second-token"), `${entry.name} holds the token`);
    // Nothing a client reads has it.
    assert.ok(!JSON.stringify([f.runtime.session(app), f.runtime.session(draft), f.runtime.list()]).includes("second-token"));

    // A name or a value that is not one is refused in words.
    assert.match(String(await f.call(app, "set", { name: "../escape", value: "x" })), /^refused: A key's name/);
    assert.match(String(await f.call(app, "set", { name: "big", value: "x".repeat(64 * 1024 + 1) })), /^refused: A key's value/);
    assert.equal(await f.call(app, "set", { name: "constructor", value: "plain" }), "set");
    assert.deepEqual(await f.call(app, "names"), ["constructor", "token"]);

    // Removing the draft leaves the app signed in; removing the app takes its keys with it.
    await f.runtime.archive(draft);
    f.runtime.agents.remove("trial-next");
    assert.equal(await f.call(app, "token"), "second-token");
    await f.runtime.archive(app);
    f.runtime.agents.remove("trial");
    assert.equal(existsSync(file), false);
  } finally {
    await f.cleanup();
  }
});

test("a new app's keys begin with its draft, and go with the draft when the app never came to be", async () => {
  const f = await fixture();
  try {
    // No "fresh" yet: the draft is of an app that will be made when it is first published.
    await f.agent("fresh-next", { ...APP, draft: "fresh" }, files(1));
    const draft = await f.runtime.appSession("fresh-next");
    assert.equal(await f.call(draft, "signIn", "early-token"), "signed in");
    const file = join(f.home, "keys", "fresh.json");
    assert.equal(existsSync(file), true);
    // Published: the app is there and is signed in already.
    await f.agent("fresh", APP, files(1));
    await eventually(() => listAgents(f.runtime.agents).some((agent) => agent.id === "fresh"));
    assert.equal(await f.call(await f.runtime.appSession("fresh"), "token"), "early-token");
    f.runtime.agents.remove("fresh");
    assert.equal(existsSync(file), false);
    // Signed in again as a draft only, then thrown away: nothing is left behind.
    assert.equal(await f.call(draft, "signIn", "again"), "signed in");
    await f.runtime.archive(draft);
    f.runtime.agents.remove("fresh-next");
    assert.equal(existsSync(file), false);
  } finally {
    await f.cleanup();
  }
});

test("an app's own session reloads itself when its files change; any other session is only told", async () => {
  const f = await fixture();
  try {
    const dir = await f.agent("trial", APP, files(1));
    const app = await f.runtime.appSession("trial");
    const talk = await f.runtime.create({ agent: "trial", folder: await f.folder("work") });
    await eventually(() => f.version(app) === 1 && f.version(talk.id) === 1);
    // Changed on disk, as App Builder or an editor would: nobody opens the app's session or asks it to reload.
    // (TypeScript, which Pi reads again at each load. Node keeps a `.mjs` file as it first read it, until PiSpark restarts.)
    await writeFile(join(dir, "extensions", "trial", "index.ts"), trial(2));
    await eventually(() => f.version(app) === 2, 20_000);
    assert.equal(f.runtime.session(app).agentChanged, undefined);
    // A session a person has with the same agent is theirs to reload.
    assert.equal(f.version(talk.id), 1);
    assert.equal(f.runtime.session(talk.id).agentChanged, true);

    // Code that does not load leaves the app unloaded; the next change that loads brings it back, unasked.
    await writeFile(join(dir, "extensions", "trial", "index.ts"), "export default function (pi) { this is not code }\n");
    await eventually(() => !f.loaded(app), 20_000);
    await writeFile(join(dir, "extensions", "trial", "index.ts"), trial(3));
    await eventually(() => f.version(app) === 3, 20_000);
    assert.equal(f.runtime.session(app).status, "idle");
  } finally {
    await f.cleanup();
  }
});

test("an app's extension uses the packages in its own folder", async () => {
  const f = await fixture();
  try {
    // What `npm install` leaves in the extension's folder: a package.json and node_modules.
    const dir = await f.agent("trial", APP, files(1, 'import { greeting } from "greeter";'));
    const extension = join(dir, "extensions", "trial");
    await writeFile(join(extension, "package.json"), JSON.stringify({ name: "trial", private: true, dependencies: { greeter: "1.0.0" } }));
    await mkdir(join(extension, "node_modules", "greeter"), { recursive: true });
    await writeFile(
      join(extension, "node_modules", "greeter", "package.json"),
      JSON.stringify({ name: "greeter", version: "1.0.0", type: "module", exports: "./index.js" }),
    );
    await writeFile(join(extension, "node_modules", "greeter", "index.js"), 'export const greeting = () => "hello from a package";\n');
    const app = await f.runtime.appSession("trial");
    await eventually(() => f.version(app) === 1);
    const props = f.runtime.session(app).extensions.views.find((view) => view.key === "home")!.props as { greeting: string };
    assert.equal(props.greeting, "hello from a package");
  } finally {
    await f.cleanup();
  }
});
