import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import type { AgentDefinition } from "../src/contract/agent-protocol.js";
import { AgentError, validateDefinition } from "../src/core/agents/format.js";
import { listAgents } from "../src/core/agents/resolve.js";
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
  const h = await testHome("pispark-app-changes-");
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

test("agent.json has no draft mark any more: an app changes in place", () => {
  assert.throws(() => validateDefinition({ name: "X", draft: "feed" }), AgentError);
});

test("a draft from before is folded into its app at start: put away when the app is there, the app when it never came to be", async () => {
  const h = await testHome("pispark-fold-");
  try {
    // An app with a draft of it, and a draft of an app never published.
    await h.agent("feed", { ...APP, name: "Feed", routines: [MORNING] }, files(1));
    await h.agent("feed-draft", { ...APP, name: "Feed", draft: "feed" } as AgentDefinition, files(2));
    await h.agent("fresh-draft", { ...APP, name: "Fresh", draft: "fresh" } as AgentDefinition, files(3));
    await mkdir(join(h.home, "apps", "feed-draft"), { recursive: true });
    await writeFile(join(h.home, "apps", "feed-draft", "data.json"), "draft data");
    await mkdir(join(h.home, "apps", "fresh-draft"), { recursive: true });
    await writeFile(join(h.home, "apps", "fresh-draft", "data.json"), "fresh data");
    // Their sessions: the conversations they were built in, and each draft's own app session.
    const session = async (id: string, metadata: object) => {
      await mkdir(join(h.home, "sessions", id), { recursive: true });
      await writeFile(
        join(h.home, "sessions", id, "session.json"),
        JSON.stringify({ version: 2, createdAt: new Date().toISOString(), active: false, interrupted: false, ...metadata }),
      );
    };
    const ids = {
      builtFeed: "00000000-0000-4000-8000-000000000001",
      feedDraftApp: "00000000-0000-4000-8000-000000000002",
      builtFresh: "00000000-0000-4000-8000-000000000003",
      freshDraftApp: "00000000-0000-4000-8000-000000000004",
    };
    await session(ids.builtFeed, { cwd: join(h.home, "agents", "feed-draft"), agent: "app-builder" });
    await session(ids.feedDraftApp, { cwd: join(h.home, "apps", "feed-draft"), agent: "feed-draft", app: true });
    await session(ids.builtFresh, { cwd: join(h.home, "agents", "fresh-draft"), agent: "app-builder" });
    await session(ids.freshDraftApp, { cwd: join(h.home, "apps", "fresh-draft"), agent: "fresh-draft", app: true });

    const runtime = new SessionRuntime({ ...h.configuration, wakeTickMs: 0 });
    try {
      const agents = new Map(listAgents(runtime.agents).map((agent) => [agent.id, agent]));
      assert.deepEqual(
        [...agents.values()]
          .filter((agent) => !agent.builtIn && !agent.bundled)
          .map((agent) => agent.id)
          .sort(),
        ["feed", "fresh"],
      );
      // The app on Home stays as it was; the draft and its data are put away, not lost.
      assert.match(readFileSync(join(h.home, "agents", "feed", "extensions", "trial", "index.ts"), "utf8"), /version: 1/);
      const [kept] = await readdir(join(h.home, "backups", "drafts"));
      assert.match(kept!, /^feed-draft-/);
      assert.equal(readFileSync(join(h.home, "backups", "drafts", kept!, "data", "data.json"), "utf8"), "draft data");
      assert.equal(existsSync(join(h.home, "backups", "drafts", kept!, "agent", "agent.json")), true);
      // A draft of an app that never came to be is that app now, without the mark, with its data.
      assert.equal(JSON.parse(readFileSync(join(h.home, "agents", "fresh", "agent.json"), "utf8")).draft, undefined);
      assert.equal(readFileSync(join(h.home, "apps", "fresh", "data.json"), "utf8"), "fresh data");
      // The conversations go on in the apps' own folders; the put-away draft's own session is archived; the other is the app's.
      const read = (id: string) => JSON.parse(readFileSync(join(h.home, "sessions", id, "session.json"), "utf8"));
      assert.equal(read(ids.builtFeed).cwd, join(h.home, "agents", "feed"));
      assert.equal(read(ids.builtFresh).cwd, join(h.home, "agents", "fresh"));
      assert.equal(read(ids.feedDraftApp).archived, true);
      assert.equal(read(ids.freshDraftApp).agent, "fresh");
      assert.equal(read(ids.freshDraftApp).cwd, join(h.home, "apps", "fresh"));
      assert.equal(await runtime.appSession("fresh"), ids.freshDraftApp);
    } finally {
      await runtime.shutdown();
    }
    // Once folded, there is nothing to fold at the next start.
    const again = new SessionRuntime({ ...h.configuration, wakeTickMs: 0 });
    await again.shutdown();
    assert.equal((await readdir(join(h.home, "backups", "drafts"))).length, 1);
  } finally {
    await h.remove();
  }
});

test("an app keeps its sign-in in its keys, which nothing else holds", async () => {
  const f = await fixture();
  try {
    await f.agent("trial", APP, files(1));
    await f.agent("other", { ...APP, name: "Other" }, files(1));
    const app = await f.runtime.appSession("trial");
    const other = await f.runtime.appSession("other");
    assert.equal(await f.call(app, "token"), null);
    assert.equal(await f.call(app, "signIn", "first-token"), "signed in");
    assert.equal(await f.call(app, "signIn", "second-token"), "signed in");
    assert.equal(await f.call(app, "token"), "second-token");
    // Another agent has its own, and sees none of these.
    assert.equal(await f.call(other, "token"), null);
    assert.deepEqual(await f.call(other, "names"), []);

    // One private file for the app, outside its folder and its data.
    const file = join(f.home, "keys", "trial.json");
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { token: "second-token" });
    if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(await readdir(join(f.home, "keys")), ["trial.json"]);
    for (const dir of [join(f.home, "apps"), join(f.home, "agents"), join(f.home, "sessions")])
      for (const entry of await readdir(dir, { recursive: true, withFileTypes: true }))
        if (entry.isFile())
          assert.ok(!readFileSync(join(entry.parentPath, entry.name), "utf8").includes("second-token"), `${entry.name} holds the token`);
    // Nothing a client reads has it.
    assert.ok(!JSON.stringify([f.runtime.session(app), f.runtime.list()]).includes("second-token"));

    // A name or a value that is not one is refused in words.
    assert.match(String(await f.call(app, "set", { name: "../escape", value: "x" })), /^refused: A key's name/);
    assert.match(String(await f.call(app, "set", { name: "big", value: "x".repeat(64 * 1024 + 1) })), /^refused: A key's value/);
    assert.equal(await f.call(app, "set", { name: "constructor", value: "plain" }), "set");
    assert.deepEqual(await f.call(app, "names"), ["constructor", "token"]);

    // Removing the app takes its keys with it.
    await f.runtime.archive(app);
    f.runtime.agents.remove("trial");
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

test("while a session works in the app's folder, the app loads its change once: when that session is done, or when asked", async () => {
  const f = await fixture();
  try {
    const dir = await f.agent("trial", APP, files(1));
    const app = await f.runtime.appSession("trial");
    await eventually(() => f.version(app) === 1);
    // Its builder works in the app's own folder; its turn is under way until the provider answers.
    const builder = await f.runtime.create({ folder: dir });
    f.provider.automatic = false;
    const turn = f.runtime.start(builder.id, "change it");
    await eventually(() => f.provider.requests.length === 1);
    // Files written mid-turn do not reload the app, one by one.
    await writeFile(join(dir, "extensions", "trial", "index.ts"), trial(2));
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.equal(f.version(app), 1);
    // Asked how it stands, it loads what is there now.
    const stands = await f.runtime.appStanding("trial");
    assert.equal(stands.ok, true);
    assert.equal(f.version(app), 2);
    // More written, still mid-turn: it waits again, and loads once the turn is done.
    await writeFile(join(dir, "extensions", "trial", "index.ts"), trial(3));
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.equal(f.version(app), 2);
    f.provider.requests[0]!.release();
    await turn.completion;
    await eventually(() => f.version(app) === 3, 20_000);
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
