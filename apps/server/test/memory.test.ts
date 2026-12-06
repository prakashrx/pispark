import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SessionRuntime } from "../src/core/runtime/session-runtime.js";
import { edited } from "../../../plugins/extensions/memory/index.js";
import { CAPS, check, EMPTY_TASKS, kindOf, placeName, scopeOf } from "../../../plugins/extensions/memory/store.js";
import { testHome } from "./fixtures/home.js";
import { eventually, type LocalRequest } from "./fixtures/local-provider.js";
import { sessionText } from "./fixtures/session.js";

type SystemMessage = { role: string; sections?: Record<string, string> };
const memoryOf = (request: LocalRequest) =>
  (request.context.messages as SystemMessage[]).filter((m) => m.role === "system" && m.sections?.memory !== undefined).at(-1)?.sections
    ?.memory ?? "";
const call = (name: string, args: object) => `tool:${name}:${JSON.stringify(args)}`;

test("memory layout: each scope's own files, nothing else, and each with its cap", () => {
  const s = scopeOf("/home/p/.pispark", "builder", "/work/shop");
  const own = s.placeDir;
  assert.deepEqual(kindOf(s, join(s.root, "you.md")), { kind: "you", cap: CAPS.you });
  assert.deepEqual(kindOf(s, join(s.root, "agents", "builder.md")), { kind: "agent", cap: CAPS.agent });
  assert.match((kindOf(s, join(s.root, "agents", "other.md")) as { refused: string }).refused, /your own agent/);
  assert.deepEqual(kindOf(s, join(own, "notes.md")), { kind: "notes", cap: CAPS.notes });
  assert.deepEqual(kindOf(s, join(own, "tasks.md")), { kind: "tasks", cap: CAPS.tasks });
  assert.equal((kindOf(s, join(own, "tasks", "open-ports.md")) as { kind: string }).kind, "detail");
  assert.match((kindOf(s, join(own, "tasks", "Open Ports.md")) as { refused: string }).refused, /lowercase/);
  assert.match((kindOf(s, join(s.root, "places", "elsewhere-12345678", "notes.md")) as { refused: string }).refused, /another place/);
  assert.match((kindOf(s, join(s.root, ".history", "x")) as { refused: string }).refused, /history/);
  assert.equal(kindOf(s, "/work/shop/README.md"), undefined, "a project file is not memory");
  assert.match(placeName("/work/My Shop"), /^my-shop-[a-f0-9]{8}$/);
});

test("memory checks: a cap refuses with what to do; the task list keeps one line per item and ten done", () => {
  assert.equal(check("notes", CAPS.notes, "short"), undefined);
  assert.match(check("notes", CAPS.notes, "x".repeat(CAPS.notes + 1))!, /over its 2000\. Make room first/);
  assert.equal(check("tasks", CAPS.tasks, EMPTY_TASKS), undefined);
  assert.equal(
    check(
      "tasks",
      CAPS.tasks,
      "## Open\n- Ship ports: waiting on CI ([detail](tasks/ports.md))\n\n## Done lately\n- 2026-12-05: Merged #54\n",
    ),
    undefined,
  );
  assert.match(check("tasks", CAPS.tasks, "## Doing\n- x\n")!, /two sections/);
  assert.match(check("tasks", CAPS.tasks, "## Open\nShip it\n")!, /one line starting/);
  assert.match(check("tasks", CAPS.tasks, `## Open\n- ${"x".repeat(300)}\n`)!, /tasks\/<name>\.md/);
  const done = Array.from({ length: 11 }, (_, i) => `- 2026-12-0${i % 9}: thing ${i}`).join("\n");
  assert.match(check("tasks", CAPS.tasks, `## Open\n\n## Done lately\n${done}\n`)!, /10 newest/);
  assert.equal(edited("a b c", { edits: [{ oldText: "b", newText: "B" }] }), "a B c");
  assert.equal(edited("a b b", { edits: [{ oldText: "b", newText: "B" }] }), undefined, "an ambiguous edit can't be previewed");
});

test("memory: the brief is loaded each session, writes are checked and kept, and another place's memory is refused", async () => {
  const h = await testHome("pispark-memory-");
  h.provider.automatic = true;
  const runtime = new SessionRuntime(h.configuration);
  try {
    const place = await h.folder("shop", { "README.md": "A shop." });
    await h.agent("keeper", { name: "Keeper", resources: { extensions: ["bundled:memory"] } });
    const s = scopeOf(h.home, "keeper", place);
    await mkdir(join(h.home, "memory"), { recursive: true });
    await writeFile(join(h.home, "memory", "you.md"), "Prefers quiet UI.\n");

    const session = await runtime.create({ folder: place, agent: "keeper" });
    await runtime.start(session.id, "hello").completion;
    const first = memoryOf(h.provider.requests.at(-1)!);
    assert.match(first, /## Memory/);
    assert.match(first, /Prefers quiet UI\./);
    assert.match(first, /How this place \(.*shop\) is now/);
    assert.match(first, /pispark_find searches them/);

    // A good write is saved, says so, and its earlier version is kept.
    const tasks = join(s.placeDir, "tasks.md");
    await runtime.start(session.id, call("write", { path: tasks, content: "## Open\n- Add TLS\n\n## Done lately\n" })).completion;
    assert.equal(await readFile(tasks, "utf8"), "## Open\n- Add TLS\n\n## Done lately\n");
    assert.match(sessionText(runtime, session.id), /Saved to memory: places/);
    await runtime.start(session.id, call("write", { path: tasks, content: "## Open\n- Add TLS\n- Rotate keys\n\n## Done lately\n" }))
      .completion;
    assert.equal(readdirSync(join(h.home, "memory", ".history")).length, 1, "the version it replaced is kept");

    // Over a cap, a wrong shape, or another place: refused with the reason, and nothing changes.
    await runtime.start(session.id, call("write", { path: join(s.placeDir, "notes.md"), content: "x".repeat(CAPS.notes + 10) })).completion;
    assert.match(sessionText(runtime, session.id), /Not saved\. It would hold 2010 characters/);
    assert.equal(existsSync(join(s.placeDir, "notes.md")), false);
    await runtime.start(session.id, call("write", { path: join(h.home, "memory", "places", "other-00000000", "notes.md"), content: "x" }))
      .completion;
    assert.match(sessionText(runtime, session.id), /another place's memory/);

    // A new session sees what was saved; the brief stays the same within a session.
    const next = await runtime.create({ folder: place, agent: "keeper" });
    await runtime.start(next.id, "hello").completion;
    assert.match(memoryOf(h.provider.requests.at(-1)!), /- Rotate keys/);

    // The status line switches memory off for this session: nothing reaches the agent, nothing is saved, and it stays off after a reload.
    const other0 = () => session.id;
    const status = () => runtime.session(next.id).extensions.views.find((v) => v.point === "session.status" && v.key === "memory");
    await eventually(() => status() !== undefined);
    assert.deepEqual(status()?.props, { off: false });
    assert.equal(await runtime.call(next.id, "session.status", "memory", "toggle", undefined as never), true);
    await eventually(() => (status()?.props as { off?: boolean } | undefined)?.off === true);
    await runtime.start(next.id, "hello again").completion;
    assert.equal(memoryOf(h.provider.requests.at(-1)!), "");
    await runtime.start(next.id, call("write", { path: tasks, content: "## Open\n\n## Done lately\n" })).completion;
    assert.match(sessionText(runtime, next.id), /switched memory off in this session/);
    assert.match(await readFile(tasks, "utf8"), /Rotate keys/);
    await runtime.reload(next.id);
    await eventually(() => (status()?.props as { off?: boolean } | undefined)?.off === true);
    // A session another one starts has memory off unless the person turns it on.
    await runtime.start(other0(), call("pispark_start_session", { brief: "check the shop's README", agent: "keeper" })).completion;
    const childAsk = h.provider.requests.find(
      (r) =>
        JSON.stringify(r.context.messages).includes("check the shop's README") &&
        !JSON.stringify(r.context.messages).includes("tool:pispark_start_session"),
    );
    assert.ok(childAsk, "the child was asked");
    assert.equal(memoryOf(childAsk), "", "the child works without memory");
    // Other sessions keep it.
    const other = await runtime.create({ folder: place, agent: "keeper" });
    await runtime.start(other.id, "hello").completion;
    assert.match(memoryOf(h.provider.requests.at(-1)!), /- Rotate keys/);
  } finally {
    await runtime.shutdown();
    await h.remove();
  }
});
