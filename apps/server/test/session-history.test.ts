import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { appendFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SafeLogger } from "../src/core/logger.js";
import { SessionStorage, type SessionMetadata } from "../src/core/runtime/storage.js";

const id = "10000000-0000-4000-8000-000000000001";
const line = (entry: object) => JSON.stringify(entry) + "\n";
// An entry longer than the pieces a transcript is read in, with characters of several bytes.
const whole = line({ type: "session", id, version: 3 }) + line({ type: "custom", data: "é".repeat(700_000) });

function history(t: TestContext, content: string | Buffer) {
  const root = mkdtempSync(join(tmpdir(), "pispark-history-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const logged: string[] = [];
  const logger = new SafeLogger({ sink: async (each) => void logged.push((JSON.parse(each) as { event: string }).event) });
  const storage = new SessionStorage(root, logger);
  const metadata: SessionMetadata = {
    version: 2,
    id,
    cwd: root,
    agent: "default",
    createdAt: "2026-01-01T12:00:00Z",
    active: false,
    interrupted: false,
  };
  storage.write(metadata);
  const folder = storage.directory(id);
  const path = join(folder, `2026-01-01_${id}.jsonl`);
  writeFileSync(path, content);
  const saved = new Date("2026-01-02T12:00:00Z");
  utimesSync(path, saved, saved);
  const aside = () => readdirSync(folder).filter((name) => name.endsWith(".part"));
  return { storage, metadata, folder, path, saved, aside, logged };
}

for (const [what, end] of [
  ["blank bytes", Buffer.alloc(404)],
  ["half an entry", Buffer.from('{"type":"message","text":"caf\u00e9').subarray(0, -1)],
] as const)
  test(`a history that ends in ${what} is opened without it, and the end is kept beside it`, (t) => {
    const { storage, metadata, folder, path, saved, aside, logged } = history(t, Buffer.concat([Buffer.from(whole), end]));
    assert.equal(storage.validateHistory(metadata), path);
    assert.equal(readFileSync(path, "utf8"), whole);
    assert.equal(aside().length, 1);
    assert.deepEqual(readFileSync(join(folder, aside()[0]!)), end);
    assert.deepEqual(logged, ["session.repair"]);
    // Setting it aside isn't activity.
    assert.equal(statSync(path).mtimeMs, saved.getTime());
    // What is saved next follows the last whole entry, and a fresh start finds the history whole.
    appendFileSync(path, line({ type: "custom" }));
    assert.equal(storage.validateHistory(metadata), path);
    assert.equal(new SessionStorage(storage.root).validateHistory(metadata), path);
    assert.equal(readFileSync(path, "utf8"), whole + line({ type: "custom" }));
    assert.equal(aside().length, 1);
  });

test("a last entry that only lacks its newline is whole", (t) => {
  const { storage, metadata, path, aside } = history(t, whole.trimEnd());
  assert.equal(storage.validateHistory(metadata), path);
  assert.equal(readFileSync(path, "utf8"), whole.trimEnd());
  assert.deepEqual(aside(), []);
});

for (const [what, content] of [
  ["a damaged line that was finished", whole + "half\n"],
  ["a damaged line before an unfinished end", whole + "half\n{"],
  ["another session's history", line({ type: "session", id: "20000000-0000-4000-8000-000000000002", version: 3 }) + "{"],
  ["nothing but an unfinished line", '{"type":"session"'],
] as const)
  test(`${what} is refused and left as it is`, (t) => {
    const { storage, metadata, path, aside, logged } = history(t, content);
    assert.throws(() => storage.validateHistory(metadata), { code: "storage" });
    assert.equal(readFileSync(path, "utf8"), content);
    assert.deepEqual(aside(), []);
    assert.deepEqual(logged, []);
  });
