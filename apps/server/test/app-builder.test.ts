import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import type { AgentDefinition } from "../src/contract/agent-protocol.js";
import { listAgents, resolveSetup } from "../src/core/agents/resolve.js";
import { loadProblem, RuntimeError } from "../src/core/runtime/errors.js";
import { SessionRuntime } from "../src/core/runtime/session-runtime.js";
import { validCommand } from "../src/http/commands.js";
import {
  begin,
  describe,
  digestOf,
  keep,
  look,
  places,
  rollBack,
  unpublished,
  when,
} from "../../../plugins/agents/app-builder/extensions/app-builder/app.js";
import { eventually } from "./fixtures/local-provider.js";
import { testHome } from "./fixtures/home.js";

const MORNING = { id: "morning", name: "Morning fetch", cron: "0 7 * * *", prompt: "fetch" };

/** A trial app with one page; `version` is what its page shows, so a test can see which code runs. */
const page = (version: number, more = "") => `
${more}
export default function (pi) {
  let host;
  pi.events.emit("pispark:api", (api) => (host = api));
  pi.on("session_start", () =>
    pi.events.emit("pispark:view", {
      point: "session.view",
      key: "home",
      title: "Home",
      component: new URL("./Home.svelte", import.meta.url),
      props: { version: ${version} },
      calls: { stand: (agent) => host.app(agent) },
    }),
  );
}
`;
const files = (version: number, more?: string) => ({
  "extensions/trial/index.ts": page(version, more),
  "extensions/trial/Home.svelte": "<p>Trial</p>\n",
});
const APP: AgentDefinition = { name: "Trial", home: "home", resources: { extensions: ["local:trial"] } };

async function fixture() {
  const h = await testHome("pispark-app-builder-");
  h.provider.automatic = true;
  const runtime = new SessionRuntime({ ...h.configuration, wakeTickMs: 0 });
  const put = async (file: string, content: string) => {
    await mkdir(dirname(join(h.home, file)), { recursive: true });
    await writeFile(join(h.home, file), content);
  };
  return {
    ...h,
    runtime,
    put,
    json: (file: string) => JSON.parse(readFileSync(join(h.home, file), "utf8")) as Record<string, unknown>,
    row: (id: string) => runtime.list().find((session) => session.id === id),
    cleanup: async () => {
      await runtime.shutdown();
      await h.remove();
    },
  };
}

/** A data folder with the folders App Builder's work touches, without PiSpark around it. */
async function folders(t: TestContext) {
  const home = await mkdtemp(join(tmpdir(), "pispark-app-"));
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const put = async (file: string, content: string | object) => {
    await mkdir(dirname(join(home, file)), { recursive: true });
    await writeFile(join(home, file), typeof content === "string" ? content : JSON.stringify(content, null, 2));
  };
  const read = (file: string) => readFile(join(home, file), "utf8");
  const json = async (file: string) => JSON.parse(await read(file)) as Record<string, unknown>;
  return { home, put, read, json };
}

test("an app's places are read from its own folder", async (t) => {
  const { home, put } = await folders(t);
  await put("agents/feed/agent.json", { name: "Feed" });
  await mkdir(join(home, "agents", "empty"), { recursive: true });
  const at = places(join(home, "agents", "feed"))!;
  assert.deepEqual(
    { ...at },
    {
      home,
      app: "feed",
      folder: join(home, "agents", "feed"),
      data: join(home, "apps", "feed"),
      kept: join(home, "app-builder", "feed"),
    },
  );
  assert.equal(places(join(home, "agents", "empty")), undefined);
  assert.equal(places(home), undefined);
  assert.deepEqual(["0 7 * * *", "30 8 * * 1", "0 9 * * 1-5", "*/15 * * * *", "5 * * * *", "0 7 1 * *"].map(when), [
    "every day at 7:00",
    "Mondays at 8:30",
    "weekdays at 9:00",
    "every 15 minutes",
    "every hour at :05",
    "0 7 1 * *",
  ]);
});

test("every change is kept as a version; the person's switches are no part of one", async (t) => {
  const { home, put, json } = await folders(t);
  await put("agents/list/agent.json", { name: "Reading list", resources: {} });
  const at = places(join(home, "agents", "list"))!;
  begin(at);
  assert.deepEqual((({ home, changed, runs, versions }) => ({ home, changed, runs, versions }))(look(at)), {
    home: false,
    changed: true,
    runs: undefined,
    versions: [],
  });

  // App Builder builds: a home view, a routine, code, and its own history.
  await put("agents/list/agent.json", {
    name: "Reading list",
    home: "home",
    resources: { extensions: ["local:app"] },
    routines: [MORNING],
    on: ["tool:bash"],
  });
  await put("agents/list/extensions/app/index.ts", "export default () => {}; // 1\n");
  await put("agents/list/.git/HEAD", "ref");
  describe(at, ["Two pages", " "]);
  assert.equal(keep(at)!.n, 1);
  assert.equal(existsSync(join(home, "app-builder", "list", "versions", "1", ".git")), false, "the app's own history is not copied");
  let seen = look(at);
  assert.deepEqual(
    { changed: seen.changed, runs: seen.runs, what: seen.versions[0]?.what, routines: seen.routines },
    {
      changed: false,
      runs: 1,
      what: ["Two pages"],
      routines: [{ id: "morning", name: "Morning fetch", when: "every day at 7:00", on: false }],
    },
  );
  assert.equal(keep(at), undefined, "nothing changed: no new version");

  // The person switches the routine on: no change to keep.
  await put("agents/list/agent.json", { ...(await json("agents/list/agent.json")), on: ["tool:bash", "routine:morning"] });
  seen = look(at);
  assert.equal(seen.changed, false);
  assert.equal(seen.routines[0]!.on, true);

  // A change: kept as the next version, without the person's switches.
  await put("agents/list/extensions/app/index.ts", "export default () => {}; // 2\n");
  assert.equal(look(at).changed, true);
  const second = keep(at)!;
  assert.deepEqual({ n: second.n, what: second.what }, { n: 2, what: ["A change"] });
  assert.deepEqual((await json("app-builder/list/versions/2/agent.json")).on, ["tool:bash"]);
});

test("going back keeps what the app is now first, keeps the person's switches, and leaves the data alone", async (t) => {
  const { home, put, read, json } = await folders(t);
  await put("agents/list/agent.json", { name: "List", home: "home", resources: {} });
  await put("agents/list/code.ts", "1");
  const at = places(join(home, "agents", "list"))!;
  keep(at);
  await put("agents/list/code.ts", "2");
  await put("agents/list/new.ts", "2");
  keep(at);
  await put("apps/list/items.json", "new");
  await put("agents/list/agent.json", { ...(await json("agents/list/agent.json")), on: ["hold:app"] });
  await put("agents/list/code.ts", "3 (not kept yet)");

  assert.throws(() => rollBack(at, 7), /not kept/);
  rollBack(at, 1);
  assert.equal(await read("agents/list/code.ts"), "1");
  assert.equal(existsSync(join(home, "agents", "list", "new.ts")), false, "a file the later version added is gone");
  assert.deepEqual((await json("agents/list/agent.json")).on, ["hold:app"]);
  assert.equal(await read("apps/list/items.json"), "new");
  let seen = look(at);
  assert.deepEqual(
    { runs: seen.runs, changed: seen.changed, versions: seen.versions.map(({ n, what }) => [n, what[0]]) },
    {
      runs: 1,
      changed: false,
      versions: [
        [3, "Before going back to version 1"],
        [2, "A change"],
        [1, "First version"],
      ],
    },
  );
  // And forward again, to what was not kept before going back.
  rollBack(at, 3);
  assert.equal(await read("agents/list/code.ts"), "3 (not kept yet)");
  seen = look(at);
  assert.deepEqual({ runs: seen.runs, versions: seen.versions.length }, { runs: 3, versions: 3 });
});

test("an app from before App Builder gets a first version, once; a draft put away with changes is found", async (t) => {
  const { home, put } = await folders(t);
  await put("agents/feed/agent.json", { name: "Feed", home: "home", resources: {} });
  await put("agents/feed/code.ts", "on Home");
  const at = places(join(home, "agents", "feed"))!;
  begin(at);
  begin(at);
  assert.deepEqual(
    look(at).versions.map(({ n, what }) => [n, what]),
    [[1, ["As it was before App Builder"]]],
  );
  assert.deepEqual(digestOf(at.folder), look(at).versions[0]!.digest);

  // Drafts from before apps changed in place: one with changes, one the same as the app, one of another app.
  await put("backups/drafts/feed-draft-2026-01-02/agent/agent.json", { name: "Feed", home: "home", resources: {}, draft: "feed" });
  await put("backups/drafts/feed-draft-2026-01-02/agent/code.ts", "never published");
  await put("backups/drafts/feed-draft-2026-01-01/agent/agent.json", { name: "Feed", home: "home", resources: {}, draft: "feed" });
  await put("backups/drafts/feed-draft-2026-01-01/agent/code.ts", "on Home");
  await put("backups/drafts/other-draft-2026-01-03/agent/agent.json", { name: "Other", draft: "other" });
  assert.deepEqual(unpublished(at), [join(home, "backups", "drafts", "feed-draft-2026-01-02", "agent")]);
});

test("the build command takes an app to change or the name of a new one, never both", () => {
  const commandId = "11111111-1111-4111-8111-111111111111";
  assert.ok(validCommand({ commandId, type: "build", builder: "maker", name: "Reading list" }));
  assert.ok(validCommand({ commandId, type: "build", builder: "maker", app: "feed" }));
  for (const bad of [{}, { app: "feed", name: "Feed" }, { app: "Not An Id" }, { name: " " }, { name: "x".repeat(81) }])
    assert.throws(() => validCommand({ commandId, type: "build", builder: "maker", ...bad }), RuntimeError);
  assert.throws(() => validCommand({ commandId, type: "build", builder: "No", name: "X" }), RuntimeError);
});

test("building opens the conversation in the app's own folder: a new app is made once, empty", async () => {
  const f = await fixture();
  try {
    await f.agent("maker", { name: "Maker" });
    await f.agent("feed", { ...APP, name: "Feed" }, files(1));

    // A new app is an agent, named, with nothing else.
    const first = await f.runtime.buildSession({ builder: "maker", name: "Reading list" });
    assert.deepEqual(f.json("agents/reading-list/agent.json"), { name: "Reading list", resources: {} });
    const row = f.row(first)!;
    assert.equal(row.agent.id, "maker");
    assert.equal(row.title, "Reading list");
    // The same folder, however it is written (on Windows a temporary folder may come in its short form).
    assert.equal(realpathSync.native(row.folder), realpathSync.native(f.runtime.agents.dir({ agent: "reading-list" })));
    assert.equal(row.hasHistory, false, "no message was sent");
    // Where an app is built is not offered as a place to start other work.
    assert.deepEqual(f.runtime.recentFolders(), []);
    // A second new app of the same name is another app.
    const second = await f.runtime.buildSession({ builder: "maker", name: "Reading list" });
    assert.notEqual(second, first);
    assert.deepEqual(f.json("agents/reading-list-2/agent.json"), { name: "Reading list", resources: {} });

    // An app on Home is built in its own folder; however many ask at once, it is one conversation, and nothing is made.
    const [feed, same] = await Promise.all([
      f.runtime.buildSession({ builder: "maker", app: "feed" }),
      f.runtime.buildSession({ builder: "maker", app: "feed" }),
    ]);
    assert.equal(feed, same);
    assert.equal(realpathSync.native(f.row(feed)!.folder), realpathSync.native(f.runtime.agents.dir({ agent: "feed" })));
    assert.deepEqual(
      listAgents(f.runtime.agents)
        .filter((agent) => !agent.builtIn && !agent.bundled)
        .map((agent) => agent.id)
        .sort(),
      ["feed", "maker", "reading-list", "reading-list-2"],
    );
    // A conversation put away is not the one: the next opening is a new one, in the same folder.
    await f.runtime.archive(feed);
    const later = await f.runtime.buildSession({ builder: "maker", app: "feed" });
    assert.notEqual(later, feed);

    for (const [request, code] of [
      [{ builder: "maker", app: "nothing" }, "not-found"],
      // Not an app (yet), or one that ships with PiSpark: there is nothing to change.
      [{ builder: "maker", app: "maker" }, "not-found"],
      [{ builder: "maker", app: "agent-builder" }, "not-found"],
      [{ builder: "nobody", name: "X" }, "agent"],
      [{ builder: "maker" }, "invalid-input"],
      [{ builder: "maker", app: "feed", name: "Feed" }, "invalid-input"],
    ] as const)
      await assert.rejects(f.runtime.buildSession(request), (error) => error instanceof RuntimeError && error.code === code, code);
  } finally {
    await f.cleanup();
  }
});

test("an extension that does not load says which and why, where a path or a key cannot leak", () => {
  assert.equal(
    loadProblem(
      "C:\\Users\\me\\.pispark\\agents\\feed-draft\\extensions\\app\\index.ts",
      "Failed to load extension: ReferenceError: items is not defined",
    ),
    "extensions/app/index.ts: ReferenceError: items is not defined",
  );
  assert.equal(
    loadProblem(
      "/home/me/.pispark/agents/feed/extensions/app/index.ts",
      "Cannot find module '/home/me/.pispark/agents/feed/extensions/app/lib.ts' imported from /home/me/secret/x.ts",
    ),
    "extensions/app/index.ts: Cannot find module 'extensions/app/lib.ts' imported from [path]",
  );
  assert.equal(loadProblem("/somewhere/one.ts", ""), "one.ts did not load.");
});

test("an extension can ask how an app stands: loaded with its pages, or why it did not load", async () => {
  const f = await fixture();
  try {
    await f.agent("feed", { ...APP, name: "Feed" }, files(1));
    await f.agent("plain", { name: "Plain" });
    const stands = await f.runtime.appStanding("feed");
    assert.deepEqual(
      { ok: stands.ok, pages: stands.pages, errors: stands.errors },
      { ok: true, pages: [{ key: "home", title: "Home" }], errors: [] },
    );
    assert.match(stands.text, /^It loaded\. Pages: Home\./);
    const id = stands.session!;
    assert.equal(id, await f.runtime.appSession("feed"));

    // Its code changes: asking brings it up to date first.
    await f.put("agents/feed/extensions/trial/index.ts", page(2));
    assert.equal((await f.runtime.appStanding("feed")).ok, true);
    assert.equal((f.runtime.session(id).extensions.views[0]?.props as { version: number }).version, 2);

    // Code that does not load: said in words, and on the session's row.
    await f.put("agents/feed/extensions/trial/index.ts", page(3, "items.push(1);"));
    const broken = await f.runtime.appStanding("feed");
    assert.equal(broken.ok, false);
    assert.equal(broken.problem, "extensions/trial/index.ts: items is not defined");
    assert.match(broken.text, /^It did not load\. extensions\/trial\/index\.ts: /);
    assert.equal(f.row(id)!.status, "unloaded");
    assert.equal(f.row(id)!.problem, broken.problem);

    await f.put("agents/feed/extensions/trial/index.ts", page(4));
    assert.equal((await f.runtime.appStanding("feed")).ok, true);
    assert.equal(f.row(id)!.problem, undefined);

    // From the app's own code, on its bus.
    const asked = (await f.runtime.call(id, "session.view", "home", "stand", "plain" as never)) as { ok: boolean; text: string };
    assert.equal(asked.ok, false);
    assert.match(asked.text, /not an app yet/);
    assert.match((await f.runtime.appStanding("nobody")).text, /no such agent/);

    // A home view nothing offers is said too.
    await f.agent("empty", { name: "Empty", home: "home" });
    const none = await f.runtime.appStanding("empty");
    assert.equal(none.ok, false);
    assert.match(none.text, /nothing offers its home view "home"/);
  } finally {
    await f.cleanup();
  }
});

test("App Builder ships built on Agent Builder, with a shell, the browser and its own extension", async () => {
  const f = await fixture();
  try {
    assert.ok(listAgents(f.runtime.agents).some((agent) => agent.id === "app-builder" && agent.bundled && agent.valid));
    const setup = resolveSetup(f.runtime.agents, { agent: "app-builder" });
    assert.deepEqual(
      setup.instructions.map((each) => each.name),
      ["agent-builder", "app-builder"],
    );
    for (const tool of ["bash", "read", "edit", "write"]) assert.ok(setup.toolsOn.includes(tool), tool);
    assert.ok(setup.skillDirs.some((dir) => dir.split(/[\\/]/).at(-1) === "building-apps"));
    assert.ok(setup.toolsOff.includes("pispark_start_session"));
    assert.deepEqual(setup.extensionPaths.map((path) => path.split(/[\\/]/).at(-2)).sort(), ["agent-builder", "app-builder", "browser"]);
  } finally {
    await f.cleanup();
  }
});

test("App Builder shows the app beside the conversation; a turn that changed it is kept once it loads, and going back undoes it", async () => {
  const f = await fixture();
  try {
    const id = await f.runtime.buildSession({ builder: "app-builder", name: "Trial" });
    const view = () => f.runtime.session(id).extensions.views.find((each) => each.key === "preview");
    const props = () => view()?.props as { app: string; home: boolean; changed: boolean; runs?: number; versions: { n: number }[] };
    const call = (name: string, data?: unknown) => f.runtime.call(id, "session.view", "preview", name, data as never);
    await eventually(() => !!view());
    assert.deepEqual(
      { title: view()?.title, wide: view()?.wide, ...props() },
      { title: "Preview", wide: true, ...props(), app: "trial", home: false, changed: true },
    );
    assert.equal(props().runs, undefined);

    /** One turn of the builder, with `work` done while it is under way, as its tools would. */
    const turn = async (work: () => Promise<void>) => {
      f.provider.automatic = false;
      const asked = f.provider.requests.length;
      const run = f.runtime.start(id, "change it");
      await eventually(() => f.provider.requests.length > asked);
      await work();
      f.provider.automatic = true;
      f.provider.requests.at(-1)!.release();
      await run.completion;
    };
    /** The version the app's page shows; none while it loads again. */
    const running = () => {
      try {
        const own = f.runtime.list().find((session) => session.app && session.agent.id === "trial");
        return (f.runtime.session(own!.id).extensions.views[0]?.props as { version?: number } | undefined)?.version;
      } catch {
        return undefined;
      }
    };

    // The app is built in its own folder: the turn ends, it loads, and it is kept as version 1.
    await turn(async () => {
      for (const [file, content] of Object.entries(files(1))) await f.put(`agents/trial/${file}`, content);
      await f.put("agents/trial/agent.json", JSON.stringify(APP));
    });
    await eventually(() => props().home && props().runs === 1 && !props().changed, 20_000);
    assert.ok(listAgents(f.runtime.agents).some((agent) => agent.id === "trial" && agent.home === "home"));
    await eventually(() => running() === 1, 20_000);

    // A turn that leaves it not loading keeps nothing.
    await turn(() => f.put("agents/trial/extensions/trial/index.ts", page(2, "items.push(1);")));
    await eventually(() => props().changed);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal(props().runs, 1);
    assert.equal((await f.runtime.appStanding("trial")).ok, false);

    // Fixed: version 2.
    await turn(() => f.put("agents/trial/extensions/trial/index.ts", page(2)));
    await eventually(() => props().runs === 2 && !props().changed, 20_000);
    await eventually(() => running() === 2, 20_000);
    // Over the reply box: the version kept, and Undo to the one before.
    const kept = () => f.runtime.session(id).extensions.views.find((each) => each.key === "kept");
    await eventually(() => !!kept());
    assert.deepEqual(kept()!.props, { n: 2, before: 1 });

    // Going back: the app loads version 1 again by itself, and version 2 is still there to come back to.
    assert.deepEqual(await call("rollBack", { n: 1 }), { n: 1 });
    await eventually(() => !kept());
    await eventually(() => props().runs === 1 && !props().changed);
    await eventually(() => running() === 1, 20_000);
    assert.deepEqual(
      props().versions.map((version) => version.n),
      [2, 1],
    );
    /** A call the extension refuses rejects with its own words. */
    const refused = (pattern: RegExp) => (error: unknown) => pattern.test((error as { detail?: string }).detail ?? "");
    await assert.rejects(call("rollBack", { n: 9 }), refused(/not kept/));
  } finally {
    await f.cleanup();
  }
});
