import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import type { AgentDefinition } from "../src/contract/agent-protocol.js";
import { AppLogs } from "../src/core/app-logs.js";
import { SessionRuntime } from "../src/core/runtime/session-runtime.js";
import { eventually } from "./fixtures/local-provider.js";
import { testHome } from "./fixtures/home.js";

/**
 * A trial app that writes to its log, asks to stay awake, notes when its copy closes, and has a
 * handler that fails when its agent takes a turn.
 */
const TRIAL = `
export default function (pi) {
  let host;
  pi.events.emit("pispark:api", (api) => (host = api));
  const answers = [];
  pi.on("session_start", () => {
    host.log("info", "Started", { pages: 1 });
    globalThis.trialPlace = host.place;
    host.signal.addEventListener("abort", () => (globalThis.trialClosed = (globalThis.trialClosed ?? 0) + 1));
    pi.events.emit("pispark:view", {
      point: "session.view",
      key: "home",
      title: "Home",
      component: new URL("./Home.svelte", import.meta.url),
      calls: {
        stayAwake: () =>
          new Promise((resolve) =>
            pi.events.emit("pispark:hold", { extension: "trial", hold: true, reason: "Listening for messages", reply: (answer) => (answers.push(answer.state), resolve(answer.state)) }),
          ),
        answers: () => answers,
      },
    });
  });
  pi.on("agent_start", () => {
    throw new Error("a handler broke");
  });
}
`;
const APP: AgentDefinition = { name: "Trial", home: "home", resources: { extensions: ["local:trial"] } };

async function fixture() {
  const h = await testHome("pispark-app-health-");
  h.provider.automatic = true;
  await h.agent("trial", APP, { "extensions/trial/index.ts": TRIAL, "extensions/trial/Home.svelte": "<p>Trial</p>\n" });
  const runtime = new SessionRuntime({ ...h.configuration, wakeTickMs: 0 });
  const id = await runtime.appSession("trial");
  await runtime.ensure(id);
  return {
    ...h,
    runtime,
    id,
    call: (name: string) => runtime.call(id, "session.view", "home", name),
    cleanup: async () => {
      await runtime.shutdown();
      await h.remove();
    },
  };
}

test("an app's log has what its code wrote and what failed in it, newest first, and its copy's signal ends when the copy closes", async () => {
  const f = await fixture();
  try {
    await eventually(() => f.runtime.appLog("trial").entries.length === 1);
    assert.deepEqual(
      f.runtime.appLog("trial").entries.map(({ level, text, data, from }) => ({ level, text, data, from })),
      [{ level: "info", text: "Started", data: { pages: 1 }, from: "app" }],
    );
    // It is told where this PiSpark is: its data folder, and the address once the server listens (none in a test).
    assert.deepEqual((globalThis as { trialPlace?: unknown }).trialPlace, { address: "", home: f.runtime.dataFolder });
    // A handler that throws: the session carries on, and the log says what failed.
    await f.runtime.start(f.id, "hello").completion;
    await eventually(() => f.runtime.appLog("trial").entries.some((entry) => entry.from === "failure"));
    const failed = f.runtime.appLog("trial").entries[0]!;
    assert.equal(failed.level, "error");
    assert.match(failed.text, /The trial extension failed in agent_start: .*a handler broke/);
    // How the app stands says what is in its log too.
    const stands = await f.runtime.appStanding("trial");
    assert.equal(stands.ok, true);
    assert.equal(stands.log?.[0]?.text, failed.text);
    // A reload closes this copy: what it started with the signal stops.
    const before = (globalThis as { trialClosed?: number }).trialClosed ?? 0;
    await f.runtime.reload(f.id);
    assert.equal((globalThis as { trialClosed?: number }).trialClosed, before + 1);
    assert.throws(() => f.runtime.appLog("../x"), /invalid-input/);
  } finally {
    await f.cleanup();
  }
});

test("an extension that asks to stay awake is told when the person answers, and how the app stands says it waits", async () => {
  const f = await fixture();
  try {
    assert.equal(await f.call("stayAwake"), "asked");
    assert.deepEqual((await f.runtime.appStanding("trial")).holdAsked, { extension: "trial", reason: "Listening for messages" });
    f.runtime.answerHold(f.id, true);
    assert.deepEqual(await f.call("answers"), ["asked", "held"]);
    const stands = await f.runtime.appStanding("trial");
    assert.deepEqual(stands.held, { extension: "trial", reason: "Listening for messages" });
    assert.equal(stands.holdAsked, undefined);
  } finally {
    await f.cleanup();
  }
});

test("an app's log keeps its newest lines and stays small", async () => {
  const h = await testHome("pispark-app-logs-");
  try {
    const dir = join(h.home, "logs", "apps");
    const logs = new AppLogs(dir);
    for (let n = 0; n < 400; n++) logs.write("big", { level: "info", text: `line ${n} ${"x".repeat(1000)}`, from: "app" });
    const size = readFileSync(join(dir, "big.jsonl"), "utf8").length;
    assert.ok(size <= 260 * 1024, `${size} bytes`);
    assert.match(logs.read("big", 1)[0]!.text, /^line 399 /);
    // A bad id, level or data writes nothing, or leaves the data out; a broken line is skipped.
    logs.write("../escape", { level: "info", text: "x", from: "app" });
    logs.write("small", { level: "loud" as never, text: "x", from: "app" });
    logs.write("small", { level: "warn", text: "y".repeat(5000), data: { big: "z".repeat(5000) }, from: "app" });
    await mkdir(dir, { recursive: true });
    writeFileSync(join(dir, "small.jsonl"), `${readFileSync(join(dir, "small.jsonl"), "utf8")}{"cut short`);
    const [line] = logs.read("small");
    assert.equal(line!.text.length, 2000);
    assert.equal(line!.data, undefined);
    assert.deepEqual(logs.read("nobody"), []);
  } finally {
    await h.remove();
  }
});
