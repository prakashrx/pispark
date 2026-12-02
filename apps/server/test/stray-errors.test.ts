import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { strayErrorSource } from "../src/core/stray-errors.js";

const frames = (...files: string[]) =>
  [
    "Error: This extension ctx is stale after session replacement or reload.",
    ...files.map((file, i) => `    at f${i} (${file}:${i + 1}:7)`),
  ].join("\n");
const thrown = (stack: string) => Object.assign(new Error("stale"), { stack });

test("a stray error is an extension's when a frame is in an extension's file, and names its agent", () => {
  const app = join(tmpdir(), "pispark-install", "app");
  const data = join(tmpdir(), "pispark-data");
  const folders = { app, data };
  const pi = join(app, "node_modules", "@earendil-works", "pi-coding-agent", "dist", "loader.js");
  const own = join(app, "apps", "server", "dist", "index.js");
  const appFile = join(data, "agents", "daily-brief", "extensions", "app", "index.ts");
  // The crash after publishing: Pi's loader threw, called from the app's own code.
  assert.deepEqual(strayErrorSource(thrown(frames(pi, pi, appFile, own)), folders), { file: appFile, agentId: "daily-brief" });
  // The same, written as file URLs, with `async` frames and Node's own frames between.
  const urls = [
    `    at Object.emit (${pathToFileURL(pi).href}:430:17)`,
    "    at process.processTicksAndRejections (node:internal/process/task_queues:103:5)",
    `    at async ${pathToFileURL(appFile).href}:12:3`,
  ].join("\n");
  assert.deepEqual(strayErrorSource(thrown(`Error: x\n${urls}`), folders), { file: appFile, agentId: "daily-brief" });
  // A bundled agent's extension is in the install's plugins/.
  const bundled = join(app, "plugins", "agents", "app-builder", "extensions", "app-builder", "index.ts");
  assert.deepEqual(strayErrorSource(thrown(frames(own, bundled)), folders), { file: bundled, agentId: "app-builder" });
  // An extension in a project's own folder belongs to no agent.
  const project = join(tmpdir(), "some-project", ".pi", "extensions", "x.ts");
  assert.deepEqual(strayErrorSource(thrown(frames(pi, project)), folders), { file: project });
  // A data folder inside the install (a development checkout) is still the extensions'.
  const nested = { app, data: join(app, ".pispark") };
  const nestedFile = join(app, ".pispark", "agents", "notes", "extensions", "index.ts");
  assert.deepEqual(strayErrorSource(thrown(frames(nestedFile)), nested), { file: nestedFile, agentId: "notes" });

  // PiSpark's own, Pi's own, Node's own, or no stack at all: not an extension's.
  assert.equal(strayErrorSource(thrown(frames(own, pi)), folders), undefined);
  assert.equal(strayErrorSource(thrown("Error: x\n    at new Promise (<anonymous>)\n    at node:internal/x:1:1"), folders), undefined);
  assert.equal(strayErrorSource("a string was rejected", folders), undefined);
  assert.equal(strayErrorSource(Object.assign(new Error("x"), { stack: undefined }), folders), undefined);
});

test("PiSpark keeps running after an extension's stray errors, logs them, and still stops on its own", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "pispark-stray-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const data = join(root, "data");
  const extension = join(data, "agents", "stray", "extensions", "index.mjs");
  await mkdir(join(extension, ".."), { recursive: true });
  // A timer that throws, and a promise nobody awaited: the two ways an extension's error escapes.
  await writeFile(
    extension,
    `export function start() {
  setTimeout(() => { throw new Error("thrown from a timer"); }, 0);
  Promise.reject(new Error("rejected with nobody waiting"));
}\n`,
  );
  const module = (path: string) => JSON.stringify(pathToFileURL(fileURLToPath(new URL(path, import.meta.url))).href);
  const script = `
import { catchStrayErrors } from ${module("../src/core/stray-errors.ts")};
import { SafeLogger } from ${module("../src/core/logger.ts")};
import { AppLogs } from ${module("../src/core/app-logs.ts")};
const logger = new SafeLogger({ directory: ${JSON.stringify(join(data, "logs"))} });
catchStrayErrors({ app: ${JSON.stringify(fileURLToPath(new URL("../../../", import.meta.url)))}, data: ${JSON.stringify(data)} }, logger, new AppLogs(${JSON.stringify(join(data, "logs", "apps"))}));
(await import(${JSON.stringify(pathToFileURL(extension).href)})).start();
await new Promise((resolve) => setTimeout(resolve, 300));
console.log("still running");
await logger.close();
setTimeout(() => { throw new Error("PiSpark's own"); }, 0);
`;
  const run = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    encoding: "utf8",
    timeout: 20_000,
  });
  assert.match(run.stdout, /still running/, run.stderr);
  assert.equal(run.stderr.match(/PiSpark keeps running/g)?.length, 2, run.stderr);
  assert.match(run.stderr, /thrown from a timer/);
  assert.match(run.stderr, /rejected with nobody waiting/);
  // Its own error still stops it.
  assert.equal(run.status, 1);
  assert.match(run.stderr, /PiSpark's own/);
  const logged = (await readFile(join(data, "logs", "host.jsonl"), "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.deepEqual(
    logged.map(({ event, agentId, code, error }) => ({ event, agentId, code, error })),
    [
      { event: "extension.failure", agentId: "stray", code: "extension", error: "Error" },
      { event: "extension.failure", agentId: "stray", code: "extension", error: "Error" },
    ],
  );
  // The log keeps names, never what an error said.
  assert.doesNotMatch(JSON.stringify(logged), /timer|nobody/);
  // The agent's own log says what failed, in its words, where it shows in App info.
  const own = (await readFile(join(data, "logs", "apps", "stray.jsonl"), "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.deepEqual(
    own.map(({ level, from, text }) => ({ level, from, text })).sort((a, b) => a.text.localeCompare(b.text)),
    [
      { level: "error", from: "failure", text: "Nothing caught this error, in index.mjs: rejected with nobody waiting" },
      { level: "error", from: "failure", text: "Nothing caught this error, in index.mjs: thrown from a timer" },
    ],
  );
});
