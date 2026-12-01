import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { realpathSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SessionRuntime } from "../src/core/runtime/session-runtime.js";
import { RuntimeError } from "../src/core/runtime/errors.js";
import { Commands, validCommand } from "../src/http/commands.js";
import { eventually } from "./fixtures/local-provider.js";
import { addAppExtension, testHome } from "./fixtures/home.js";

async function fixture() {
  const h = await testHome("pispark-app-session-");
  h.provider.automatic = true;
  const runtime = new SessionRuntime(h.configuration);
  const folder = await h.folder("work");
  return {
    ...h,
    runtime,
    folder,
    row: (id: string) => runtime.list().find((session) => session.id === id)!,
    cleanup: async () => {
      await runtime.shutdown();
      await h.remove();
    },
  };
}

test("an app has one session, made in its own place the first time and answered every time after", async () => {
  const f = await fixture();
  try {
    await f.agent("feed", { name: "Feed", home: "today" });
    // Two devices open the app at once: one session is made, and both get it.
    const [first, second] = await Promise.all([f.runtime.appSession("feed"), f.runtime.appSession("feed")]);
    assert.equal(first, second);
    assert.equal(f.runtime.list().filter((session) => session.agent.id === "feed").length, 1);
    assert.equal(f.row(first).app, true);
    assert.equal(f.runtime.session(first).app, true);
    // What the app starts and what a person starts with its agent are not the app.
    const other = await f.runtime.create({ agent: "feed", folder: f.folder });
    assert.equal(f.row(other.id).app, undefined);
    assert.equal(await f.runtime.appSession("feed"), first);
    // It is still the app when it is not loaded, and after it opens again.
    await f.runtime.stop(first);
    assert.equal(f.row(first).app, true);
    assert.equal(await f.runtime.appSession("feed"), first);
    assert.equal((await f.runtime.open(first)).app, true);
  } finally {
    await f.cleanup();
  }
});

test("an app's own session put away or deleted is replaced the next time the app is opened", async () => {
  const f = await fixture();
  try {
    await f.agent("feed", { name: "Feed", home: "today" });
    const first = await f.runtime.appSession("feed");
    await f.runtime.archive(first);
    const second = await f.runtime.appSession("feed");
    assert.notEqual(second, first);
    // Brought back, the one that was put away is an ordinary session of the app's agent.
    f.runtime.restore(first);
    assert.equal(f.row(first).app, undefined);
    assert.equal(f.row(second).app, true);
    assert.equal(await f.runtime.appSession("feed"), second);
    await f.runtime.archive(second);
    f.runtime.delete(second);
    // With its own session gone for good, the one the person still has with the app is the app again.
    assert.equal(await f.runtime.appSession("feed"), first);
    assert.equal(f.row(first).app, true);
  } finally {
    await f.cleanup();
  }
});

test("a session a person started with the app before it had one becomes the app; what the app started does not", async () => {
  const f = await fixture();
  try {
    await f.agent("feed", { name: "Feed", home: "today" });
    const older = await f.runtime.create({ agent: "feed" });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const newer = await f.runtime.create({ agent: "feed" });
    await f.runtime.stop(newer.id);
    // Not loaded, it is marked in its record; the list says so at once.
    assert.equal(await f.runtime.appSession("feed"), newer.id);
    assert.equal(f.row(newer.id).app, true);
    assert.equal(f.row(older.id).app, undefined);
    assert.equal(f.runtime.list().filter((session) => session.agent.id === "feed").length, 2);
  } finally {
    await f.cleanup();
  }
});

test("a loaded session that becomes the app says so to whoever follows it", async () => {
  const f = await fixture();
  try {
    await f.agent("feed", { name: "Feed", home: "today" });
    const session = await f.runtime.create({ agent: "feed" });
    assert.equal(await f.runtime.appSession("feed"), session.id);
    assert.equal(f.runtime.session(session.id).app, true);
    // An agent that is no longer an app has ordinary sessions, and no app session to ask for.
    await f.agent("feed", { name: "Feed" });
    await eventually(() => f.row(session.id).app === undefined);
    await assert.rejects(f.runtime.appSession("feed"), (error) => error instanceof RuntimeError && error.code === "invalid-input");
  } finally {
    await f.cleanup();
  }
});

test("only an app has an app session, and the app command names it in its receipt", async () => {
  const f = await fixture();
  try {
    await f.agent("feed", { name: "Feed", home: "today" });
    await f.agent("plain", { name: "Plain" });
    await assert.rejects(f.runtime.appSession("plain"), (error) => error instanceof RuntimeError && error.code === "invalid-input");
    await assert.rejects(f.runtime.appSession("missing"), (error) => error instanceof RuntimeError && error.code === "agent");
    assert.throws(
      () => f.runtime.appSession("../x"),
      (error) => error instanceof RuntimeError && error.code === "invalid-input",
    );
    assert.throws(() => validCommand({ commandId: randomUUID(), type: "app", agent: "../x" }));
    assert.throws(() => validCommand({ commandId: randomUUID(), type: "app", agent: "feed", folder: f.folder }));
    const commands = new Commands(f.runtime);
    const commandId = randomUUID();
    commands.submit(validCommand({ commandId, type: "app", agent: "feed" }));
    await eventually(() => commands.receipt(commandId)?.state === "settled");
    const receipt = commands.receipt(commandId)!;
    assert.equal(receipt.error, undefined);
    assert.equal(receipt.sessionId, await f.runtime.appSession("feed"));
    assert.equal(f.row(receipt.sessionId!).folder, f.runtime.session(receipt.sessionId!).folder);
  } finally {
    await f.cleanup();
  }
});

test("an app's badge is its home view's, and it is remembered while the app is not loaded", async () => {
  const f = await fixture();
  try {
    await f.agent("feed", { name: "Feed", home: "today" });
    await addAppExtension(f.home, "feed");
    const id = await f.runtime.appSession("feed");
    await eventually(() => f.row(id).badge === "3");
    assert.equal(await f.runtime.call(id, "session.view", "today", "read"), 2);
    await eventually(() => f.row(id).badge === "2");
    // Not loaded, the list still says it. Loaded again, the app says its badge anew (this one counts from three).
    await f.runtime.stop(id);
    assert.equal(f.row(id).status, "unloaded");
    assert.equal(f.row(id).badge, "2");
    await f.runtime.open(id);
    await eventually(() => f.row(id).badge === "3");
    // Nothing new: no badge.
    for (let read = 0; read < 3; read++) await f.runtime.call(id, "session.view", "today", "read");
    await eventually(() => f.row(id).badge === undefined);
    // Another session of the app's agent offers the same view, and has no badge: it is not the app.
    const other = await f.runtime.create({ agent: "feed", folder: f.folder });
    await eventually(() => f.runtime.session(other.id).extensions.views.some((view) => view.key === "today"));
    assert.equal(f.row(other.id).badge, undefined);
  } finally {
    await f.cleanup();
  }
});

test("an app's data is where its own folder is and how much is in it; a project app's folder is not measured", async () => {
  const f = await fixture();
  try {
    await f.agent("feed", { name: "Feed", home: "today" });
    await f.agent("desk", { name: "Desk", home: "desk", folder: f.folder });
    await f.agent("plain", { name: "Plain" });
    const own = join(f.home, "apps", "feed");
    // Before it is opened it has no folder yet: nothing in it.
    assert.deepEqual(await f.runtime.appData("feed"), { folder: own, own: true, bytes: 0, files: 0 });
    await f.runtime.appSession("feed");
    await mkdir(join(own, "stories"), { recursive: true });
    await writeFile(join(own, "state.json"), "12345");
    await writeFile(join(own, "stories", "one.md"), "1234567");
    assert.deepEqual(await f.runtime.appData("feed"), { folder: own, own: true, bytes: 12, files: 2 });
    // A project app's data is its project folder, however that folder is written (on Windows a temporary folder may come in its short form).
    const desk = await f.runtime.appData("desk");
    assert.deepEqual({ ...desk, folder: realpathSync.native(desk.folder) }, { folder: realpathSync.native(f.folder), own: false });
    await assert.rejects(f.runtime.appData("plain"), (error) => error instanceof RuntimeError && error.code === "invalid-input");
    await assert.rejects(f.runtime.appData("missing"), (error) => error instanceof RuntimeError && error.code === "not-found");
  } finally {
    await f.cleanup();
  }
});
