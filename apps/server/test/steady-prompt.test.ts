import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sectionSeen } from "../src/contract/extension.js";
import { SessionRuntime } from "../src/core/runtime/session-runtime.js";
import { testHome } from "./fixtures/home.js";
import type { LocalRequest } from "./fixtures/local-provider.js";

type SystemMessage = { role: string; sections?: Record<string, string | null> };
const systems = (request: LocalRequest) => (request.context.messages as SystemMessage[]).filter((m) => m.role === "system");
/** The sections a request sent again after the session's first prompt. */
const resent = (request: LocalRequest) =>
  systems(request)
    .slice(1)
    .flatMap((m) => Object.keys(m.sections ?? {}));
/** A section as the request's model has it now. */
const current = (request: LocalRequest, name: string) =>
  sectionSeen(
    systems(request).map((message) => ({ type: "message", message })),
    name,
  );

test("sectionSeen: a section as last sent since the latest compaction, without its tags", () => {
  const sent = (text: string | null) => ({ type: "message", message: { role: "system", sections: { memory: text } } });
  assert.equal(sectionSeen([sent("<memory>\nold\n</memory>"), sent("<memory>\nnew\n</memory>")], "memory"), "new");
  assert.equal(sectionSeen([sent("<memory>\nold\n</memory>"), { type: "compaction" }], "memory"), undefined);
  assert.equal(sectionSeen([sent("<memory>\nold\n</memory>"), sent(null)], "memory"), undefined);
  assert.equal(sectionSeen([sent("<memory>\nold\n</memory>")], "skills"), undefined);
});

test("the prompt stays the same between messages and when a session opens again, until it compacts", async () => {
  const h = await testHome("pispark-steady-prompt-");
  h.provider.automatic = true;
  const runtime = new SessionRuntime(h.configuration);
  try {
    // A project agent: its sessions read its folder's AGENTS.md.
    const folder = await h.folder("shop", { "AGENTS.md": "First rules." });
    await h.agent("keeper", { name: "Keeper", folder, resources: { extensions: ["bundled:memory"] } });
    await mkdir(join(h.home, "memory"), { recursive: true });
    await writeFile(join(h.home, "memory", "you.md"), "Likes apples.\n");
    const session = await runtime.create({ agent: "keeper" });
    await runtime.start(session.id, "hello").completion;
    const first = h.provider.requests.at(-1)!;
    assert.match(current(first, "time")!, /^The server's local time now is \d{4}-\d\d-\d\d \d\d:\d\d \(UTC[+-]\d\d:\d\d\)\.$/);
    assert.doesNotMatch(current(first, "addendum")!, /local time/, "the time is not in the guidance, which stays the same");

    // The agent (or anyone) changes the project's rules and the person's memory.
    await writeFile(join(folder, "AGENTS.md"), "Second rules.");
    await writeFile(join(h.home, "memory", "you.md"), "Likes pears.\n");
    await runtime.start(session.id, "again").completion;
    assert.deepEqual(
      resent(h.provider.requests.at(-1)!).filter((name) => name !== "time"),
      [],
    );

    // Unloaded and opened again: still what it saw, so nothing is sent again.
    await runtime.stop(session.id);
    await runtime.open(session.id);
    await runtime.start(session.id, "and again").completion;
    const reopened = h.provider.requests.at(-1)!;
    assert.deepEqual(
      resent(reopened).filter((name) => name !== "time"),
      [],
    );
    assert.match(current(reopened, "project_context")!, /First rules\./);
    assert.match(current(reopened, "memory")!, /Likes apples\./);

    // Reload session reads both again.
    await runtime.reload(session.id);
    await runtime.start(session.id, "reloaded").completion;
    const reloaded = h.provider.requests.at(-1)!;
    assert.match(current(reloaded, "project_context")!, /Second rules\./);
    assert.match(current(reloaded, "memory")!, /Likes pears\./);

    // Compacted: the prompt is new anyway, and memory is read again.
    await writeFile(join(h.home, "memory", "you.md"), "Likes plums.\n");
    for (let i = 0; i < 3; i++) await runtime.start(session.id, "Some long talk. ".repeat(1200)).completion;
    assert.match(current(h.provider.requests.at(-1)!, "memory")!, /Likes pears\./);
    await runtime.compact(session.id);
    await runtime.start(session.id, "after").completion;
    assert.match(current(h.provider.requests.at(-1)!, "memory")!, /Likes plums\./);
  } finally {
    await runtime.shutdown();
    await h.remove();
  }
});
