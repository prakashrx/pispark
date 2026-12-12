import assert from "node:assert/strict";
import test from "node:test";
import { homedir } from "node:os";
import { join } from "node:path";
import { realpathSync } from "node:fs";
import { SessionRuntime } from "../src/core/runtime/session-runtime.js";
import { WOKEN_ENTRY } from "../src/contract/wake-protocol.js";
import { testHome, writeAgent } from "./fixtures/home.js";
import { eventually } from "./fixtures/local-provider.js";
import { say } from "./fixtures/verbs.js";

/** A folder as sessions record it: its long, canonical name (Windows temp folders have a short one too). */
const canonical = (folder: string) => realpathSync.native(folder);

async function fixture() {
  const h = await testHome("pispark-person-sessions-");
  h.provider.automatic = true;
  const runtime = new SessionRuntime({ ...h.configuration, wakeTickMs: 0 });
  const idle = (id: string) => eventually(() => runtime.list().find((s) => s.id === id)?.status === "idle");
  return {
    ...h,
    runtime,
    idle,
    /** What the last tool call answered, after the person answers each question as `answers` says; and the questions. */
    call: async (id: string, prompt: string, answers: boolean[] = []) => {
      await runtime.ensure(id);
      await idle(id);
      const run = runtime.start(id, prompt).completion;
      const asked: { title: string; message: string }[] = [];
      for (const answer of answers) {
        await eventually(() => runtime.session(id).extensions.dialogs.length === 1);
        const dialog = runtime.session(id).extensions.dialogs[0]!;
        assert.equal(dialog.kind, "confirm");
        if (dialog.kind === "confirm") asked.push({ title: dialog.title, message: dialog.message });
        runtime.answer(id, dialog.id, answer);
        await eventually(() => runtime.session(id).extensions.dialogs.length === 0);
      }
      await run;
      assert.equal(runtime.session(id).extensions.dialogs.length, 0, "nobody is asked more than expected");
      const result = runtime
        .items(id, {})
        .items.filter((item) => item.role === "toolResult")
        .at(-1)!;
      return { said: result.parts.map((part) => ("text" in part ? part.text : "")).join(""), asked };
    },
    cleanup: async () => {
      await runtime.shutdown();
      await h.remove();
    },
  };
}

test("a new session nobody places starts where New session would: the newest folder the person chose, else their home folder", async () => {
  const f = await fixture();
  try {
    assert.equal(f.runtime.defaultFolder(), homedir());
    const work = canonical(await f.folder("work"));
    const other = canonical(await f.folder("other"));
    await f.runtime.create({ folder: work });
    await f.runtime.create({ folder: other });
    assert.equal(f.runtime.defaultFolder(), other);
    const unplaced = await f.runtime.create({});
    assert.equal(unplaced.folder, other);
    assert.deepEqual(f.runtime.recentFolders(), [other, work]);
  } finally {
    await f.cleanup();
  }
});

test("an agent starts a conversation for the person only with their yes; it starts where New session would, and isn't taken for their choice", async () => {
  const f = await fixture();
  try {
    const work = canonical(await f.folder("work"));
    const other = canonical(await f.folder("other"));
    const starter = await f.runtime.create({ folder: work });
    await f.runtime.create({ folder: other });
    const sessions = () => f.runtime.list().length;
    const before = sessions();

    // No: nothing is started, and the agent is told.
    const no = await f.call(starter.id, say("new_session", { brief: "Let's talk the fix through", title: "The fix" }), [false]);
    assert.equal(no.said, "The person declined; no conversation was started.");
    assert.equal(no.asked[0]!.title, 'Start a conversation for you: "The fix"?');
    assert.equal(no.asked[0]!.message, `Default, in ${other}. It starts at once with:\n\nLet's talk the fix through`);
    assert.equal(sessions(), before);

    // Yes: the person's own, in their newest folder, with no parent; it ran its first message and says nothing back.
    const yes = await f.call(starter.id, say("new_session", { brief: "Let's talk the fix through", title: "The fix" }), [true]);
    assert.match(yes.said, /^Started "The fix", a conversation of the person's own/);
    const own = f.runtime.list().find((each) => each.title === "The fix")!;
    assert.equal(own.parent, undefined);
    assert.equal(own.folder, other);
    assert.deepEqual([own.from?.id, own.from?.name], ["default", "Default"]);
    await f.idle(own.id);
    assert.ok(f.runtime.items(own.id, {}).items.some((item) => item.role === "assistant"));
    assert.equal(f.runtime.items(starter.id, {}).items.filter((item) => item.customType === WOKEN_ENTRY).length, 0);
    // Not something the starter started: it doesn't list it.
    assert.match((await f.call(starter.id, say("look"))).said, /has not started anything/);

    // A folder the agent names is relative to where it works, and is not remembered as the person's choice.
    const sub = canonical(await f.folder("work/sub"));
    await f.call(starter.id, say("new_session", { brief: "Over here", title: "Here", folder: "sub" }), [true]);
    assert.equal(f.runtime.list().find((each) => each.title === "Here")!.folder, sub);
    assert.deepEqual(f.runtime.recentFolders(), [other, work]);
  } finally {
    await f.cleanup();
  }
});

test("a conversation for the person with a project agent works in the agent's own folder", async () => {
  const f = await fixture();
  try {
    const project = canonical(await f.folder("project"));
    await writeAgent(f.home, "builder", { name: "Builder", folder: project });
    const starter = await f.runtime.create({ folder: canonical(await f.folder("work")) });
    const { asked } = await f.call(starter.id, say("new_session", { brief: "Build it", title: "Build", agent: "builder" }), [true]);
    assert.ok(asked[0]!.message.startsWith(`Builder, in ${project}.`), asked[0]!.message);
    assert.equal(f.runtime.list().find((each) => each.title === "Build")!.folder, project);
    // Given another folder, it is refused before the person is asked.
    const refused = await f.call(starter.id, say("new_session", { brief: "Elsewhere", agent: "builder", folder: join(project, "..") }));
    assert.match(refused.said, /That folder cannot be used/);
  } finally {
    await f.cleanup();
  }
});
