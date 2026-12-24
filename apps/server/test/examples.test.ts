import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { AgentStore } from "../src/core/agents/store.js";
import { AgentError } from "../src/core/agents/format.js";
import { listAgents } from "../src/core/agents/resolve.js";
import { testHome } from "./fixtures/home.js";

async function store() {
  const h = await testHome("pispark-examples-");
  const s = new AgentStore(join(h.home, "agents"), join(h.home, "sessions"), () => "default");
  return {
    ...h,
    store: s,
    remove: async () => {
      await s.shutdown();
      await h.remove();
    },
  };
}

test("the examples PiSpark ships are listed in their order, each a valid app with an icon", async (t) => {
  const { store: s, remove } = await store();
  t.after(remove);
  const examples = s.examples();
  assert.deepEqual(
    examples.map((example) => example.id),
    ["receipts", "research-desk", "daily-brief", "board"],
  );
  for (const example of examples) {
    assert.ok(example.description, `${example.id} says what it is`);
    assert.ok(example.icon && s.exampleIcon(example.id), `${example.id} has an icon`);
    assert.equal(example.added, undefined);
  }
});

test("adding an example makes the person's own app, marked as the example it came from", async (t) => {
  const { store: s, home, remove } = await store();
  t.after(remove);
  const id = s.addExample("receipts");
  assert.equal(id, "receipts");
  const saved = JSON.parse(readFileSync(join(home, "agents", id, "agent.json"), "utf8"));
  assert.equal(saved.example, "receipts");
  assert.equal(saved.home, "month");
  assert.ok(existsSync(join(home, "agents", id, "extensions", "app", "index.ts")), "its code comes with it");
  assert.ok(existsSync(join(home, "agents", id, "icon.svg")), "and its icon");
  if (process.platform !== "win32")
    assert.equal(statSync(join(home, "agents", id)).mode & 0o777, 0o700, "private to the person, as any agent of theirs");
  // Its own: writable, unlike an agent PiSpark ships.
  assert.equal(s.bundled(id), false);
  const summary = listAgents(s).find((agent) => agent.id === id)!;
  assert.equal(summary.example, "receipts");
  assert.equal(summary.home, "month");
  assert.equal(s.examples().find((example) => example.id === "receipts")!.added, id);

  // Taken off Apps, it is offered again; adding it again makes a second copy beside the first.
  const { definition, revision } = s.read({ agent: id });
  const { home: _home, ...rest } = definition;
  s.save({ agent: id }, revision, rest);
  assert.equal(s.examples().find((example) => example.id === "receipts")!.added, undefined);
  assert.equal(s.addExample("receipts"), "receipts-2");
});

test("an example that isn't there is refused", async (t) => {
  const { store: s, remove } = await store();
  t.after(remove);
  assert.throws(
    () => s.addExample("nope"),
    (error) => error instanceof AgentError && error.code === "not-found",
  );
  assert.throws(
    () => s.addExample("../agents"),
    (error) => error instanceof AgentError && error.code === "not-found",
  );
});
