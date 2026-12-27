import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { asMessage, asText, problem, repliesIn, settles, type Question } from "../../../plugins/extensions/ask/answers.js";
import type { Json } from "../src/contract/stream-ops.js";
import { SessionRuntime } from "../src/core/runtime/session-runtime.js";
import { testHome } from "./fixtures/home.js";
import { eventually } from "./fixtures/local-provider.js";
import { sessionText } from "./fixtures/session.js";
import { say } from "./fixtures/verbs.js";

const size: Question = { question: "Which size?", options: [{ label: "A4" }, { label: "A3", detail: "Larger." }], pick: ["A3"] };
const headline: Question = { question: "Which headline?" };
const ask = (...questions: Question[]) => `tool:ask:${JSON.stringify({ questions })}`;

test("answers go as a numbered message; a comment alone asks back and leaves a question with options open", () => {
  const back = { chosen: [], comment: "why not A2?" };
  assert.equal(
    asMessage([
      { chosen: ["A4", "A3"], comment: "both " },
      { chosen: [], comment: " " },
      { chosen: [], comment: "Jazz" },
    ]),
    "1. A4, A3. both\n3. Jazz",
  );
  assert.equal(settles(size, back), false);
  assert.equal(settles(size, { chosen: ["A4"], comment: "" }), true);
  assert.equal(settles(headline, back), true);
  assert.equal(asText([size, headline]), "1. Which size?\n   - A4\n   - A3 (recommended): Larger.\n2. Which headline?");
});

test("questions that can't be answered as written are refused with what is wrong; replies are lines, four at most", () => {
  assert.equal(problem([size, headline, { ...headline, options: [] }]), undefined);
  assert.match(problem([{ ...headline, options: [{ label: "Only" }] }])!, /one option/);
  assert.match(problem([{ ...headline, options: [{ label: "A" }, { label: "A" }] }])!, /same label/);
  assert.match(problem([{ ...size, pick: ["A5"] }])!, /not an option/);
  assert.match(problem([{ ...size, pick: ["A4", "A3"] }])!, /takes one option/);
  assert.deepEqual(repliesIn("- Yes\n\n* No\n3\n4\n5"), ["Yes", "No", "3", "4"]);
});

test("a card ends the turn and needs the person until it is answered or dismissed, also after a restart", async () => {
  const h = await testHome("pispark-ask-");
  h.provider.automatic = true;
  let runtime = new SessionRuntime(h.configuration);
  try {
    const folder = await h.folder("work");
    await h.agent("asker", { name: "Asker", resources: { extensions: ["bundled:ask"] } });
    const { id } = await runtime.create({ folder, agent: "asker" });
    const raised = () => runtime.list().find((session) => session.id === id)?.raised;
    const keep = (data: Record<string, Json>) => runtime.call(id, "item.tool:ask", "", "keep", { call: "local-tool", ...data });

    await runtime.start(id, ask(size, headline)).completion;
    assert.equal(h.provider.requests.length, 1, "the model says nothing after the card");
    assert.equal(raised(), "2 questions: Which size?");

    // A message that isn't the answer leaves the card open: it needs the person again once the agent is done.
    await runtime.start(id, "what is A3?").completion;
    assert.equal(raised(), "2 questions: Which size?");

    await runtime.shutdown();
    runtime = new SessionRuntime(h.configuration);
    await runtime.open(id);
    await keep({ answers: [{ chosen: ["A3"], comment: "" }] });
    await runtime.start(id, "1. A3").completion;
    assert.equal(raised(), "Which headline?");

    await keep({ dismissed: true });
    assert.equal(raised(), undefined);
    await runtime.start(id, "go on").completion;
    assert.equal(raised(), undefined);

    // A picture that isn't there is the agent's to put right; no card is shown.
    await runtime.start(id, ask({ ...size, options: [{ label: "A4", image: "files/no.png" }, { label: "A3" }] })).completion;
    assert.match(sessionText(runtime, id), /There is no picture at files\/no\.png/);
    assert.equal(raised(), undefined);
  } finally {
    await runtime.shutdown();
    await h.remove();
  }
});

test("in a session another one started, the questions go to that session in words", async () => {
  const h = await testHome("pispark-ask-child-");
  h.provider.automatic = true;
  const runtime = new SessionRuntime({ ...h.configuration, wakeTickMs: 0 });
  try {
    const folder = await h.folder("work");
    await h.agent("asker", { name: "Asker", resources: { extensions: ["bundled:ask"] } });
    const { id } = await runtime.create({ folder, agent: "asker" });
    await runtime.start(id, say("start_session", { brief: ask(size), agent: "asker" })).completion;
    await eventually(() => sessionText(runtime, id).includes("A3 (recommended): Larger."));
  } finally {
    await runtime.shutdown();
    await h.remove();
  }
});

test("memory's reminder waits while a card is open, and comes with the run that finishes the work", async () => {
  const h = await testHome("pispark-ask-memory-");
  h.provider.automatic = true;
  const runtime = new SessionRuntime(h.configuration);
  try {
    const folder = await h.folder("work");
    await h.agent("asker", { name: "Asker", on: ["tool:write"], resources: { extensions: ["bundled:ask", "bundled:memory"] } });
    const { id } = await runtime.create({ folder, agent: "asker" });
    const reminders = () =>
      h.provider.requests.filter((r) => JSON.stringify(r.context.messages.at(-1)).includes("Before you finish")).length;
    const work = { name: "write", args: { path: join(folder, "a.md"), content: "a" } };
    await runtime.start(id, `steps:${JSON.stringify([work, { name: "ask", args: { questions: [size] } }])}`).completion;
    assert.equal(reminders(), 0);
    await runtime.start(id, "1. A3").completion;
    assert.equal(reminders(), 1);
  } finally {
    await runtime.shutdown();
    await h.remove();
  }
});
