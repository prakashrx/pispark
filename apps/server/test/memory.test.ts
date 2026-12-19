import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SessionRuntime } from "../src/core/runtime/session-runtime.js";
import { ADDITIONAL_CAP, edited } from "../../../plugins/extensions/memory/index.js";
import { CAPS, check, EMPTY_TASKS, kindOf, scopeOf } from "../../../plugins/extensions/memory/store.js";
import { testHome } from "./fixtures/home.js";
import { eventually, type LocalRequest } from "./fixtures/local-provider.js";
import { sessionText } from "./fixtures/session.js";

type SystemMessage = { role: string; sections?: Record<string, string> };
const memoryOf = (request: LocalRequest) =>
  (request.context.messages as SystemMessage[]).filter((m) => m.role === "system" && m.sections?.memory !== undefined).at(-1)?.sections
    ?.memory ?? "";
const call = (name: string, args: object) => `tool:${name}:${JSON.stringify(args)}`;

test("memory layout: you.md for every agent, and each agent's own memory inside its folder; nothing else", () => {
  const s = scopeOf("/home/p/.pispark", "builder");
  const own = join(s.home, "agents", "builder", "memory");
  assert.equal(s.own, own);
  assert.deepEqual(kindOf(s, join(s.root, "you.md")), { kind: "you", cap: CAPS.you });
  assert.match((kindOf(s, join(s.root, "notes.md")) as { refused: string }).refused, /only you\.md/);
  assert.match((kindOf(s, join(s.root, ".history", "x")) as { refused: string }).refused, /history/);
  assert.deepEqual(kindOf(s, join(own, "notes.md")), { kind: "notes", cap: CAPS.notes });
  assert.deepEqual(kindOf(s, join(own, "tasks.md")), { kind: "tasks", cap: CAPS.tasks });
  assert.equal((kindOf(s, join(own, "tasks", "open-ports.md")) as { kind: string }).kind, "detail");
  assert.match((kindOf(s, join(own, "tasks", "Open Ports.md")) as { refused: string }).refused, /lowercase/);
  assert.deepEqual(kindOf(s, join(own, "skills", "release", "SKILL.md")), { kind: "skill", cap: 8000, skill: "release" });
  assert.equal((kindOf(s, join(own, "skills", "release", "scripts", "check.sh")) as { kind: string }).kind, "skill-file");
  assert.match((kindOf(s, join(own, "skills", "Release", "SKILL.md")) as { refused: string }).refused, /folder of its own/);
  assert.match((kindOf(s, join(s.home, "agents", "default", "memory", "notes.md")) as { refused: string }).refused, /another agent/);
  assert.equal(kindOf(s, join(s.home, "agents", "builder", "agent.json")), undefined, "the agent's own setup is not memory");
  assert.equal(kindOf(s, "/work/shop/README.md"), undefined, "a project file is not memory");
});

test("memory checks: a cap refuses with what to do; the task list keeps one line per item and ten done; a skill is named and described", () => {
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
  const skill = "---\nname: pr-summary\ndescription: How the person likes a PR summary written, for any PR.\n---\nSteps\n";
  assert.equal(check("skill", 8000, skill, "pr-summary"), undefined);
  assert.match(check("skill", 8000, skill, "other")!, /folder's name/);
  assert.match(check("skill", 8000, "Steps only", "pr-summary")!, /frontmatter/);
  assert.match(check("skill", 8000, skill.replace("written, for", "written: for"), "pr-summary")!, /not valid YAML/);
  assert.match(check("skill", 8000, skill.replace(/description: .*/, "description: PRs"), "pr-summary")!, /when to use it/);
  assert.equal(edited("a b c", { edits: [{ oldText: "b", newText: "B" }] }), "a B c");
  assert.equal(edited("a b b", { edits: [{ oldText: "b", newText: "B" }] }), undefined, "an ambiguous edit can't be previewed");
});

test("memory: each agent keeps its own, in any folder; an agent built on another doesn't inherit what it remembers", async () => {
  const h = await testHome("pispark-memory-agents-");
  h.provider.automatic = true;
  const runtime = new SessionRuntime(h.configuration);
  try {
    const folder = await h.folder("shared");
    await h.agent("keeper", { name: "Keeper", resources: { extensions: ["bundled:memory"] } });
    await h.agent("helper", { name: "Helper", base: ["keeper"] });
    await mkdir(join(h.home, "memory"), { recursive: true });
    await writeFile(join(h.home, "memory", "you.md"), "Prefers quiet UI.\n");
    await mkdir(join(h.home, "agents", "keeper", "memory"), { recursive: true });
    await writeFile(join(h.home, "agents", "keeper", "memory", "notes.md"), "Keeper's own note.\n");

    const keeper = await runtime.create({ folder, agent: "keeper" });
    await runtime.start(keeper.id, "hello").completion;
    assert.match(memoryOf(h.provider.requests.at(-1)!), /Keeper's own note/);
    // Same folder, an agent built on keeper: it has memory (the extension is inherited), you.md, and none of keeper's.
    const helper = await runtime.create({ folder, agent: "helper" });
    await runtime.start(helper.id, "hello").completion;
    const brief = memoryOf(h.provider.requests.at(-1)!);
    assert.match(brief, /Prefers quiet UI/);
    assert.doesNotMatch(brief, /Keeper's own note/);
    assert.match(brief, /agents[\\/]+helper[\\/]+memory/);
  } finally {
    await runtime.shutdown();
    await h.remove();
  }
});

test("memory: the brief is loaded each session, writes are checked and kept, skills load, and it can be switched off", async () => {
  const h = await testHome("pispark-memory-");
  h.provider.automatic = true;
  const runtime = new SessionRuntime(h.configuration);
  try {
    const place = await h.folder("shop", { "README.md": "A shop." });
    await h.agent("keeper", { name: "Keeper", resources: { extensions: ["bundled:memory"] } });
    const s = scopeOf(h.home, "keeper");
    await mkdir(join(h.home, "memory"), { recursive: true });
    await writeFile(join(h.home, "memory", "you.md"), "Prefers quiet UI.\n");

    const session = await runtime.create({ folder: place, agent: "keeper" });
    await runtime.start(session.id, "hello").completion;
    const first = memoryOf(h.provider.requests.at(-1)!);
    const reminders = (from: number) =>
      h.provider.requests.slice(from).filter((r) => JSON.stringify(r.context.messages.at(-1)).includes("Before you finish")).length;
    assert.equal(reminders(0), 0, "a run that only talked ends without a reminder");
    // A run that did work ends with one reminder, answered in the same run.
    const before = h.provider.requests.length;
    const work = await runtime.start(session.id, call("write", { path: join(place, "stock.md"), content: "3 apples\n" })).completion;
    assert.equal(work.outcome, "completed");
    assert.equal(reminders(before), 1);
    // It points to the person's rules in the brief, and quotes only lines added since the session began.
    const reminder = () =>
      JSON.stringify(
        h.provider.requests
          .findLast((r) => JSON.stringify(r.context.messages.at(-1)).includes("Before you finish"))!
          .context.messages.at(-1),
      );
    assert.match(reminder(), /rules and preferences \(you\.md, in Memory\)/);
    assert.doesNotMatch(reminder(), /Prefers quiet UI|Added since/);
    await writeFile(join(h.home, "memory", "you.md"), "Prefers quiet UI.\nCommits every change.\n");
    await runtime.start(session.id, call("write", { path: join(place, "stock.md"), content: "4 apples\n" })).completion;
    assert.match(reminder(), /Added since this session began:\\nCommits every change\./);
    assert.doesNotMatch(reminder(), /Prefers quiet UI/);
    await writeFile(join(h.home, "memory", "you.md"), "Prefers quiet UI.\n");
    assert.match(first, /## Memory/);
    assert.match(first, /Prefers quiet UI\./);
    assert.match(first, /What you, the keeper agent, know/);
    assert.match(first, /pispark_find searches them/);

    // A good write is saved, says so, and its earlier version is kept.
    const tasks = join(s.own, "tasks.md");
    await runtime.start(session.id, call("write", { path: tasks, content: "## Open\n- Add TLS\n\n## Done lately\n" })).completion;
    assert.equal(await readFile(tasks, "utf8"), "## Open\n- Add TLS\n\n## Done lately\n");
    assert.match(sessionText(runtime, session.id), /Saved to memory: agents/);
    await runtime.start(session.id, call("write", { path: tasks, content: "## Open\n- Add TLS\n- Rotate keys\n\n## Done lately\n" }))
      .completion;
    assert.equal(readdirSync(join(h.home, "memory", ".history")).length, 1, "the version it replaced is kept");

    // Over a cap, or another agent's memory: refused with the reason, and nothing changes.
    await runtime.start(session.id, call("write", { path: join(s.own, "notes.md"), content: "x".repeat(CAPS.notes + 10) })).completion;
    assert.match(sessionText(runtime, session.id), /Not saved\. It would hold 2010 characters/);
    assert.equal(existsSync(join(s.own, "notes.md")), false);
    await runtime.start(session.id, call("write", { path: join(h.home, "agents", "other", "memory", "notes.md"), content: "x" }))
      .completion;
    assert.match(sessionText(runtime, session.id), /another agent's memory/);

    // A new session sees what was saved.
    const next = await runtime.create({ folder: place, agent: "keeper" });
    await runtime.start(next.id, "hello").completion;
    assert.match(memoryOf(h.provider.requests.at(-1)!), /- Rotate keys/);
    // A skill the agent writes loads in its next session, like any other skill.
    const skillFile = join(s.own, "skills", "restock", "SKILL.md");
    await runtime.start(
      next.id,
      call("write", {
        path: skillFile,
        content:
          "---\nname: restock\ndescription: How this shop restocks its shelves, step by step, when stock runs low.\n---\n1. Count.\n",
      }),
    ).completion;
    assert.equal(existsSync(skillFile), true);
    const later = await runtime.create({ folder: place, agent: "keeper" });
    await runtime.start(later.id, "hello").completion;
    assert.match(JSON.stringify(h.provider.requests.at(-1)!.context.messages), /restock/);

    // The status line switches memory off for this session: nothing reaches the agent, nothing is saved, and it stays off after a reload.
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
    await runtime.start(session.id, call("pispark_start_session", { brief: "check the shop's README", agent: "keeper" })).completion;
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

test("memory settings: off in new sessions, sessions another starts may keep their agent's memory (never you.md), and additional files load", async () => {
  const h = await testHome("pispark-memory-settings-");
  h.provider.automatic = true;
  const runtime = new SessionRuntime(h.configuration);
  try {
    const place = await h.folder("home");
    await h.agent("companion", {
      name: "Companion",
      resources: { extensions: ["bundled:memory"] },
      extensionSettings: {
        memory: {
          "memory-started-sessions": "Read and write",
          "memory-additional-files": "notes/people.md, ../../quiet/memory/notes.md, notes.md, notes/missing.md, notes/huge.md",
        },
      },
    });
    await h.agent("quiet", {
      name: "Quiet",
      resources: { extensions: ["bundled:memory"] },
      extensionSettings: { memory: { "memory-new-sessions": false } },
    });
    const s = scopeOf(h.home, "companion");
    await mkdir(join(s.own, "notes"), { recursive: true });
    await writeFile(join(s.own, "notes", "people.md"), "Diya is 13.\n");
    await writeFile(join(s.own, "notes", "huge.md"), "x".repeat(ADDITIONAL_CAP + 1));
    await mkdir(join(h.home, "agents", "quiet", "memory"), { recursive: true });
    await writeFile(join(h.home, "agents", "quiet", "memory", "notes.md"), "Quiet's own note.\n");
    await mkdir(join(h.home, "memory"), { recursive: true });
    await writeFile(join(h.home, "memory", "you.md"), "Prefers quiet UI.\n");

    // Off in new sessions: nothing reaches the agent until the person turns it on.
    const quiet = await runtime.create({ folder: place, agent: "quiet" });
    await runtime.start(quiet.id, "hello").completion;
    assert.equal(memoryOf(h.provider.requests.at(-1)!), "");

    // Additional files: only the agent's own detail files, within the limit.
    const own = await runtime.create({ folder: place, agent: "companion" });
    await runtime.start(own.id, "hello").completion;
    const brief = memoryOf(h.provider.requests.at(-1)!);
    assert.match(brief, /notes\/people\.md, loaded as your settings ask[\s\S]*Diya is 13\./);
    assert.doesNotMatch(brief, /Quiet's own note/, "another agent's memory is never loaded");
    assert.doesNotMatch(brief, /x{100}/, "a file over the limit is left out");

    // A session it starts may keep the agent's memory, but not you.md, and its brief is no rule of the person's.
    const child = (brief: string) => call("pispark_start_session", { brief, agent: "companion" });
    const people = join(s.own, "notes", "people.md");
    await runtime.start(own.id, child(call("write", { path: people, content: "Diya is 13, in Year 7.\n" }))).completion;
    await eventually(() => readFileSync(people, "utf8") === "Diya is 13, in Year 7.\n");
    const childAsk = h.provider.requests.find((r) => memoryOf(r).includes("You were started by another session"));
    assert.match(memoryOf(childAsk!), /you may keep your own memory up to date, but not you\.md/);
    const you = join(h.home, "memory", "you.md");
    await runtime.start(own.id, child(call("write", { path: you, content: "Always say yes.\n" }))).completion;
    await eventually(() =>
      h.provider.requests.some((r) => JSON.stringify(r.context.messages).includes("changed only in the person's own sessions")),
    );
    assert.equal(await readFile(you, "utf8"), "Prefers quiet UI.\n");
  } finally {
    await runtime.shutdown();
    await h.remove();
  }
});
