import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { placeOf, sessionRef } from "../src/core/runtime/reach.js";
import { SessionRuntime } from "../src/core/runtime/session-runtime.js";
import { WOKEN_ENTRY } from "../src/contract/wake-protocol.js";
import { testHome } from "./fixtures/home.js";
import { eventually } from "./fixtures/local-provider.js";
import { say } from "./fixtures/verbs.js";

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

test("a session is named by its link or its id; a handle is not a link", () => {
  assert.equal(sessionRef(ID), ID);
  assert.equal(sessionRef(`/#/s/${ID}`), ID);
  assert.equal(sessionRef(`https://desk.tail0.ts.net/#/s/${ID.toUpperCase()}`), ID);
  assert.equal(sessionRef("session-1"), undefined);
  assert.equal(sessionRef(`/#/s/${ID}x`), undefined);
});

test("a repository and its worktrees are one place; a folder outside a repository is its own", async () => {
  const h = await testHome("pispark-reach-place-");
  try {
    const repo = await h.folder("repo");
    mkdirSync(join(repo, ".git", "worktrees", "feature"), { recursive: true });
    writeFileSync(join(repo, ".git", "worktrees", "feature", "commondir"), "../..\n");
    const worktree = await h.folder("repo/.worktrees/feature");
    writeFileSync(join(worktree, ".git"), `gitdir: ${join(repo, ".git", "worktrees", "feature")}\n`);
    const inside = await h.folder("repo/apps/server");
    const plain = await h.folder("plain");
    assert.equal(placeOf(worktree), placeOf(repo));
    assert.equal(placeOf(inside), placeOf(repo));
    assert.notEqual(placeOf(plain), placeOf(repo));
  } finally {
    await h.remove();
  }
});

test("sessions find and read sessions in their own place freely; another place, and sending, ask the person once", async () => {
  const h = await testHome("pispark-reach-");
  h.provider.automatic = true;
  const runtime = new SessionRuntime({ ...h.configuration, wakeTickMs: 0 });
  try {
    const work = await h.folder("work");
    const other = await h.folder("other");
    const idle = (id: string) => eventually(() => runtime.list().find((s) => s.id === id)?.status === "idle");
    /** What the last tool call answered, after the person answers each question as `answers` says. */
    const call = async (id: string, prompt: string, answers: boolean[] = []) => {
      await runtime.ensure(id);
      await idle(id);
      const run = runtime.start(id, prompt).completion;
      for (const answer of answers) {
        await eventually(() => runtime.session(id).extensions.dialogs.length === 1);
        const dialog = runtime.session(id).extensions.dialogs[0]!;
        assert.equal(dialog.kind, "confirm");
        runtime.answer(id, dialog.id, answer);
        await eventually(() => runtime.session(id).extensions.dialogs.length === 0);
      }
      await run;
      assert.equal(runtime.session(id).extensions.dialogs.length, 0, "nobody is asked more than expected");
      const result = runtime
        .items(id, {})
        .items.filter((item) => item.role === "toolResult")
        .at(-1)!;
      return result.parts.map((part) => ("text" in part ? part.text : "")).join("");
    };

    const decided = await runtime.create({ folder: work });
    await runtime.start(decided.id, "We decided the zebra plan uses blue tiles").completion;
    const here = await runtime.create({ folder: work });
    const away = await runtime.create({ folder: other });

    // Same place: found by what was said, with its link and a passage; nobody is asked.
    const found = await call(here.id, say("find", { query: "zebra tiles" }));
    assert.match(found, new RegExp(`/#/s/${decided.id}`));
    assert.match(found, /zebra plan uses blue tiles/);
    assert.match(await call(here.id, say("find", { query: "giraffe" })), /No session here mentions giraffe/);

    // Read by its link: how it began and what it last said; with find, only the passages about those words.
    const read = await call(here.id, say("look", { id: `/#/s/${decided.id}` }));
    assert.match(read, /It began with:\nWe decided the zebra plan/);
    assert.match(read, /It last said:/);
    assert.match(
      await call(here.id, say("look", { id: decided.id, find: "blue" })),
      /Person, .*\nWe decided the zebra plan uses blue tiles/,
    );

    // Another place: the person is asked; no keeps it closed, yes opens it for the rest of the session.
    assert.match(await call(away.id, say("find", { query: "zebra", folder: work }), [false]), /didn't let this session read sessions/);
    assert.match(await call(away.id, say("look", { id: decided.id }), [true]), /zebra plan/);
    assert.match(await call(away.id, say("find", { query: "zebra", folder: work })), /zebra plan uses blue tiles/);

    // Sending to a session it didn't start asks once for that session; the message arrives as from this one.
    assert.match(await call(here.id, say("send", { id: `/#/s/${decided.id}`, text: "the tiles are now green" }), [false]), /didn't let/);
    assert.match(await call(here.id, say("send", { id: `/#/s/${decided.id}`, text: "the tiles are now green" }), [true]), /Sent to/);
    await eventually(() => runtime.items(decided.id, {}).items.some((item) => item.customType === WOKEN_ENTRY));
    const woken = runtime.items(decided.id, {}).items.find((item) => item.customType === WOKEN_ENTRY)!;
    assert.deepEqual((woken.details as { source: { kind: string; id: string } }).source.id, here.id);
    assert.equal((woken.details as { card: { how: string } }).card.how, "sent a message");
    await idle(decided.id);
    assert.match(await call(here.id, say("send", { id: decided.id, text: "and the grout white" })), /Sent to/);

    // Nothing to send to: an archived session, or itself.
    await runtime.archive(away.id);
    assert.match(await call(here.id, say("send", { id: away.id, text: "hello" })), /archived/);
    assert.match(await call(here.id, say("send", { id: here.id, text: "hello" })), /That is this session/);
  } finally {
    await runtime.shutdown();
    await h.remove();
  }
});
