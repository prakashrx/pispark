import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SessionRuntime } from "../src/core/runtime/session-runtime.js";
import { STATUS_ENTRY, WOKEN_ENTRY } from "../src/contract/wake-protocol.js";
import { eventually } from "./fixtures/local-provider.js";
import { testHome } from "./fixtures/home.js";
import { say, steps } from "./fixtures/verbs.js";

/**
 * An extension is code inside a session and speaks as that session: it hears what reaches the
 * session before the agent does, says the same verbs, and passes data where an agent passes
 * words.
 */
const text = (item: { parts: { type: string; text?: string }[] }) => item.parts.map((part) => part.text ?? "").join("");

async function fixture() {
  const h = await testHome("pispark-extension-verbs-");
  h.provider.automatic = true;
  const runtime = new SessionRuntime({ ...h.configuration, wakeTickMs: 0 });
  const folder = await h.folder("work");
  return {
    ...h,
    runtime,
    folder,
    idle: (id: string) => eventually(() => runtime.list().find((s) => s.id === id)?.status === "idle"),
    children: (id: string) => runtime.list().filter((session) => session.parent === id),
    cleanup: async () => {
      await runtime.shutdown();
      await h.remove();
    },
  };
}

/** Writes down everything it hears; takes a note itself and rewords a raise. */
const LISTENER = `
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { extension } from "@pispark/extension";
export default extension((pi, pispark) => {
  let cwd;
  pi.on("session_start", (_event, ctx) => { cwd = ctx.cwd; });
  pispark.self.onArrival((arrival) => {
    appendFileSync(join(cwd, "heard.jsonl"), JSON.stringify(arrival) + "\\n");
    if (arrival.word === "note") return { skip: true };
    if (arrival.word === "raise") return { send: "The child asks: " + arrival.text };
  });
});
`;

test("an extension hears whatever reaches its session first, and may take it or reword it", async () => {
  const f = await fixture();
  try {
    await f.agent("listener", { name: "Listener" }, { "extensions/listen.mjs": LISTENER });
    const parent = await f.runtime.create({ folder: f.folder, agent: "listener" });
    const brief = steps(["note", { text: "half way" }], ["raise", { text: "A or B?" }]);
    await f.runtime.start(
      parent.id,
      steps(["start_session", { brief, title: "Asker" }], ["start_process", { command: `node -e "console.log('built')"`, title: "build" }]),
    ).completion;
    const [child] = f.children(parent.id);
    assert.ok(child);
    const heard = () =>
      existsSync(join(f.folder, "heard.jsonl"))
        ? readFileSync(join(f.folder, "heard.jsonl"), "utf8")
            .trim()
            .split("\n")
            .map((line) => JSON.parse(line))
        : [];
    await eventually(() => heard().length === 3, 15_000);
    const of = (word: string, kind: string) => heard().find((each) => each.word === word && each.from.kind === kind);
    assert.deepEqual(of("note", "session"), { word: "note", from: { id: "session-1", kind: "session", title: "Asker" }, text: "half way" });
    assert.deepEqual(of("raise", "session"), {
      word: "raise",
      from: { id: "session-1", kind: "session", title: "Asker" },
      how: "raised",
      text: "A or B?",
    });
    assert.deepEqual(
      { ...of("answer", "process"), text: of("answer", "process").text.trim() },
      { word: "answer", from: { id: "process-2", kind: "process", title: "build" }, how: "exited 0", text: "built" },
    );

    await f.idle(parent.id);
    const items = f.runtime.items(parent.id, {}).items;
    // The note it took is no line; the raise it reworded is what the agent was sent.
    assert.equal(items.filter((item) => item.customType === STATUS_ENTRY).length, 0);
    assert.ok(items.some((item) => item.role === "user" && text(item).includes("The child asks: A or B?")));

    // The child's answer is heard too, with how it ended.
    await f.runtime.start(parent.id, say("send", { id: "session-1", text: "B" })).completion;
    await eventually(() => heard().some((each) => each.word === "answer" && each.from.kind === "session"), 15_000);
    assert.deepEqual(of("answer", "session").from, { id: "session-1", kind: "session", title: "Asker" });
    assert.equal(of("answer", "session").how, "finished");
  } finally {
    await f.cleanup();
  }
});

/** A reviewer that works in code: it hears its ask with the data its parent attached, answers with data, and spends no model turn. */
const REVIEWER = `
import { extension } from "@pispark/extension";
export default extension((pi, pispark) => {
  pispark.self.onArrival((arrival) => {
    if (arrival.word !== "ask") return;
    const subject = arrival.data.subject;
    pispark.self.setResult({ reviewed: subject, askedBy: arrival.from.title, verdict: Array.isArray(subject) ? "both read" : "fine", self: pispark.self.info().session });
    return { skip: true };
  });
});
`;
/** A pipeline in code, in one session: two reviewers side by side, then a third with what they found. */
const PIPELINE = `
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { extension } from "@pispark/extension";
export default extension((pi, pispark) => {
  let started = false;
  pi.on("session_start", (event, ctx) => {
    if (started || event.reason !== "new") return;
    started = true;
    setTimeout(async () => {
      const review = (title, subject) => pispark.sessions.start({ brief: "Review " + title, title, agent: "reviewer", data: { subject } });
      const a = await review("the parser", "parser");
      const b = await review("the lexer", "lexer");
      const both = await pispark.wait([a, b]);
      const found = [both.answers[a.id].data, both.answers[b.id].data];
      const c = await review("both reviews", found);
      const last = await c.wait();
      await pispark.note("The pipeline is done");
      const refused = await pispark.sessions.start({ brief: "Review nothing", agent: "nobody" }).catch((error) => ({ message: error.message, data: error.data }));
      writeFileSync(join(ctx.cwd, "pipeline.json"), JSON.stringify({ ids: [a.id, b.id, c.id], sessions: [a.session, b.session, c.session], found, final: last.answers[c.id], open: last.open, refused }));
    }, 50);
  });
});
`;

test("an extension runs a two-reviewer pipeline in code: the same verbs, data both ways, and no turn of the parent's agent", async () => {
  const f = await fixture();
  try {
    await f.agent("reviewer", { name: "Reviewer" }, { "extensions/review.mjs": REVIEWER });
    await f.agent("pipeline", { name: "Pipeline" }, { "extensions/pipeline.mjs": PIPELINE });
    const parent = await f.runtime.create({ folder: f.folder, agent: "pipeline" });
    const result = join(f.folder, "pipeline.json");
    await eventually(() => existsSync(result), 20_000);
    const done = JSON.parse(readFileSync(result, "utf8"));
    assert.deepEqual(done.ids, ["session-1", "session-2", "session-3"]);
    // Each start also gave the session's real id: the one the reviewer knows itself by.
    const [parser, lexer, both] = done.sessions;
    assert.equal(new Set(done.sessions).size, 3);
    assert.ok(!done.sessions.includes(parent.id));
    // Data went down with each ask and came back up with each answer.
    assert.deepEqual(done.found, [
      { reviewed: "parser", askedBy: "a session", verdict: "fine", self: parser },
      { reviewed: "lexer", askedBy: "a session", verdict: "fine", self: lexer },
    ]);
    assert.deepEqual(done.final.data, { reviewed: done.found, askedBy: "a session", verdict: "both read", self: both });
    assert.equal(done.final.how, "finished");
    assert.deepEqual(done.open, []);
    // A start refused over its agent throws, and says which agents there are, as data for code.
    assert.ok(done.refused.message);
    assert.ok(done.refused.data.agents.some((agent: { id: string; name: string }) => agent.id === "reviewer" && agent.name === "Reviewer"));
    // PiSpark decided no order and ran no model: the parent's agent took no turn, and neither did a reviewer's.
    assert.equal(f.provider.requests.length, 0);
    assert.equal(
      f.runtime
        .items(parent.id, {})
        .items.filter((item) => item.customType === WOKEN_ENTRY || item.role === "user" || item.role === "assistant").length,
      0,
    );
    // None of the three was kept: each was put away as it was done, and is not among what the person archived.
    await eventually(() => f.children(parent.id).length === 0);
    assert.deepEqual(f.runtime.archived(), []);
  } finally {
    await f.cleanup();
  }
});

/** Starts one conversation for the person, of its own, and writes down what it was told. */
const STARTER = `
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { extension } from "@pispark/extension";
export default extension((pi, pispark) => {
  let started = false;
  pi.on("session_start", (event, ctx) => {
    if (started || event.reason !== "new") return;
    started = true;
    setTimeout(async () => {
      const own = await pispark.sessions.startForPerson({ brief: "Ask about the story", title: "About the story" });
      const look = await pispark.self.started();
      writeFileSync(join(ctx.cwd, "started.json"), JSON.stringify({ own, look }));
    }, 50);
  });
});
`;

test("an extension starts a conversation of the person's own: listed with their sessions, never answering back", async () => {
  const f = await fixture();
  try {
    await f.agent("starter", { name: "Starter" }, { "extensions/start.mjs": STARTER });
    const parent = await f.runtime.create({ folder: f.folder, agent: "starter" });
    const result = join(f.folder, "started.json");
    await eventually(() => existsSync(result), 20_000);
    const done = JSON.parse(readFileSync(result, "utf8"));
    const id = done.own;
    const row = () => f.runtime.list().find((each) => each.id === id)!;
    // The person's own: no parent, where New session would start (here the newest folder they chose), and it says where it came from.
    assert.equal(row().parent, undefined);
    assert.deepEqual(row().from, { id: "starter", name: "Starter" });
    assert.equal(row().title, "About the story");
    assert.equal(row().folder, f.runtime.list().find((each) => each.id === parent.id)!.folder);
    assert.deepEqual(f.children(parent.id), []);
    await f.idle(id);
    // It ran its brief, and nothing came back to the session that started it.
    assert.ok(f.runtime.items(id, {}).items.some((item) => item.role === "assistant"));
    assert.equal(f.runtime.items(parent.id, {}).items.filter((item) => item.customType === WOKEN_ENTRY).length, 0);
  } finally {
    await f.cleanup();
  }
});

/** Asks with a component of its own, and keeps what it was told in a list setting. */
const ASKER = `
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { extension } from "@pispark/extension";
export default extension((pi, pispark) => {
  const came = (ctx, what) => appendFileSync(join(ctx.cwd, "came.jsonl"), JSON.stringify(what) + "\\n");
  pi.registerCommand("ask", { handler: async (_args, ctx) => {
    const answer = await pispark.ui.ask("Send it?", { data: { to: "example.com" } });
    const list = pispark.settings.list("allowed");
    if (answer === "always") list.add("example.com");
    came(ctx, { answer: answer ?? null, lines: list.lines() });
  } });
  pi.registerCommand("other", { handler: async (_args, ctx) => {
    try { pispark.settings.list("key").add("x"); } catch (error) { came(ctx, { refused: error.message }); }
  } });
});
`;

test("an extension asks through a component of its own, and adds to a list setting the person sees in Settings", async () => {
  const f = await fixture();
  try {
    await f.agent(
      "asker",
      { name: "Asker" },
      {
        "extensions/asker/index.mjs": ASKER,
        "extensions/asker/package.json": JSON.stringify({
          name: "asker",
          pi: { extensions: ["./index.mjs"] },
          pispark: { settings: { allowed: { type: "list" }, key: { type: "secret" } } },
        }),
      },
    );
    const { id } = await f.runtime.create({ folder: f.folder, agent: "asker" });
    const file = join(f.folder, "came.jsonl");
    const came = () =>
      existsSync(file)
        ? readFileSync(file, "utf8")
            .trim()
            .split("\n")
            .map((line) => JSON.parse(line))
        : [];
    const ask = async (answer: string | null) => {
      const before = came().length;
      const run = f.runtime.start(id, "/ask").completion;
      await eventually(() => f.runtime.session(id).extensions.dialogs.length === 1);
      const [dialog] = f.runtime.session(id).extensions.dialogs;
      assert.deepEqual({ ...dialog, id: "" }, { id: "", kind: "own", title: "Send it?", data: { to: "example.com" } });
      assert.equal(f.runtime.list().find((each) => each.id === id)!.question, "Send it?", "the person is told, as with any question");
      await f.runtime.answer(id, dialog!.id, answer);
      await run;
      await eventually(() => came().length > before);
    };
    await ask(null);
    await ask("always");
    await ask("once");
    await f.runtime.start(id, "/other").completion;
    await eventually(() => came().length === 4);
    assert.deepEqual(came(), [
      { answer: null, lines: [] },
      { answer: "always", lines: ["example.com"] },
      { answer: "once", lines: ["example.com"] },
      { refused: 'No extension here declares a list setting named "key".' },
    ]);
    const saved = JSON.parse(readFileSync(join(f.home, "extension-settings.json"), "utf8"));
    assert.deepEqual(saved.values, { asker: { allowed: ["example.com"] } });
  } finally {
    await f.cleanup();
  }
});
