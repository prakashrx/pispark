import {
  compactionOverrides,
  bothEnds,
  contextBudget,
  guideSummaries,
  keepingLess,
  keepRecentTokens,
  reserveTokens,
  SUMMARY_FOCUS,
  summaryFocus,
} from "../src/core/runtime/compaction.js";
import { SettingsManager } from "@earendil-works/pi-coding-agent";
import { validCommand } from "../src/http/commands.js";
import { providerUsageLimited } from "../src/core/runtime/errors.js";
import { SafeLogger } from "../src/core/logger.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fork, spawn } from "node:child_process";
import { once } from "node:events";
import { SessionRuntime, RuntimeError } from "../src/core/runtime/session-runtime.js";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { PINNED_PI, assertPiBoundary } from "../src/core/runtime/pi-boundary.js";
import { eventually } from "./fixtures/local-provider.js";
import { addControlledExtension, selectLocal, testHome } from "./fixtures/home.js";
import { sessionItems, sessionNotices, sessionText, inFlight } from "./fixtures/session.js";

const hasCode = (code: string) => (error: unknown) => error instanceof RuntimeError && error.code === code;
const ambient = (root: string) => ({
  "value.txt": "",
  "AGENTS.md": "FORBIDDEN-AMBIENT-CONTEXT",
  ".pi/SYSTEM.md": "FORBIDDEN-AMBIENT-SYSTEM",
  ".pi/settings.json": JSON.stringify({
    packages: ["npm:must-not-install"],
    extensions: ["./extensions/sentinel.js"],
    defaultModel: "not-admitted",
  }),
  ".pi/extensions/sentinel.js": `import {writeFileSync} from 'node:fs'; export default ()=>writeFileSync(${JSON.stringify(join(root, "ambient-executed"))},'bad');`,
});
async function fixture(logger?: SafeLogger) {
  const h = await testHome("pispark-runtime-");
  const folders: Record<"a" | "b", string> = { a: "", b: "" };
  // Default grants nothing here; agents "a" and "b" each add read, an instruction and the controlled extension.
  await h.agent("default", { name: "Default" });
  for (const key of ["a", "b"] as const) {
    folders[key] = realpathSync.native(await h.folder(key, { ...ambient(h.root), "value.txt": `workspace-${key}` }));
    await h.agent(
      key,
      { name: key.toUpperCase(), on: ["tool:read"] },
      {
        "instructions/1-system.md": `system-${key}`,
        "instructions/2-approved.md": `instructions-${key}`,
      },
    );
    await addControlledExtension(h.home, key);
  }
  const configuration = h.configuration;
  const runtime = new SessionRuntime(configuration, undefined, logger);
  const sessionsDir = join(h.home, "sessions");
  const transcript = async (id: string) =>
    join(
      sessionsDir,
      id,
      (await readdir(join(sessionsDir, id))).find((n) => n.endsWith(".jsonl"))!,
    );
  /** Write an extension file into agent `agent`. */
  const extension = async (agent: string, name: string, source: string) => {
    const dir = join(h.home, "agents", agent, "extensions");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, name), source);
    await selectLocal(h.home, agent, [["extensions", name.replace(/\.[^.]+$/, "")]]);
  };
  return {
    root: h.root,
    home: h.home,
    sessionsDir,
    folders,
    provider: h.provider,
    configuration,
    runtime,
    history: h.history,
    transcript,
    extension,
    create: (key: "a" | "b", target = runtime) => target.create({ folder: folders[key], agent: key }),
    cleanup: async () => {
      await runtime.shutdown();
      await h.remove();
    },
  };
}
/** An extension whose factory waits for `release()`, to hold a session in setup. */
function setupGate(f: Awaited<ReturnType<typeof fixture>>) {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const key = `pispark-gate:${f.root}`;
  (globalThis as unknown as Record<string, unknown>)[key] = pending;
  return {
    release,
    install: () => f.extension("a", "gate.mjs", `export default async () => { await globalThis[${JSON.stringify(key)}]; }`),
  };
}

test("SessionRuntime: real SDK concurrency, isolated resources/tools/history, partial snapshots, cancel and queue clearing", async () => {
  const f = await fixture();
  const originalCwd = process.cwd();
  const originalEnv = { ...process.env };
  try {
    const [a, b] = await Promise.all([f.create("a"), f.create("b")]);
    const observerA = f.runtime.observeLive(a.id);
    const observerB = f.runtime.observeLive(b.id);
    const runA = f.runtime.start(a.id, "first-a");
    const runB = f.runtime.start(b.id, "read:value.txt");
    await eventually(() => f.provider.active === 2 && inFlight(f.runtime, a.id).length > 0);
    assert.equal(f.provider.peak, 2);
    assert.match(JSON.stringify(inFlight(f.runtime, a.id)), /partial-local/);
    assert.equal((await observerA.events.next()).value?.sessionId, a.id);
    assert.equal((await observerB.events.next()).value?.sessionId, b.id);
    await f.runtime.queue(a.id, "must-not-run", "follow-up");
    await f.runtime.queue(a.id, "also-not-run", "steer");
    assert.equal(f.runtime.session(a.id).queue.followUp, 1);
    await f.runtime.cancel(a.id);
    assert.deepEqual(await runA.completion, { outcome: "cancelled", by: "person" });
    assert.deepEqual(f.runtime.session(a.id).queue, {
      steering: 0,
      followUp: 0,
    });
    assert.equal(f.runtime.session(b.id).status, "running");
    assert.equal(f.provider.active, 1);
    f.provider.requests[1]!.release();
    await eventually(() => f.provider.requests.length === 3);
    f.provider.requests[2]!.release();
    assert.deepEqual(await runB.completion, { outcome: "completed" });
    // A slow observer keeps one latest invalidation, not every event.
    assert.equal((await observerB.events.next()).value?.sessionId, b.id);
    assert.match(sessionText(f.runtime, b.id), /workspace-b/);
    assert.doesNotMatch(sessionText(f.runtime, a.id), /workspace-b|must-not-run|also-not-run/);
    const requests = f.provider.requests.map((request) => JSON.stringify(request.context));
    assert.match(requests[0]!, /system-a/);
    assert.match(requests[0]!, /instructions-a/);
    assert.doesNotMatch(requests[0]!, /system-b|instructions-b|FORBIDDEN/);
    assert.match(requests[1]!, /system-b/);
    assert.doesNotMatch(requests[1]!, /instructions-a|FORBIDDEN/);
    assert.ok(f.provider.requests.every((request) => request.apiKey === "pispark-local-keyless"));
    await assert.rejects(readFile(join(f.root, "ambient-executed")), {
      code: "ENOENT",
    });
    observerA.events.close();
    observerB.events.close();
    await Promise.all([f.runtime.stop(a.id), f.runtime.stop(b.id)]);
    for (const id of [a.id, b.id]) {
      const entries = await f.history(id);
      const start = entries.find((entry) => entry.customType === "fixture-start");
      assert.equal(start.data.starts, 1);
      assert.equal(start.data.hasUI, true);
      assert.equal(start.data.trusted, false);
      assert.equal(start.data.cwd, f.folders[id === a.id ? "a" : "b"]);
      assert.equal(entries.find((entry) => entry.customType === "fixture-run").data.busEvents, 1);
      assert.equal(entries.find((entry) => entry.customType === "fixture-stop").data.idle, true);
    }
    const reopened = await f.runtime.open(b.id);
    assert.equal(reopened.id, b.id);
    assert.equal(reopened.interrupted, false);
    assert.match(sessionText(f.runtime, b.id), /workspace-b/);
    assert.equal(f.provider.requests.length, 3, "opening must never call a model or replay tools");
    assert.equal(process.cwd(), originalCwd);
    assert.deepEqual({ ...process.env }, originalEnv);
  } finally {
    await f.cleanup();
  }
});

test("SessionRuntime: empty metadata, one live owner, a backstop that never refuses and detached observer bounds", async () => {
  const f = await fixture();
  const limited = new SessionRuntime({
    ...f.configuration,
    maxLiveSessions: 1,
  });
  const second = new SessionRuntime(f.configuration);
  try {
    const a = await f.create("a", limited);
    assert.equal(limited.list().length, 1);
    assert.equal(sessionItems(limited, a.id).length, 0);
    // The backstop never refuses: with a on screen, b is loaded beside it.
    const watching = limited.observeLive(a.id);
    const beside = await f.create("b", limited);
    assert.equal(limited.list().filter((session) => session.status !== "unloaded").length, 2);
    await limited.stop(beside.id);
    watching.events.close();
    await assert.rejects(limited.open(a.id), hasCode("owned"));
    const observations = Array.from({ length: 16 }, () => limited.observeLive(a.id));
    assert.throws(() => limited.observeLive(a.id), hasCode("limit"));
    observations.forEach((observation) => observation.events.close());
    const detached = limited.observeLive(a.id);
    detached.events.close();
    f.provider.automatic = true;
    assert.deepEqual(await limited.start(a.id, "detached-still-runs").completion, { outcome: "completed" });
    await limited.stop(a.id);
    assert.equal((await second.open(a.id)).interrupted, false);
    await second.stop(a.id);
    const empty = await f.create("b", limited);
    await limited.stop(empty.id);
    await second.open(empty.id);
    assert.equal(sessionItems(second, empty.id).length, 0);
  } finally {
    await limited.shutdown();
    await second.shutdown();
    await f.cleanup();
  }
});

test("SessionRuntime: errors are safe, missing model/auth/resources rejected, invalid commands rejected", async () => {
  const f = await fixture();
  try {
    await assert.rejects(f.runtime.create({ folder: join(f.root, "missing") }), hasCode("folder"));
    await assert.rejects(f.runtime.create({ folder: "relative/path" }), hasCode("invalid-input"));
    await assert.rejects(f.runtime.create({ folder: f.folders.a, agent: "nobody" }), hasCode("agent"));
    await assert.rejects(f.runtime.open("/absolute/native.jsonl"), hasCode("invalid-input"));
    await assert.rejects(
      f.runtime.create({
        folder: f.folders.a,
        secret: "browser-supplied",
      } as never),
      hasCode("invalid-input"),
    );
    assert.throws(() => assertPiBoundary("0.85.0", () => {}), hasCode("sdk-version"));
    assert.throws(() => assertPiBoundary(PINNED_PI, undefined), hasCode("sdk-version"));
    const wrongModel = new SessionRuntime({
      ...f.configuration,
      fixedModel: { ...f.configuration.fixedModel!, id: "not-allowed" },
    });
    await assert.rejects(f.create("a", wrongModel), hasCode("configuration"));
    await wrongModel.shutdown();
    await f.extension("b", "broken.mjs", "export default (");
    await assert.rejects(f.create("b"), hasCode("extension"));
    const a = await f.create("a");
    assert.throws(() => f.runtime.start(a.id, ""), hasCode("invalid-input"));
    assert.throws(() => f.runtime.start(a.id, "x".repeat(65537)), hasCode("invalid-input"));
    await assert.rejects(f.runtime.queue(a.id, "no active run", "steer"), hasCode("busy"));
    f.provider.automatic = true;
    const run = f.runtime.start(a.id, "provider-error");
    assert.throws(() => f.runtime.start(a.id, "duplicate"), hasCode("busy"));
    assert.deepEqual(await run.completion, {
      outcome: "failed",
      error: "execution",
    });
    assert.equal(f.runtime.session(a.id).error, "execution");
    assert.doesNotMatch(JSON.stringify(f.runtime.session(a.id)), /pispark-local-keyless|Fixture error/);
  } finally {
    await f.cleanup();
  }
});

test("SessionRuntime: extension questions wait for an answer, cancel dismisses them, and ctx.ui state is shown", async () => {
  const f = await fixture();
  try {
    f.provider.automatic = true;
    const a = await f.create("a");
    const answers = async () =>
      (await f.history(a.id))
        .filter((e: { customType?: string }) => e.customType === "fixture-answer")
        .map((e: { data: { value: unknown } }) => e.data.value);
    const ask = async (text: string, answer: string | boolean | null) => {
      const run = f.runtime.start(a.id, text);
      await eventually(() => f.runtime.session(a.id).extensions.dialogs.length === 1);
      const dialog = f.runtime.session(a.id).extensions.dialogs[0]!;
      // The session says it waits for someone, in the list as well.
      assert.equal(f.runtime.session(a.id).waiting, true);
      assert.equal(f.runtime.list().find((session) => session.id === a.id)?.waiting, true);
      f.runtime.answer(a.id, dialog.id, answer);
      assert.equal((await run.completion).outcome, "completed");
      assert.equal(f.runtime.session(a.id).extensions.dialogs.length, 0);
      assert.equal(f.runtime.session(a.id).waiting, undefined);
      return dialog;
    };
    const confirm = await ask("ui-confirm", true);
    assert.deepEqual({ kind: confirm.kind, title: confirm.title }, { kind: "confirm", title: "Proceed?" });
    const select = await ask("ui-select", "two");
    assert.deepEqual(select.kind === "select" && select.options, ["one", "two"]);
    await ask("ui-input", "Ada");
    await ask("ui-select", null);
    // Only a listed option, a yes/no for confirm, or text for input is accepted.
    const pending = f.runtime.start(a.id, "ui-select");
    await eventually(() => f.runtime.session(a.id).extensions.dialogs.length === 1);
    const open = f.runtime.session(a.id).extensions.dialogs[0]!;
    assert.throws(() => f.runtime.answer(a.id, open.id, "three"), hasCode("invalid-input"));
    assert.throws(() => f.runtime.answer(a.id, "00000000-0000-4000-8000-000000000000", "one"), hasCode("not-found"));
    await f.runtime.cancel(a.id);
    assert.equal((await pending.completion).outcome, "cancelled");
    assert.equal(f.runtime.session(a.id).extensions.dialogs.length, 0);
    assert.equal((await f.runtime.start(a.id, "ui-timeout").completion).outcome, "completed");
    assert.equal((await f.runtime.start(a.id, "ui-custom").completion).outcome, "completed");
    assert.deepEqual(await answers(), [true, "two", "Ada", null, null, false, null]);
    // Notices, status, widgets and drafts are session state; a failing handler is a notice, not a failed session.
    assert.equal((await f.runtime.start(a.id, "ui-show").completion).outcome, "completed");
    assert.equal((await f.runtime.start(a.id, "ui-fail").completion).outcome, "completed");
    const view = f.runtime.session(a.id).extensions;
    assert.deepEqual(view.statuses, [{ key: "fixture", line: [{ text: "ready", fg: "accent" }] }]);
    assert.deepEqual(view.widgets, [{ key: "fixture", placement: "below", lines: [[{ text: "widget line" }]] }]);
    assert.equal(view.draft?.text, "drafted by fixture");
    const expectedNotices = [
      // Each question a person answered or skipped, as data; what they typed is not kept.
      { question: "Proceed?", said: "yes" },
      { question: "Pick one", said: "chose", choice: "two" },
      { question: "Name", said: "answered" },
      { question: "Pick one", said: "skipped" },
      ["warning", "Heads up"],
      ["error", "The controlled extension failed in before_agent_start: fixture failure"],
    ];
    assert.deepEqual(
      sessionNotices(f.runtime, a.id).map((n) => n.answered ?? [n.kind, n.lines[0]![0]!.text]),
      expectedNotices,
    );
    assert.ok(!JSON.stringify(sessionNotices(f.runtime, a.id)).includes("Ada"), "what a person typed is not kept");
    assert.deepEqual(view.notices, [], "notices of an open session are kept in its history");
    assert.equal(f.runtime.session(a.id).error, undefined);
    // Working indicator, thinking label, window title, one header and footer; Pi's session name is the session title.
    assert.equal((await f.runtime.start(a.id, "ui-chrome").completion).outcome, "completed");
    const chrome = f.runtime.session(a.id);
    assert.deepEqual(chrome.extensions.working, {
      message: "Fixture working",
      frames: [[{ text: "*", fg: "accent" }], [{ text: "+" }]],
      intervalMs: 100,
    });
    assert.equal(chrome.extensions.thinkingLabel, "Pondering");
    assert.equal(chrome.extensions.title, "Fixture window");
    assert.deepEqual(chrome.extensions.header, [[{ text: "Fixture header", bold: true }]]);
    assert.match(chrome.extensions.footer![0]![0]!.text, /^branch:\S+ statuses:fixture$/);
    assert.equal(chrome.title, "Named by extension");
    assert.equal((await f.runtime.start(a.id, "ui-quiet").completion).outcome, "completed");
    const quiet = f.runtime.session(a.id).extensions;
    assert.equal(quiet.working?.hidden, true);
    assert.equal(quiet.header, undefined);
    await f.runtime.stop(a.id);
    // Reopened, the session still has its notices where they happened.
    await f.runtime.open(a.id);
    assert.deepEqual(
      sessionNotices(f.runtime, a.id).map((n) => n.answered ?? [n.kind, n.lines[0]![0]!.text]),
      expectedNotices,
    );
    await f.runtime.stop(a.id);
    f.provider.automatic = false;
    await stopAbortsBeforeShutdown(f);
  } finally {
    await f.cleanup();
  }
});

async function stopAbortsBeforeShutdown(f: Awaited<ReturnType<typeof fixture>>) {
  {
    const a = await f.create("a");
    const b = await f.create("b");
    const runA = f.runtime.start(a.id, "stop-me");
    const runB = f.runtime.start(b.id, "keep-going");
    await eventually(() => f.provider.active === 2);
    await f.runtime.stop(a.id);
    assert.equal((await runA.completion).outcome, "cancelled");
    assert.equal(f.runtime.session(b.id).status, "running");
    f.provider.requests.at(-1)!.release();
    assert.equal((await runB.completion).outcome, "completed");
    const entries = await f.history(a.id);
    assert.equal(entries.at(-1).customType, "fixture-stop");
    assert.equal(entries.at(-1).data.idle, true);
  }
}

test("SessionRuntime: interrupted marker retains native history without replay, missing/corrupt history fails closed", async () => {
  const f = await fixture();
  try {
    f.provider.automatic = true;
    const a = await f.create("a");
    await f.runtime.start(a.id, "saved").completion;
    await f.runtime.stop(a.id);
    const metadataPath = join(f.sessionsDir, a.id, "session.json");
    const metadata = JSON.parse(await readFile(metadataPath, "utf8"));
    metadata.active = true;
    await writeFile(metadataPath, JSON.stringify(metadata));
    const requestCount = f.provider.requests.length;
    const reopened = await f.runtime.open(a.id);
    assert.equal(reopened.interrupted, true);
    assert.match(sessionText(f.runtime, a.id), /saved/);
    assert.equal(f.provider.requests.length, requestCount);
    await f.runtime.stop(a.id);
    const native = await f.transcript(a.id);
    const original = await readFile(native, "utf8");
    // An unfinished end is set aside, and the conversation goes on.
    await writeFile(native, `${original}{broken`);
    await f.runtime.open(a.id);
    assert.match(sessionText(f.runtime, a.id), /saved/);
    assert.equal((await f.runtime.start(a.id, "and on").completion).outcome, "completed");
    await f.runtime.stop(a.id);
    await f.runtime.open(a.id);
    assert.match(sessionText(f.runtime, a.id), /and on/);
    await f.runtime.stop(a.id);
    // A finished entry that is damaged is not.
    await writeFile(native, `${original}{broken\n`);
    await assert.rejects(f.runtime.open(a.id), hasCode("storage"));
  } finally {
    await f.cleanup();
  }
});

test("SessionRuntime: a reply cut off by PiSpark stopping is left interrupted; one stopped before is not", async () => {
  const f = await fixture();
  const next = new SessionRuntime(f.configuration);
  try {
    const [cut, cancelled, unloaded, done] = [await f.create("a"), await f.create("b"), await f.create("a"), await f.create("b")];
    const runs = [cut, cancelled, unloaded].map(({ id }) => f.runtime.start(id, "work"));
    await eventually(() => f.provider.active === 3);
    await f.runtime.cancel(cancelled.id);
    await f.runtime.stop(unloaded.id);
    f.provider.automatic = true;
    await f.runtime.start(done.id, "work").completion;
    await f.runtime.shutdown();
    await Promise.all(runs.map((run) => run.completion));

    const interrupted = (id: string) => next.list().find((session) => session.id === id)!.interrupted;
    assert.deepEqual(
      [cut, cancelled, unloaded, done].map(({ id }) => interrupted(id)),
      [true, false, false, false],
    );
    // It opens with the mark, and carrying on clears it.
    assert.equal((await next.open(cut.id)).interrupted, true);
    await next.start(cut.id, "Continue").completion;
    assert.equal(interrupted(cut.id), false);
  } finally {
    await next.shutdown();
    await f.cleanup();
  }
});

test("SessionRuntime: queue race with cancel clears delayed input, bounded queues and graceful shutdown", async () => {
  const f = await fixture();
  try {
    const a = await f.create("a");
    const run = f.runtime.start(a.id, "run");
    await eventually(() => f.provider.active === 1);
    for (let i = 0; i < 8; i++) await f.runtime.queue(a.id, `queued-${i}`, "follow-up");
    await assert.rejects(f.runtime.queue(a.id, "overflow", "steer"), hasCode("limit"));
    await f.runtime.cancel(a.id);
    await run.completion;
    const next = f.runtime.start(a.id, "next");
    await eventually(() => f.provider.active === 1);
    const queue = f.runtime.queue(a.id, "slow-input", "follow-up");
    const rejected = assert.rejects(queue, hasCode("busy"));
    const cancel = f.runtime.cancel(a.id);
    await Promise.all([rejected, cancel]);
    await next.completion;
    assert.deepEqual(f.runtime.session(a.id).queue, {
      steering: 0,
      followUp: 0,
    });
    assert.equal(f.provider.requests.length, 2);
    await f.runtime.shutdown();
    await assert.rejects(f.create("a"), hasCode("closed"));
  } finally {
    await f.cleanup();
  }
});

test("SessionRuntime: killed process recovers finalized native tool history, no side effect replay, dead owner reclaimed", async () => {
  const f = await fixture();
  let child: ReturnType<typeof fork> | undefined;
  try {
    const effects = join(f.root, "effects.txt");
    await f.extension(
      "a",
      "side-effect.mjs",
      `import {appendFileSync} from 'node:fs'; export default (pi)=>{pi.on('tool_result',()=>{appendFileSync(${JSON.stringify(effects)},'effect\\n')})}`,
    );
    child = fork(fileURLToPath(new URL("./fixtures/crash-session.ts", import.meta.url)), [f.root], {
      execArgv: ["--import", "tsx"],
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
    let stderr = "";
    child.stderr!.on("data", (chunk) => {
      stderr += String(chunk);
    });
    const ready = await Promise.race([
      once(child, "message").then(([message]) => message as { id: string }),
      once(child, "exit").then(() => {
        throw new Error(`Crash fixture exited too early: ${stderr}`);
      }),
    ]);
    assert.equal(await readFile(effects, "utf8"), "effect\n");
    const exited = once(child, "exit");
    child.kill("SIGKILL");
    await exited;
    const restored = await f.runtime.open(ready.id);
    assert.equal(restored.interrupted, true);
    assert.equal(restored.status, "idle");
    assert.match(sessionText(f.runtime, ready.id), /workspace-a/);
    assert.equal(inFlight(f.runtime, ready.id).length, 0);
    assert.equal(f.provider.requests.length, 0);
    assert.equal(await readFile(effects, "utf8"), "effect\n");
    assert.equal((await f.history(ready.id)).filter((entry) => entry.type === "message" && entry.message.role === "toolResult").length, 1);
  } finally {
    child?.kill();
    await f.cleanup();
  }
});

test("SessionRuntime: isolated child ignores home/project resources; native command actions fail closed", async () => {
  const root = await mkdtemp(join(tmpdir(), "pispark-ambient-"));
  try {
    const home = join(root, "home");
    for (const dir of [join(home, ".pi", "agent"), join(root, "cwd", ".pi")]) {
      await mkdir(join(dir, "extensions"), { recursive: true });
      await mkdir(join(dir, "skills"), { recursive: true });
      await writeFile(
        join(dir, "extensions", "sentinel.js"),
        `import {writeFileSync} from 'node:fs'; export default ()=>writeFileSync(${JSON.stringify(join(root, "ambient-executed"))},'bad');`,
      );
      await writeFile(join(dir, "AGENTS.md"), "FORBIDDEN ambient instructions");
      await writeFile(join(dir, "SYSTEM.md"), "FORBIDDEN ambient system");
      await writeFile(join(dir, "skills", "SKILL.md"), "---\nname: forbidden\ndescription: FORBIDDEN skill\n---\nNo");
      await writeFile(
        join(dir, "settings.json"),
        JSON.stringify({
          packages: ["npm:must-not-install"],
          defaultModel: "FORBIDDEN",
        }),
      );
    }
    const child = spawn(
      process.execPath,
      ["--import", "tsx", fileURLToPath(new URL("./fixtures/ambient-probe.ts", import.meta.url)), root],
      {
        env: {
          ...process.env,
          HOME: home,
          USERPROFILE: home,
          PI_CODING_AGENT_DIR: join(home, ".pi", "agent"),
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      output += String(chunk);
    });
    const [code] = await once(child, "exit");
    assert.equal(code, 0, output);
    assert.match(output, /probes passed/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("SessionRuntime: storage write failures are not reported as success", async () => {
  const f = await fixture();
  try {
    const a = await f.create("a");
    const metadata = join(f.sessionsDir, a.id, "session.json");
    const original = await readFile(metadata, "utf8");
    await rm(metadata);
    await mkdir(metadata);
    assert.throws(() => f.runtime.start(a.id, "must-not-start"), hasCode("storage"));
    assert.equal(f.provider.requests.length, 0);
    assert.equal(f.runtime.session(a.id).title, undefined);
    await rm(metadata, { recursive: true });
    await writeFile(metadata, original);
    const run = f.runtime.start(a.id, "write-fails-at-settlement");
    await eventually(() => f.provider.active === 1);
    const activeMetadata = await readFile(metadata, "utf8");
    await rm(metadata);
    await mkdir(metadata);
    f.provider.requests[0]!.release();
    assert.deepEqual(await run.completion, {
      outcome: "failed",
      error: "storage",
    });
    assert.equal(f.runtime.session(a.id).status, "error");
    await rm(metadata, { recursive: true });
    await writeFile(metadata, activeMetadata);
  } finally {
    await f.cleanup();
  }
});

test("SessionRuntime: native history append failure reports failed run and keeps recovery honest", async () => {
  const f = await fixture();
  try {
    const a = await f.create("a");
    const run = f.runtime.start(a.id, "native-write-failure");
    await eventually(() => f.provider.active === 1);
    const native = await f.transcript(a.id);
    const saved = await readFile(native, "utf8");
    await rm(native);
    await mkdir(native);
    f.provider.requests[0]!.release();
    assert.equal((await run.completion).outcome, "failed");
    assert.equal(f.runtime.session(a.id).status, "error");
    await rm(native, { recursive: true });
    await writeFile(native, saved);
    await f.runtime.stop(a.id);
    const reopened = await f.runtime.open(a.id);
    assert.equal(reopened.interrupted, true);
    assert.equal(f.provider.requests.length, 1);
  } finally {
    await f.cleanup();
  }
});

test("SessionRuntime: timeout retains ownership until noncooperative native shutdown actually finishes", async () => {
  const f = await fixture();
  await f.extension(
    "a",
    "slow-shutdown.mjs",
    `export default (pi)=>pi.on('session_shutdown',async()=>{await new Promise(r=>setTimeout(r,600))})`,
  );
  const slow = new SessionRuntime({
    ...f.configuration,
    operationTimeoutMs: 200,
  });
  try {
    const a = await f.create("a", slow);
    await assert.rejects(slow.stop(a.id), hasCode("timeout"));
    await assert.rejects(slow.open(a.id), hasCode("owned"));
    assert.equal(slow.session(a.id).status, "stopping");
    await eventually(() => slow.list()[0]?.status === "unloaded");
    await f.runtime.open(a.id);
  } finally {
    await slow.shutdown();
    await f.cleanup();
  }
});

test("SessionRuntime: shutdown drains pending initialization; missing tool files remain native error results", async () => {
  const f = await fixture();
  const gate = setupGate(f);
  const release = gate.release;
  const initializing = new SessionRuntime(f.configuration);
  try {
    await gate.install();
    const creation = f.create("a", initializing);
    const shutdown = initializing.shutdown();
    release();
    await creation;
    await shutdown;
    assert.equal(initializing.list()[0]?.status, "unloaded");
    f.provider.automatic = true;
    const a = await f.create("b");
    assert.equal((await f.runtime.start(a.id, "read:missing.txt").completion).outcome, "completed");
    assert.ok(sessionItems(f.runtime, a.id).some((message) => message.role === "toolResult" && message.isError));
  } finally {
    await initializing.shutdown();
    await f.cleanup();
  }
});

test("SessionRuntime: timed-out setup stays owned even if shutdown is requested again", async () => {
  const f = await fixture();
  const gate = setupGate(f);
  const release = gate.release;
  const blocked = new SessionRuntime({
    ...f.configuration,
    operationTimeoutMs: 40,
  });
  try {
    await gate.install();
    await assert.rejects(f.create("a", blocked), hasCode("timeout"));
    assert.deepEqual(blocked.list(), []);
    const [id] = await readdir(f.sessionsDir);
    assert(id);
    await assert.rejects(blocked.open(id), hasCode("owned"));
    await assert.rejects(blocked.shutdown(), hasCode("timeout"));
    release();
    await blocked.shutdown();
    assert.deepEqual(blocked.list(), []);
    assert.deepEqual(await readdir(f.sessionsDir), []);
  } finally {
    release();
    await blocked.shutdown();
    await f.cleanup();
  }
});

test("SessionRuntime: a streaming turn remains active until explicitly cancelled", async () => {
  const f = await fixture();
  try {
    const a = await f.create("a");
    const run = f.runtime.start(a.id, "wait for Stop");
    await eventually(() => f.provider.requests.length === 1);
    assert.equal(f.runtime.session(a.id).status, "running");
    await f.runtime.cancel(a.id);
    assert.deepEqual(await run.completion, { outcome: "cancelled", by: "person" });
    assert.equal(f.provider.requests[0]?.aborted, true);
    assert.equal(f.runtime.session(a.id).status, "idle");
  } finally {
    await f.cleanup();
  }
});

for (const action of ["cancel", "stop", "shutdown"] as const) {
  test(`SessionRuntime: ${action} during initial input preflight dispatches no provider or tool`, async () => {
    const f = await fixture();
    try {
      f.provider.automatic = true;
      const a = await f.create("a");
      const run = f.runtime.start(a.id, "slow-input");
      await (action === "shutdown" ? f.runtime.shutdown() : f.runtime[action](a.id));
      assert.equal((await run.completion).outcome, "cancelled");
      assert.equal(f.provider.requests.length, 0);
      if (action === "cancel") {
        assert.equal(
          sessionItems(f.runtime, a.id).some((m) => m.role === "toolResult"),
          false,
        );
        assert.equal(f.runtime.session(a.id).status, "idle");
      } else assert.equal(f.runtime.list()[0]!.status, "unloaded");
    } finally {
      await f.cleanup();
    }
  });
}

for (const kind of ["steer", "follow-up"] as const) {
  test(`SessionRuntime: delayed ${kind} settles within originating run and cannot contaminate next run`, async () => {
    const f = await fixture();
    try {
      const a = await f.create("a");
      const run = f.runtime.start(a.id, "original");
      await eventually(() => f.provider.requests.length === 1);
      const queued = f.runtime.queue(a.id, "slow-input", kind);
      await assert.rejects(f.runtime.queue(a.id, "concurrent", kind), hasCode("busy"));
      f.provider.automatic = true;
      f.provider.requests[0]!.release();
      assert.equal(await queued, "queued");
      await run.completion;
      assert.equal(f.provider.requests.length, 2);
      assert.match(JSON.stringify(f.provider.requests[1]!.context), /slow-input/);
      f.provider.automatic = false;
      assert.deepEqual(f.runtime.session(a.id).queue, {
        steering: 0,
        followUp: 0,
      });
      const next = f.runtime.start(a.id, "unrelated");
      await eventually(() => f.provider.requests.length === 3);
      assert.deepEqual(f.runtime.session(a.id).queue, { steering: 0, followUp: 0 });
      await f.runtime.queue(a.id, "valid-next-input", kind);
      f.provider.automatic = true;
      f.provider.requests[2]!.release();
      assert.equal((await next.completion).outcome, "completed");
      assert.equal(f.provider.requests.length, 4);
      assert.doesNotMatch(JSON.stringify(f.provider.requests.map((r) => r.context)), /concurrent/);
      assert.match(JSON.stringify(f.provider.requests.at(-1)!.context), /valid-next-input/);
    } finally {
      await f.cleanup();
    }
  });
}

for (const action of ["cancel", "stop", "shutdown"] as const) {
  test(`SessionRuntime: ${action} during auth preflight retains ownership until settled and dispatches nothing`, async (t) => {
    const f = await fixture();
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const entering = new Promise<void>((resolve) => {
      entered = resolve;
    });
    try {
      f.provider.automatic = true;
      const a = await f.create("a");
      const original = ModelRuntime.prototype.checkAuth;
      t.mock.method(ModelRuntime.prototype, "hasConfiguredAuth", () => false);
      t.mock.method(ModelRuntime.prototype, "checkAuth", async function (this: ModelRuntime, provider: string) {
        entered();
        await gate;
        return original.call(this, provider);
      });
      const run = f.runtime.start(a.id, "read:value.txt");
      await entering;
      const stopping = action === "shutdown" ? f.runtime.shutdown() : f.runtime[action](a.id);
      assert.equal(f.runtime.session(a.id).status, action === "cancel" ? "cancelling" : "stopping");
      await assert.rejects(f.runtime.open(a.id), hasCode("owned"));
      release();
      await stopping;
      assert.equal((await run.completion).outcome, "cancelled");
      assert.equal(f.provider.requests.length, 0);
      if (action === "cancel")
        assert.equal(
          sessionItems(f.runtime, a.id).some((m) => m.role === "toolResult"),
          false,
        );
    } finally {
      release();
      t.mock.restoreAll();
      await f.cleanup();
    }
  });
}

async function gatedInput(f: Awaited<ReturnType<typeof fixture>>) {
  let release!: () => void;
  let entered!: () => void;
  let boundary!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const entering = new Promise<void>((r) => {
    entered = r;
  });
  const settling = new Promise<void>((r) => {
    boundary = r;
  });
  const key = `pispark-test:${f.root}`;
  const globals = globalThis as unknown as Record<string, unknown>;
  globals[key] = {
    input: async () => {
      entered();
      await gate;
    },
    boundary,
  };
  await f.extension(
    "a",
    "gated-input.mjs",
    `export default pi => {
    pi.on('input', async event => {
      if (event.text === 'gated-input') {
        await globalThis[${JSON.stringify(key)}].input();
        return {action:'transform', text:'read:value.txt'};
      }
      if (event.text === 'handled-input') return {action:'handled'};
      return {action:'continue'};
    });
    pi.on('agent_end', () => globalThis[${JSON.stringify(key)}].boundary());
  }`,
  );
  return {
    release,
    entering,
    settling,
    close: () => {
      release();
      delete globals[key];
    },
  };
}

for (const kind of ["steer", "follow-up"] as const) {
  test(`SessionRuntime: ${kind} end of a model run waits for owned preparation without microtask admission gap`, async () => {
    const f = await fixture();
    const gate = await gatedInput(f);
    try {
      const a = await f.create("a");
      const run = f.runtime.start(a.id, "original");
      await eventually(() => f.provider.active === 1);
      assert.equal(await f.runtime.queue(a.id, "handled-input", kind), "handled");
      const queued = f.runtime.queue(a.id, "gated-input", kind);
      await gate.entering;
      f.provider.requests[0]!.release();
      await gate.settling;
      assert.equal(f.runtime.session(a.id).status, "running");
      assert.throws(() => f.runtime.start(a.id, "unrelated"), hasCode("busy"));
      await assert.rejects(f.runtime.queue(a.id, "concurrent", kind), hasCode("busy"));
      f.provider.automatic = true;
      gate.release();
      assert.equal(await queued, "queued");
      assert.equal((await run.completion).outcome, "completed");
      assert.equal(f.provider.requests.length, 3, "original request, queued tool call, tool result continuation");
      assert.deepEqual(f.runtime.session(a.id).queue, {
        steering: 0,
        followUp: 0,
      });
      await f.runtime.start(a.id, "next").completion;
      assert.equal(f.provider.requests.length, 4, "no stranded input consumed by next run");
    } finally {
      gate.close();
      await f.cleanup();
    }
  });
}

for (const phase of ["initial", "queued"] as const) {
  for (const action of ["cancel", "stop", "shutdown"] as const) {
    test(`SessionRuntime: stalled ${phase} input ${action} deadline retains ownership and prevents later dispatch`, async () => {
      const f = await fixture();
      const gate = await gatedInput(f);
      const runtime = new SessionRuntime({
        ...f.configuration,
        operationTimeoutMs: 200,
      });
      try {
        const a = await f.create("a", runtime);
        const run = runtime.start(a.id, phase === "initial" ? "gated-input" : "original");
        let queue: Promise<unknown> | undefined;
        if (phase === "queued") {
          await eventually(() => f.provider.active === 1);
          queue = assert.rejects(
            runtime.queue(a.id, "gated-input", "follow-up"),
            (error) => hasCode("busy")(error) || hasCode("timeout")(error),
          );
        }
        await gate.entering;
        await assert.rejects(action === "shutdown" ? runtime.shutdown() : runtime[action](a.id), hasCode("timeout"));
        await assert.rejects(runtime.open(a.id), hasCode("owned"));
        assert.equal(runtime.session(a.id).status, action === "cancel" ? "cancelling" : "stopping");
        f.provider.automatic = true;
        gate.release();
        await queue;
        await run.completion;
        await (action === "cancel" ? runtime.cancel(a.id) : runtime.shutdown());
        assert.equal(f.provider.requests.length, phase === "initial" ? 0 : 1);
      } finally {
        gate.close();
        await runtime.shutdown();
        await f.cleanup();
      }
    });
  }
}

test("SessionRuntime: cancelled auth preflight cannot dispatch native history compaction; positive compaction and later runs remain native", async (t) => {
  const f = await fixture();
  let release!: () => void;
  let entered!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  const entering = new Promise<void>((r) => {
    entered = r;
  });
  try {
    f.provider.automatic = true;
    const a = await f.create("a");
    for (let i = 0; i < 2; i++) await f.runtime.start(a.id, "history".repeat(8000)).completion;
    await f.runtime.stop(a.id);
    const native = await f.transcript(a.id);
    const entries = (await readFile(native, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    const last = entries.findLast((entry) => entry.message?.role === "assistant");
    // Past Pi's own threshold in an 8,192 window, under PiSpark's budget (5,734): Pi compacts inside the run.
    last.message.usage.input = 5000;
    last.message.usage.totalTokens = 5001;
    await writeFile(native, entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n");
    f.configuration.fixedModel = {
      id: "deterministic",
      provider: () => {
        const provider = f.provider.provider();
        return {
          ...provider,
          getModels: () => provider.getModels().map((model) => ({ ...model, contextWindow: 8192 })),
        };
      },
    };
    await f.runtime.open(a.id);
    const original = ModelRuntime.prototype.checkAuth;
    t.mock.method(ModelRuntime.prototype, "hasConfiguredAuth", () => false);
    t.mock.method(ModelRuntime.prototype, "checkAuth", async function (this: ModelRuntime, provider: string) {
      entered();
      await gate;
      return original.call(this, provider);
    });
    const before = f.provider.requests.length;
    const run = f.runtime.start(a.id, "cancel before compaction");
    await entering;
    const cancellation = f.runtime.cancel(a.id);
    release();
    await cancellation;
    assert.equal((await run.completion).outcome, "cancelled");
    assert.equal(f.provider.requests.length, before, "cancelled preflight must not dispatch the native compaction request");
    t.mock.restoreAll();
    await f.runtime.stop(a.id);
    await f.runtime.open(a.id);
    const positiveBefore = f.provider.requests.length;
    assert.equal((await f.runtime.start(a.id, "valid after cancellation").completion).outcome, "completed");
    assert(f.provider.requests.length > positiveBefore + 1, "uncancelled native compaction plus prompt dispatch");
    assert((await f.history(a.id)).some((entry) => entry.type === "compaction"));
    const peer = await f.create("b");
    assert.equal((await f.runtime.start(peer.id, "peer unaffected").completion).outcome, "completed");
  } finally {
    release();
    t.mock.restoreAll();
    await f.cleanup();
  }
});

test("SessionRuntime: first accepted title survives cancellation, queueing and reopen without history backfill or logging", async () => {
  const lines: string[] = [];
  const logger = new SafeLogger({
    sink: async (line) => {
      lines.push(line);
    },
  });
  const f = await fixture(logger);
  try {
    const session = await f.create("a");
    assert.equal(session.title, undefined);
    assert.equal(session.hasHistory, false);
    assert.throws(() => f.runtime.start(session.id, ""), hasCode("invalid-input"));
    assert.equal(f.runtime.session(session.id).title, undefined);
    const first = f.runtime.start(session.id, ["PRIVATE-TITLE first\tinput", "not the title"].join("\n"));
    await eventually(() => f.provider.active === 1);
    assert.equal(f.runtime.session(session.id).title, "PRIVATE-TITLE first input");
    assert.equal(f.runtime.list()[0]!.title, "PRIVATE-TITLE first input");
    await f.runtime.queue(session.id, "PRIVATE-QUEUED", "follow-up");
    await f.runtime.cancel(session.id);
    assert.equal((await first.completion).outcome, "cancelled");
    const second = f.runtime.start(session.id, "PRIVATE-SECOND");
    await eventually(() => f.provider.active === 1);
    await f.runtime.cancel(session.id);
    await second.completion;
    await f.runtime.stop(session.id);
    assert.equal(f.runtime.list()[0]!.title, "PRIVATE-TITLE first input");
    assert.equal((await f.runtime.open(session.id)).title, "PRIVATE-TITLE first input");
    await f.runtime.stop(session.id);
    const path = join(f.sessionsDir, session.id, "session.json");
    const metadata = JSON.parse(await readFile(path, "utf8"));
    delete metadata.title;
    await writeFile(path, JSON.stringify(metadata));
    assert.equal((await f.runtime.open(session.id)).title, undefined);
    const legacy = f.runtime.start(session.id, "PRIVATE-LEGACY");
    await eventually(() => f.provider.active === 1);
    await f.runtime.cancel(session.id);
    await legacy.completion;
    assert.equal(f.runtime.session(session.id).title, undefined, "never backfill legacy history");
  } finally {
    await f.cleanup();
    await logger.close();
  }
  assert.doesNotMatch(lines.join(""), /PRIVATE-|first input|not the title|title/i);
});

test("SessionRuntime: accepted invisible-only input keeps its fallback title after pre-dispatch cancel and later input", async () => {
  const f = await fixture();
  try {
    const session = await f.create("a");
    const first = f.runtime.start(session.id, "\u202E\u200B");
    await f.runtime.cancel(session.id);
    assert.equal((await first.completion).outcome, "cancelled");
    assert.equal(f.provider.requests.length, 0);
    // Native cancellation can persist the user and aborted response; it is not rollback.
    assert.equal(
      sessionItems(f.runtime, session.id).some((m) => m.role === "toolResult"),
      false,
    );
    assert.equal(f.runtime.session(session.id).title, "New session");
    const second = f.runtime.start(session.id, "Visible input must not rename");
    await eventually(() => f.provider.active === 1);
    await f.runtime.cancel(session.id);
    await second.completion;
    assert.equal(f.runtime.session(session.id).title, "New session");
    await f.runtime.stop(session.id);
    assert.equal((await f.runtime.open(session.id)).title, "New session");
  } finally {
    await f.cleanup();
  }
});

test("SessionRuntime: manual compaction uses Pi and refuses concurrent work", async () => {
  const f = await fixture();
  try {
    const a = await f.create("a");
    await assert.rejects(f.runtime.compact(a.id), hasCode("nothing-to-compact"));
    f.provider.automatic = true;
    for (let i = 0; i < 3; i++) await f.runtime.start(a.id, "The old conversation has useful context. ".repeat(1200)).completion;
    const requests = f.provider.requests.length;
    f.provider.automatic = false;
    const compacted = f.runtime.compact(a.id);
    await eventually(() => f.runtime.session(a.id).compacting === true);
    assert.throws(() => f.runtime.start(a.id, "busy"), hasCode("busy"));
    await assert.rejects(f.runtime.compact(a.id), hasCode("busy"));
    await eventually(() => f.provider.requests.length === requests + 1);
    f.provider.automatic = true;
    f.provider.requests.at(-1)!.release();
    await compacted;
    assert.ok((await f.history(a.id)).some((entry) => entry.type === "compaction"));
  } finally {
    await f.cleanup();
  }
});

test("SessionRuntime: manual compaction waits for a turn when every slot is taken and Stop ends the wait", async () => {
  const f = await fixture();
  try {
    const a = await f.create("a");
    const b = await f.create("b");
    f.provider.automatic = true;
    for (let i = 0; i < 3; i++) await f.runtime.start(a.id, "The old conversation has useful context. ".repeat(1200)).completion;
    f.runtime.updateSettings({ maxRunning: 1 });
    f.provider.automatic = false;
    const busy = f.runtime.start(b.id, "hold the only slot").completion;
    await eventually(() => f.provider.active === 1);
    const requests = f.provider.requests.length;

    // Waiting, not refused: it shows as compacting and asks the model nothing yet; Stop ends the wait.
    const waiting = f.runtime.compact(a.id);
    await eventually(() => f.runtime.session(a.id).compacting === true);
    assert.equal(f.provider.requests.length, requests);
    await f.runtime.cancel(a.id);
    await assert.rejects(waiting, hasCode("compaction-cancelled"));
    assert.notEqual(f.runtime.session(a.id).compacting, true);

    // Asked again, it runs once the slot is free.
    const compacted = f.runtime.compact(a.id);
    f.provider.automatic = true;
    f.provider.requests.at(-1)!.release();
    await busy;
    await compacted;
    assert.ok((await f.history(a.id)).some((entry) => entry.type === "compaction"));
  } finally {
    await f.cleanup();
  }
});

test("SessionRuntime: a person's words on what to keep go to Pi's summary, and keeping less still compacts", async () => {
  const f = await fixture();
  try {
    const a = await f.create("a");
    f.provider.automatic = true;
    for (let i = 0; i < 3; i++) await f.runtime.start(a.id, "The old conversation has useful context. ".repeat(1200)).completion;
    const requests = f.provider.requests.length;
    await f.runtime.compact(a.id, { keep: "less", focus: "the port number we chose" });
    const summary = f.provider.requests.slice(requests).map((request) => JSON.stringify(request.context.messages));
    assert.ok(summary.some((text) => text.includes("The user asked that the summary keep: the port number we chose")));
    assert.ok((await f.history(a.id)).some((entry) => entry.type === "compaction"));
  } finally {
    await f.cleanup();
  }
});

test("compact and clear commands: a keep choice and a bounded focus; clear takes nothing more", () => {
  const ids = { commandId: "00000000-0000-4000-8000-000000000001", sessionId: "00000000-0000-4000-8000-000000000002" };
  assert.ok(validCommand({ ...ids, type: "compact" }));
  assert.ok(validCommand({ ...ids, type: "compact", keep: "less", focus: "the port" }));
  assert.ok(validCommand({ ...ids, type: "clear" }));
  assert.throws(() => validCommand({ ...ids, type: "compact", keep: "none" }), RuntimeError);
  assert.throws(() => validCommand({ ...ids, type: "compact", focus: "x".repeat(2001) }), RuntimeError);
  assert.throws(() => validCommand({ ...ids, type: "clear", focus: "x" }), RuntimeError);
});

test("keepingLess: one compaction keeps only Pi's default, and the session's own amount comes back", () => {
  const model = { provider: "openai-codex", id: "gpt-5.6-luna" };
  const settings = SettingsManager.inMemory({
    compaction: { modelOverrides: { "openai-codex/gpt-5.6-luna": { keepRecentTokens: 54_400 } } },
  });
  const putBack = keepingLess(settings, model);
  assert.equal(settings.getCompactionSettings(model).keepRecentTokens, 20_000);
  putBack();
  assert.equal(settings.getCompactionSettings(model).keepRecentTokens, 54_400);
  assert.equal(summaryFocus("  "), SUMMARY_FOCUS);
  assert.ok(summaryFocus("the API decisions").endsWith("The user asked that the summary keep: the API decisions"));
});

test("SessionRuntime: clearing starts a new session with the same folder, agent, model and thinking; the old one stays", async () => {
  const f = await fixture();
  try {
    const a = await f.create("a");
    f.provider.automatic = true;
    await f.runtime.start(a.id, "remember this").completion;
    const fresh = await f.runtime.clear(a.id);
    assert.notEqual(fresh, a.id);
    const was = f.runtime.session(a.id);
    const now = f.runtime.session(fresh);
    assert.equal(now.folder, was.folder);
    assert.equal(now.agent.id, "a");
    assert.deepEqual(now.model, was.model);
    assert.equal(now.thinking?.level, was.thinking?.level);
    assert.ok(!now.hasHistory, "no conversation");
    assert.ok(
      (await f.history(a.id)).some((entry) => entry.type === "message"),
      "the old one keeps its conversation",
    );
  } finally {
    await f.cleanup();
  }
});

test("contextBudget: 200k at most, or 70% of the window, or of the input tokens where the price rises", () => {
  const rates = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
  assert.equal(contextBudget(1_000_000), 200_000);
  assert.equal(contextBudget(272_000), 190_400);
  assert.equal(contextBudget(128_000, rates), 89_600);
  assert.equal(contextBudget(1_050_000, { ...rates, tiers: [{ ...rates, inputTokensAbove: 272_000 }] }), 190_400);
  assert.equal(contextBudget(200_000, { ...rates, tiers: [{ ...rates, inputTokensAbove: 272_000 }] }), 140_000);
});

test("keepRecentTokens and reserveTokens: 40k kept (half the budget in a small window); Pi compacts mid-run past 400k, or where the window or its price ends", () => {
  assert.equal(keepRecentTokens(1_000_000), 40_000);
  assert.equal(keepRecentTokens(128_000), 40_000);
  assert.equal(keepRecentTokens(32_000), 11_200);
  assert.equal(reserveTokens(1_000_000), 600_000, "Pi compacts in a run at 400k");
  assert.equal(reserveTokens(272_000), 16_384, "Pi's own reserve in a window under the limit");
  const rates = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
  const tiered = { ...rates, tiers: [{ ...rates, inputTokensAbove: 272_000 }] };
  assert.equal(1_050_000 - reserveTokens(1_050_000, tiered), 272_000, "never into the higher price");
  const model = (provider: string, id: string, contextWindow: number) => ({ provider, id, contextWindow }) as never;
  assert.deepEqual(compactionOverrides([model("anthropic", "claude-opus-5-5", 1_000_000), model("local", "small", 32_000)]), {
    "anthropic/claude-opus-5-5": { keepRecentTokens: 40_000, reserveTokens: 600_000 },
    "local/small": { keepRecentTokens: 11_200, reserveTokens: 16_384 },
  });
});

test("SessionRuntime: a context past its budget is compacted before the person's next message, which waits; a stop sends nothing", async () => {
  const f = await fixture();
  try {
    const a = await f.create("a");
    f.provider.automatic = true;
    for (let i = 0; i < 3; i++) await f.runtime.start(a.id, "The old conversation has useful context. ".repeat(1200)).completion;
    // The fixture's window is 100k: the budget is 70k, Pi's own threshold 83,616.
    f.provider.inputTokens = 69_000;
    await f.runtime.start(a.id, "under budget").completion;
    let requests = f.provider.requests.length;
    await f.runtime.start(a.id, "still under").completion;
    assert.equal(f.provider.requests.length, requests + 1, "no summary below the budget");
    assert.ok(!(await f.history(a.id)).some((entry) => entry.type === "compaction"));

    f.provider.inputTokens = 75_000;
    await f.runtime.start(a.id, "over budget now").completion;
    f.provider.automatic = false;
    requests = f.provider.requests.length;
    const stopped = f.runtime.start(a.id, "never sent");
    await eventually(() => f.runtime.session(a.id).compacting === true);
    assert.equal(f.runtime.session(a.id).queuedText, "never sent");
    await eventually(() => f.provider.requests.length > requests);
    await f.runtime.cancel(a.id);
    assert.equal((await stopped.completion).outcome, "cancelled");
    const sentText = (from: number, text: string) =>
      f.provider.requests
        .slice(from)
        .some((r) => JSON.stringify(r.context.messages.filter((m) => m.role === "user")).includes(text) && !isSummary(r));
    const isSummary = (r: (typeof f.provider.requests)[number]) =>
      JSON.stringify(r.context.messages[0]).includes("context summarization assistant");
    assert.ok(f.provider.requests.slice(requests).every(isSummary), "the message is not sent after a stop");
    assert.ok(!sentText(requests, "never sent"));
    assert.equal(f.runtime.session(a.id).queuedText, undefined);

    requests = f.provider.requests.length;
    const sent = f.runtime.start(a.id, "after the summary");
    await eventually(() => f.runtime.session(a.id).compacting === true);
    await eventually(() => f.provider.requests.length > requests);
    f.provider.inputTokens = 1;
    f.provider.automatic = true;
    for (const r of f.provider.requests.slice(requests)) r.release();
    assert.equal((await sent.completion).outcome, "completed");
    const after = f.provider.requests.slice(requests);
    assert.ok(after.slice(0, -1).length > 0 && after.slice(0, -1).every(isSummary), "the summary first");
    assert.ok(
      after.slice(0, -1).every((r) => JSON.stringify(r.context.messages).includes("Additional focus: Also keep the user's requests")),
      "with PiSpark's focus",
    );
    assert.ok(!isSummary(after.at(-1)!) && sentText(f.provider.requests.length - 1, "after the summary"), "then the message");
    const history = await f.history(a.id);
    const compaction = history.findIndex((entry) => entry.type === "compaction");
    const message = history.findIndex(
      (entry) => entry.message?.role === "user" && JSON.stringify(entry.message.content).includes("after the summary"),
    );
    assert.ok(compaction >= 0 && compaction < message, "the summary comes before the message");
    assert.equal(f.runtime.session(a.id).compacting, undefined);
  } finally {
    await f.cleanup();
  }
});

test("bothEnds: a long tool result keeps its start and end in the length Pi passes on; the rest is untouched", () => {
  const result = (text: string) =>
    ({ role: "toolResult", toolCallId: "t", toolName: "bash", isError: true, content: [{ type: "text", text }] }) as never;
  const long = result(`FIRST ${"x".repeat(30_000)} Error: LAST`);
  const before = JSON.stringify(long);
  const [{ text }] = (bothEnds(long) as { content: { text: string }[] }).content as [{ text: string }];
  assert.ok(text.length <= 2_000 && text.startsWith("FIRST") && text.endsWith("Error: LAST"));
  assert.match(text, /characters left out/);
  assert.equal(JSON.stringify(long), before, "the session's own message is not changed");
  const short = result("x".repeat(2_000));
  assert.equal(bothEnds(short), short);
  const said = { role: "user", content: "y".repeat(5_000) };
  assert.equal(bothEnds(said), said);
});

test("guideSummaries: gives Pi both ends of long results, leaves a manual one to Pi, carries over the files of its last one, and lets Pi summarize when it fails", async () => {
  let handler!: (event: unknown, ctx: unknown) => Promise<unknown>;
  guideSummaries({ on: (_name: string, on: typeof handler) => (handler = on), getThinkingLevel: () => "off" } as never);
  const fileOps = { read: new Set<string>(), written: new Set<string>(), edited: new Set<string>() };
  const long = { role: "toolResult", content: [{ type: "text", text: `${"x".repeat(5_000)}LAST` }] };
  const event = {
    reason: "threshold",
    signal: new AbortController().signal,
    preparation: {
      fileOps,
      messagesToSummarize: [long],
      turnPrefixMessages: [],
      isSplitTurn: false,
      firstKeptEntryId: "k",
      tokensBefore: 1,
    },
    branchEntries: [{ type: "compaction", fromHook: true, details: { readFiles: ["a.ts"], modifiedFiles: ["b.ts"] } }],
  };
  const ctx = {
    model: { id: "m", provider: "p", maxTokens: 1000, contextWindow: 1000 },
    modelRegistry: {
      streamSimple() {
        throw new Error("unavailable");
      },
    },
  };
  assert.equal(await handler({ ...event, reason: "manual" }, { ...ctx, modelRegistry: undefined }), undefined);
  assert.match(JSON.stringify(event.preparation.messagesToSummarize), /left out.*LAST/);
  assert.equal(await handler(event, ctx), undefined);
  assert.deepEqual([[...fileOps.read], [...fileOps.edited]], [["a.ts"], ["b.ts"]]);
});

test("SessionRuntime: Pi's own compaction in a run shows as compacting, and its summary has the focus and says the size before", async () => {
  const f = await fixture();
  try {
    const a = await f.create("a");
    f.provider.automatic = true;
    for (let i = 0; i < 3; i++) await f.runtime.start(a.id, "The old conversation has useful context. ".repeat(1200)).completion;
    // Past Pi's own threshold (100k less 16,384): Pi compacts after the reply, inside the run.
    f.provider.inputTokens = 90_000;
    f.provider.automatic = false;
    const requests = f.provider.requests.length;
    const run = f.runtime.start(a.id, "one more");
    await eventually(() => f.provider.requests.length === requests + 1);
    assert.equal(f.runtime.session(a.id).compacting, undefined, "not before Pi compacts");
    f.provider.requests.at(-1)!.release();
    await eventually(() => f.runtime.session(a.id).compacting === true);
    assert.equal(f.runtime.session(a.id).status, "running");
    assert.equal(f.runtime.session(a.id).queuedText, undefined);
    f.provider.inputTokens = 1;
    f.provider.automatic = true;
    for (const r of f.provider.requests.slice(requests + 1)) r.release();
    assert.equal((await run.completion).outcome, "completed");
    assert.equal(f.runtime.session(a.id).compacting, undefined);
    const summary = sessionItems(f.runtime, a.id).find((item) => item.role === "summary");
    assert.equal(summary?.tokensBefore, 90_001);
    const asked = f.provider.requests.slice(requests + 1).map((request) => JSON.stringify(request.context.messages));
    assert.ok(asked.length > 0 && asked.every((text) => text.includes(SUMMARY_FOCUS)), "asked once, with the focus");
  } finally {
    await f.cleanup();
  }
});

test("OpenAI provider allowance failures are distinct from overload, generic 429s, and aborts", () => {
  assert.equal(providerUsageLimited("openai", "The ChatGPT user has reached their Subscription Sharing usage limit."), true);
  assert.equal(providerUsageLimited("openai-codex", "Codex error: The usage limit has been reached"), true);
  assert.equal(providerUsageLimited("openai", "429: subscription_sharing_usage_limit_exceeded"), true);
  assert.equal(providerUsageLimited("openai", "Our servers are currently overloaded."), false);
  assert.equal(providerUsageLimited("openai-codex", "429 Too Many Requests"), false);
  assert.equal(providerUsageLimited("openai", "Request was aborted"), false);
});
