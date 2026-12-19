import assert from "node:assert/strict";
import { test } from "node:test";
import { SessionRuntime } from "../src/core/runtime/session-runtime.js";
import { KEEP_TOOL_USES } from "../src/core/runtime/clearing.js";
import { testHome } from "./fixtures/home.js";
import { sessionText } from "./fixtures/session.js";

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
type Shown = { role: string; content: { type: string; text?: string; arguments?: Record<string, unknown> }[] };

test("old tool results are cleared from what the model sees when the cache has expired; history and what is shown stay", async () => {
  const h = await testHome("pispark-clearing-");
  h.provider.automatic = true;
  // A cache that lives one second, so a pause expires it.
  h.provider.promptCache = { short: 1 };
  const runtime = new SessionRuntime(h.configuration);
  try {
    const page = "apple ".repeat(1000);
    const folder = await h.folder("shop", { "stock.txt": page });
    const session = await runtime.create({ folder });
    // One write with a long input, then more reads than are kept whole.
    const reads = KEEP_TOOL_USES + 8;
    const steps = [
      { name: "write", args: { path: "notes.txt", content: "pear ".repeat(2000) } },
      ...Array.from({ length: reads }, () => ({ name: "read", args: { path: "stock.txt" } })),
    ];
    await runtime.start(session.id, `steps:${JSON.stringify(steps)}`).completion;

    // Right away the cache is warm and the context within its budget: nothing is cleared.
    await runtime.start(session.id, "and?").completion;
    const warm = h.provider.requests.at(-1)!.context.messages as Shown[];
    assert.equal(warm.filter((m) => m.role === "toolResult" && m.content[0]?.text?.startsWith("[Cleared")).length, 0);

    await pause(1100);
    await runtime.start(session.id, "after a pause").completion;
    const seen = h.provider.requests.at(-1)!.context.messages as Shown[];
    const results = seen.filter((m) => m.role === "toolResult");
    const cleared = results.filter((m) => m.content[0]?.text?.startsWith("[Cleared to save space"));
    // The oldest reads are cleared (the write's short result isn't worth it); the newest are whole.
    assert.equal(cleared.length, reads - KEEP_TOOL_USES);
    assert.match(
      cleared[0]!.content[0]!.text!,
      /^\[Cleared to save space: the result of read \{"path":"stock\.txt"\}\. Run it again if you need it\.\]$/,
    );
    assert.ok(results.slice(-KEEP_TOOL_USES).every((m) => m.content[0]?.text?.includes("apple apple")));
    // A long tool input is cleared too; a short one (the path) stays.
    const write = seen.flatMap((m) => (m.role === "assistant" ? m.content : [])).find((block) => block.arguments?.path === "notes.txt");
    assert.deepEqual(write?.arguments, { path: "notes.txt", content: "[10000 characters cleared]" });
    // The conversation is still there, and the session shows everything as it was.
    assert.ok(seen.some((m) => m.role === "user" && JSON.stringify(m.content).includes("and?")));
    assert.match(sessionText(runtime, session.id), /pear pear/);

    // Cleared once: the next pause has nothing new to clear.
    const edits = async () => (await h.history(session.id)).filter((entry: { type: string }) => entry.type === "context_edit").length;
    const before = await edits();
    await pause(1100);
    await runtime.start(session.id, "again").completion;
    assert.equal(await edits(), before);
  } finally {
    await runtime.shutdown();
    await h.remove();
  }
});
