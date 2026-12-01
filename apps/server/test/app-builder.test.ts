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
  copyData,
  describe,
  digestOf,
  discard,
  look,
  places,
  publish,
  rollBack,
  when,
} from "../../../plugins/agents/app-builder/extensions/app-builder/draft.js";
import { eventually } from "./fixtures/local-provider.js";
import { testHome } from "./fixtures/home.js";

const MORNING = { id: "morning", name: "Morning fetch", cron: "0 7 * * *", prompt: "fetch" };
const WEEKLY = { id: "weekly", name: "Weekly digest", cron: "0 8 * * 1", prompt: "digest" };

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

/** A data folder with the folders a draft's work touches, without PiSpark around it. */
async function folders(t: TestContext) {
  const home = await mkdtemp(join(tmpdir(), "pispark-draft-"));
  t.after(() => rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const put = async (file: string, content: string | object) => {
    await mkdir(dirname(join(home, file)), { recursive: true });
    await writeFile(join(home, file), typeof content === "string" ? content : JSON.stringify(content, null, 2));
  };
  const read = (file: string) => readFile(join(home, file), "utf8");
  const json = async (file: string) => JSON.parse(await read(file)) as Record<string, unknown>;
  return { home, put, read, json };
}

test("a draft's places are read from its folder, and only a draft's folder has them", async (t) => {
  const { home, put } = await folders(t);
  await put("agents/feed-draft/agent.json", { name: "Feed", draft: "feed" });
  await put("agents/plain/agent.json", { name: "Plain" });
  await put("agents/self/agent.json", { name: "Self", draft: "self" });
  const at = places(join(home, "agents", "feed-draft"))!;
  assert.deepEqual(
    { app: at.app, draftId: at.draftId, published: at.published, draftData: at.draftData, appData: at.appData, kept: at.kept },
    {
      app: "feed",
      draftId: "feed-draft",
      published: join(home, "agents", "feed"),
      draftData: join(home, "apps", "feed-draft"),
      appData: join(home, "apps", "feed"),
      kept: join(home, "app-builder", "feed"),
    },
  );
  assert.equal(places(join(home, "agents", "plain")), undefined);
  assert.equal(places(join(home, "agents", "self")), undefined);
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

test("a new app: built in its draft, published as version 1, then updated; a new routine arrives switched off", async (t) => {
  const { home, put, read, json } = await folders(t);
  await put("agents/list-draft/agent.json", { name: "Reading list", resources: {}, draft: "list" });
  const at = places(join(home, "agents", "list-draft"))!;
  assert.equal(begin(at), false, "there is no app to fill it from");
  assert.deepEqual((({ home, published, changed, versions }) => ({ home, published, changed, versions }))(look(at)), {
    home: false,
    published: false,
    changed: true,
    versions: [],
  });
  assert.throws(() => publish(at), /nothing to publish/);

  // App Builder builds: a home view, a routine it switched on to try, and data.
  await put("agents/list-draft/agent.json", {
    name: "Reading list",
    home: "home",
    resources: { extensions: ["local:app"] },
    routines: [MORNING],
    on: ["routine:morning", "tool:bash"],
    draft: "list",
  });
  await put("agents/list-draft/extensions/app/index.ts", "export default () => {}; // 1\n");
  await put("agents/list-draft/.git/HEAD", "ref");
  await put("apps/list-draft/items.json", "[1]");
  describe(at, ["Two pages", " "]);
  assert.deepEqual(look(at).routines, [{ id: "morning", name: "Morning fetch", when: "every day at 7:00", fresh: true }]);

  assert.equal(publish(at).n, 1);
  const app = await json("agents/list/agent.json");
  assert.equal(app.draft, undefined, "the app has no mark");
  assert.deepEqual(app.on, ["tool:bash"], "a routine arrives switched off, whatever the draft tried");
  assert.equal(existsSync(join(home, "agents", "list", ".git")), false, "the draft's own history stays with the draft");
  assert.equal(await read("apps/list/items.json"), "[1]", "a new app's data begins as the draft's");
  let seen = look(at);
  assert.deepEqual(
    { published: seen.published, changed: seen.changed, runs: seen.runs, changes: seen.changes, what: seen.versions[0]?.what },
    { published: true, changed: false, runs: 1, changes: [], what: ["Two pages"] },
  );
  assert.equal(seen.routines[0]!.fresh, false);

  // The person switches the routine on, on the app. The draft changes and adds another.
  await put("agents/list/agent.json", { ...app, on: ["tool:bash", "routine:morning"] });
  assert.equal(look(at).changed, false, "the person's switches are not a change to publish");
  await put("agents/list-draft/extensions/app/index.ts", "export default () => {}; // 2\n");
  await put("agents/list-draft/agent.json", { ...(await json("agents/list-draft/agent.json")), routines: [MORNING, WEEKLY] });
  await put("apps/list/items.json", "[1,2]");
  seen = look(at);
  assert.equal(seen.changed, true);
  assert.deepEqual(
    seen.routines.map(({ id, fresh }) => [id, fresh]),
    [
      ["morning", false],
      ["weekly", true],
    ],
  );
  assert.equal(publish(at).n, 2);
  const next = await json("agents/list/agent.json");
  assert.deepEqual(next.on, ["tool:bash", "routine:morning"], "what the person switched on stays on; the new routine has no switch");
  assert.match(await read("agents/list/extensions/app/index.ts"), /\/\/ 2/);
  assert.equal(await read("apps/list/items.json"), "[1,2]", "an update leaves the app's data alone");
  assert.equal(await read("app-builder/list/data/2/items.json"), "[1,2]", "and keeps it from just before");
  assert.deepEqual(
    look(at).versions.map(({ n, data }) => [n, data]),
    [
      [2, false],
      [1, true],
    ],
  );
});

test("going back a version leaves the draft alone, keeps the person's switches, and can put the data back", async (t) => {
  const { home, put, read, json } = await folders(t);
  await put("agents/list-draft/agent.json", { name: "List", home: "home", resources: {}, draft: "list" });
  await put("agents/list-draft/code.ts", "1");
  const at = places(join(home, "agents", "list-draft"))!;
  publish(at);
  await put("apps/list/items.json", "old");
  await put("agents/list-draft/code.ts", "2");
  await put("agents/list-draft/new.ts", "2");
  publish(at);
  await put("apps/list/items.json", "new");
  await put("agents/list/agent.json", { ...(await json("agents/list/agent.json")), on: ["hold:app"] });
  await put("agents/list-draft/code.ts", "3 (not published)");

  assert.throws(() => rollBack(at, 7, false), /not kept/);
  rollBack(at, 1, false);
  assert.equal(await read("agents/list/code.ts"), "1");
  assert.equal(existsSync(join(home, "agents", "list", "new.ts")), false, "a file the later version added is gone");
  assert.deepEqual((await json("agents/list/agent.json")).on, ["hold:app"]);
  assert.equal(await read("apps/list/items.json"), "new");
  assert.equal(await read("agents/list-draft/code.ts"), "3 (not published)");
  let seen = look(at);
  assert.deepEqual({ runs: seen.runs, changed: seen.changed }, { runs: 1, changed: true });
  assert.ok(
    seen.versions.every((version) => !version.data),
    "nothing older than what runs has data to go back to",
  );

  // Forward again, then back with the data from when version 1 was replaced.
  rollBack(at, 2, false);
  seen = look(at);
  assert.equal(seen.versions.find((version) => version.n === 1)!.data, true);
  assert.throws(() => rollBack(at, 2, true), /data from version 2 is not kept/);
  rollBack(at, 1, true);
  assert.equal(await read("apps/list/items.json"), "old");

  // The next publish is version 3, whatever runs.
  assert.equal(publish(at).n, 3);
  assert.equal(look(at).runs, 3);
});

test("a draft of an app on Home is filled from it once, on a copy of its data; discarding it starts over", async (t) => {
  const { home, put, read, json } = await folders(t);
  await put("agents/feed/agent.json", { name: "Feed", home: "home", resources: {}, on: ["routine:morning"], routines: [MORNING] });
  await put("agents/feed/extensions/app/index.ts", "published");
  await put("apps/feed/stories.json", "[1]");
  await put("agents/feed-draft/agent.json", { name: "Feed", resources: {}, draft: "feed" });
  const at = places(join(home, "agents", "feed-draft"))!;

  assert.equal(begin(at), true);
  assert.equal((await json("agents/feed-draft/agent.json")).draft, "feed");
  assert.equal(await read("agents/feed-draft/extensions/app/index.ts"), "published");
  assert.equal(await read("apps/feed-draft/stories.json"), "[1]");
  let seen = look(at);
  assert.deepEqual(
    { published: seen.published, changed: seen.changed, runs: seen.runs, what: seen.versions[0]?.what, copied: typeof seen.copied },
    { published: true, changed: false, runs: 1, what: ["As it was before App Builder"], copied: "string" },
  );
  assert.equal(digestOf(at.draft), digestOf(at.published));

  // Work in the draft is not lost to a second look, and what is tried there stays there.
  await put("agents/feed-draft/extensions/app/index.ts", "changed");
  await put("apps/feed-draft/stories.json", "[]");
  assert.equal(begin(at), false);
  assert.equal(await read("agents/feed-draft/extensions/app/index.ts"), "changed");
  assert.equal(await read("apps/feed/stories.json"), "[1]");
  await put("apps/feed/stories.json", "[1,2]");
  copyData(at);
  assert.equal(await read("apps/feed-draft/stories.json"), "[1,2]");

  describe(at, ["Something"]);
  discard(at);
  assert.equal(await read("agents/feed-draft/extensions/app/index.ts"), "published");
  seen = look(at);
  assert.deepEqual({ changed: seen.changed, changes: seen.changes }, { changed: false, changes: [] });

  // A draft of an app that never came to be goes back to empty.
  await put("agents/new-draft/agent.json", { name: "New", home: "home", resources: {}, draft: "new" });
  await put("agents/new-draft/code.ts", "x");
  await put("apps/new-draft/data.json", "x");
  const fresh = places(join(home, "agents", "new-draft"))!;
  discard(fresh);
  assert.deepEqual(await json("agents/new-draft/agent.json"), { name: "New", resources: {}, draft: "new" });
  assert.equal(existsSync(join(home, "agents", "new-draft", "code.ts")), false);
  assert.equal(existsSync(join(home, "apps", "new-draft")), false);
});

test("the build command takes an app to change or the name of a new one, never both", () => {
  const commandId = "11111111-1111-4111-8111-111111111111";
  assert.ok(validCommand({ commandId, type: "build", builder: "maker", name: "Reading list" }));
  assert.ok(validCommand({ commandId, type: "build", builder: "maker", app: "feed" }));
  for (const bad of [{}, { app: "feed", name: "Feed" }, { app: "Not An Id" }, { name: " " }, { name: "x".repeat(81) }])
    assert.throws(() => validCommand({ commandId, type: "build", builder: "maker", ...bad }), RuntimeError);
  assert.throws(() => validCommand({ commandId, type: "build", builder: "No", name: "X" }), RuntimeError);
});

test("building makes a draft once and opens the conversation it is built in", async () => {
  const f = await fixture();
  try {
    await f.agent("maker", { name: "Maker" });
    await f.agent("feed", { ...APP, name: "Feed" }, files(1));

    // A new app begins as a draft, named, with the mark and nothing else.
    const first = await f.runtime.buildSession({ builder: "maker", name: "Reading list" });
    assert.deepEqual(f.json("agents/reading-list-draft/agent.json"), { name: "Reading list", resources: {}, draft: "reading-list" });
    const row = f.row(first)!;
    assert.equal(row.agent.id, "maker");
    assert.equal(row.title, "Reading list");
    // The same folder, however it is written (on Windows a temporary folder may come in its short form).
    assert.equal(realpathSync.native(row.folder), realpathSync.native(f.runtime.agents.dir({ agent: "reading-list-draft" })));
    assert.equal(row.hasHistory, false, "no message was sent");
    // Where a draft is built is not offered as a place to start other work.
    assert.deepEqual(f.runtime.recentFolders(), []);

    // Changing it opens the same conversation, however many ask at once, and makes no second draft.
    const again = await Promise.all([1, 2, 3].map(() => f.runtime.buildSession({ builder: "maker", app: "reading-list" })));
    assert.deepEqual(again, [first, first, first]);
    // A second new app of the same name is another app.
    const second = await f.runtime.buildSession({ builder: "maker", name: "Reading list" });
    assert.notEqual(second, first);
    assert.equal(f.json("agents/reading-list-2-draft/agent.json").draft, "reading-list-2");

    // An app on Home gets its draft, empty: what goes in it is the builder's work.
    const [feed, same] = await Promise.all([
      f.runtime.buildSession({ builder: "maker", app: "feed" }),
      f.runtime.buildSession({ builder: "maker", app: "feed" }),
    ]);
    assert.equal(feed, same);
    assert.deepEqual(f.json("agents/feed-draft/agent.json"), { name: "Feed", resources: {}, draft: "feed" });
    assert.equal(listAgents(f.runtime.agents).filter((agent) => agent.draft === "feed").length, 1);
    // A conversation put away is not the one: the next opening is a new one, in the same draft.
    await f.runtime.archive(feed);
    const later = await f.runtime.buildSession({ builder: "maker", app: "feed" });
    assert.notEqual(later, feed);
    assert.equal(listAgents(f.runtime.agents).filter((agent) => agent.draft === "feed").length, 1);

    for (const [request, code] of [
      [{ builder: "maker", app: "nothing" }, "not-found"],
      // Not an app, or one that ships with PiSpark: there is nothing to change.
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

test("App Builder shows the draft beside the conversation, and publishing from there puts the app on Home", async () => {
  const f = await fixture();
  try {
    const id = await f.runtime.buildSession({ builder: "app-builder", name: "Trial" });
    const view = () => f.runtime.session(id).extensions.views.find((each) => each.key === "preview");
    const props = () => view()?.props as { draft: string; app: string; home: boolean; published: boolean; changed: boolean; runs?: number };
    const call = (name: string, data?: unknown) => f.runtime.call(id, "session.view", "preview", name, data as never);
    await eventually(() => !!view());
    assert.deepEqual(
      { title: view()?.title, wide: view()?.wide, ...props() },
      { title: "Preview", wide: true, ...props(), draft: "trial-draft", app: "trial", home: false, published: false, changed: true },
    );
    /** A call the extension refuses rejects with its own words. */
    const refused = (pattern: RegExp) => (error: unknown) => pattern.test((error as { detail?: string }).detail ?? "");
    await assert.rejects(call("publish"), refused(/not an app yet/));

    // The draft is built: the view follows its files.
    for (const [file, content] of Object.entries(files(1))) await f.put(`agents/trial-draft/${file}`, content);
    await f.put("agents/trial-draft/agent.json", JSON.stringify({ ...APP, draft: "trial" }));
    await eventually(() => props().home);

    // A draft that does not load is not published.
    await f.put("agents/trial-draft/extensions/trial/index.ts", page(1, "items.push(1);"));
    await assert.rejects(call("publish"), refused(/It did not load\. extensions\/trial\/index\.ts/));
    assert.equal(existsSync(join(f.home, "agents", "trial")), false);

    await f.put("agents/trial-draft/extensions/trial/index.ts", page(1));
    assert.deepEqual(await call("publish"), { n: 1 });
    assert.deepEqual(f.json("agents/trial/agent.json"), APP);
    assert.ok(listAgents(f.runtime.agents).some((agent) => agent.id === "trial" && agent.home === "home" && !agent.draft));
    await eventually(() => props().published && !props().changed && props().runs === 1);

    // The published app runs what was published, and a change to the draft does not reach it.
    const app = await f.runtime.appStanding("trial");
    assert.equal(app.ok, true);
    await f.put("agents/trial-draft/extensions/trial/index.ts", page(2));
    await eventually(() => props().changed);
    /** The version the app on Home shows; none while it loads again. */
    const running = () => {
      try {
        return (f.runtime.session(app.session!).extensions.views[0]?.props as { version?: number } | undefined)?.version;
      } catch {
        return undefined;
      }
    };
    assert.deepEqual(await call("publish"), { n: 2 });
    assert.equal((await f.runtime.appStanding("trial")).ok, true);
    await eventually(() => running() === 2);
    assert.deepEqual(await call("rollBack", { n: 1, data: false }), { n: 1 });
    await eventually(() => props().runs === 1 && props().changed);
    await eventually(() => running() === 1);
  } finally {
    await f.cleanup();
  }
});
