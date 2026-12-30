import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WOKEN_ENTRY } from "../src/contract/wake-protocol.js";
import { readSaid, type Said } from "../src/core/runtime/said.js";

const at = "2026-12-30T00:00:00.000Z";
const message = (role: string, text: string) =>
  JSON.stringify({ type: "message", id: "a", parentId: null, timestamp: at, message: { role, content: [{ type: "text", text }] } });

async function all(path: string): Promise<Said[]> {
  const out: Said[] = [];
  for await (const said of readSaid(path)) out.push(said);
  return out;
}

async function read(content: string): Promise<Said[]> {
  const folder = mkdtempSync(join(tmpdir(), "pispark-said-"));
  try {
    const path = join(folder, "transcript.jsonl");
    writeFileSync(path, content);
    return await all(path);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

test("what was said is read in order; tool output, system text and broken lines are left out", async () => {
  const quoted = 'why is "message":{"role":"toolResult"} here?';
  const said = await read(
    [
      message("system", "rules"),
      message("user", quoted),
      message("toolResult", "output"),
      "{broken",
      message("assistant", "done"),
      JSON.stringify({ type: "custom_message", customType: WOKEN_ENTRY, timestamp: at, content: "wake up" }),
    ].join("\n"),
  );
  assert.deepEqual(said, [
    { who: "person", at, text: quoted },
    { who: "agent", at, text: "done" },
    { who: "message", at, text: "wake up" },
  ]);
});

test("lines longer than one read arrive whole, letters of several bytes included", async () => {
  const long = "é漢🦊".repeat(100_000);
  const said = await read(`${message("user", `x${long}`)}\n${message("toolResult", long)}\n${message("assistant", long)}\n`);
  assert.deepEqual(
    said.map((each) => each.text),
    [`x${long}`, long],
  );
});

test("a transcript that can't be read says nothing", async () => {
  assert.deepEqual(await all(join(tmpdir(), "pispark-no-such-transcript.jsonl")), []);
});
