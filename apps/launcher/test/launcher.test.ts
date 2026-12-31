import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createServer as createNetServer, type AddressInfo } from "node:net";
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { Install, NAME, Release, ensureWindowless, identity, windows } from "../src/install.ts";
import { expectedSum, find, pick } from "../src/updates.ts";
import { Supervisor, openLog, trimLog, type SupervisorOptions } from "../src/supervisor.ts";
import { holderFromSs, pidFromNetstat, portHolder } from "../src/port.ts";
import { refreshService, serviceText } from "../src/desktop.ts";
import { PORT_IN_USE_EXIT } from "../../server/src/contract/host-protocol.ts";

const release = (tag: string, prerelease: boolean, names = ["linux-x64", "win-x64"]) => ({
  tag_name: `v${tag}`,
  draft: false,
  prerelease,
  html_url: `https://example.test/${tag}`,
  assets: [
    ...names.map((n) => ({ name: `pispark-${tag}-${n}.tar.gz`, browser_download_url: `https://example.test/${tag}/${n}` })),
    { name: "SHA256SUMS", browser_download_url: `https://example.test/${tag}/sums` },
  ],
});

test("an update is the newest release for the channel and platform, newer than this one and not failed here", () => {
  const list = [release("0.5.0-main.3", true), release("0.4.3", false), release("0.4.4", false, ["linux-x64"]), release("0.4.2", false)];
  const base = { os: "win" as const, arch: "x64" as const, current: "0.4.2", failed: [] as string[] };
  assert.equal(pick(list, { ...base, channel: "stable" })?.version, "0.4.3");
  assert.equal(pick(list, { ...base, channel: "latest" })?.version, "0.5.0-main.3");
  assert.equal(pick(list, { ...base, channel: "latest", failed: ["0.5.0-main.3"] })?.version, "0.4.3");
  assert.equal(pick(list, { ...base, channel: "stable", current: "0.4.3" }), undefined);
  assert.equal(pick(list, { ...base, os: "linux", channel: "stable" })?.version, "0.4.4");
  const found = pick(list, { ...base, channel: "stable" })!;
  assert.equal(found.archive.name, "pispark-0.4.3-win-x64.tar.gz");
  assert.equal(found.sums, "https://example.test/0.4.3/sums");
  // A draft, or a release without SHA256SUMS, is never offered.
  assert.equal(pick([{ ...release("0.9.0", false), draft: true }], { ...base, channel: "stable" }), undefined);
  assert.equal(
    pick([{ ...release("0.9.0", false), assets: release("0.9.0", false).assets.slice(0, 2) }], { ...base, channel: "stable" }),
    undefined,
  );
});

test("SHA256SUMS: the line for exactly this file", () => {
  const sums = `${"a".repeat(64)}  pispark-0.4.3-win-x64.tar.gz\n${"b".repeat(64)} *pispark-0.4.3-linux-x64.tar.gz\n`;
  assert.equal(expectedSum(sums, "pispark-0.4.3-win-x64.tar.gz"), "a".repeat(64));
  assert.equal(expectedSum(sums, "pispark-0.4.3-linux-x64.tar.gz"), "b".repeat(64));
  assert.equal(expectedSum(sums, "pispark-0.4.3-win-x64.tar"), undefined);
});

function fakeRelease(install: Install, version: string) {
  const dir = install.release(version);
  mkdirSync(join(dir, "node"), { recursive: true });
  writeFileSync(
    join(dir, "release.json"),
    JSON.stringify({ version, channel: "latest", launcher: 1, os: "win", arch: "x64", node: "22.23.4" }),
  );
  return Release.at(dir);
}

test("install folder: current points at a version, choices persist, old versions are pruned", (t) => {
  const root = mkdtempSync(join(tmpdir(), "pispark-install-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const install = new Install(root);
  for (const v of ["0.4.1", "0.4.2", "0.4.3-main.1", "0.4.3"]) fakeRelease(install, v);
  assert.deepEqual(install.installed(), ["0.4.1", "0.4.2", "0.4.3-main.1", "0.4.3"]);
  install.point("0.4.2");
  assert.equal(install.currentVersion(), "0.4.2");
  install.point("0.4.3");
  assert.equal(install.currentVersion(), "0.4.3");
  assert.equal(basename(realpathSync(install.current)), "0.4.3");
  // Removing the link never removes what it pointed to.
  install.point("0.4.1");
  assert.ok(existsSync(join(install.release("0.4.3"), "release.json")));
  assert.throws(() => install.point("9.9.9"), /not installed/);
  assert.equal(Install.of(Release.at(install.release("0.4.2")))?.root, root);

  assert.deepEqual(install.choices(), { channel: "stable", port: 3000, autoUpdate: false });
  install.choose({ channel: "latest", port: 3100, home: "/data", releases: "https://releases.example.test/list" });
  assert.deepEqual(install.choices(), {
    channel: "latest",
    port: 3100,
    autoUpdate: false,
    home: "/data",
    releases: "https://releases.example.test/list",
  });
  for (const releases of ["http://releases.example.test/list", "https://example.test@evil.test/list"]) {
    writeFileSync(join(root, "state.json"), JSON.stringify({ releases }));
    assert.equal(install.choices().releases, undefined);
  }
  for (const releases of ["http://127.0.0.1:1234/list", "http://localhost/list"]) {
    writeFileSync(join(root, "state.json"), JSON.stringify({ releases }));
    assert.equal(install.choices().releases, releases);
  }
  writeFileSync(join(root, "state.json"), JSON.stringify({ channel: "beta", port: 99999, autoUpdate: "yes" }));
  assert.deepEqual(install.choices(), { channel: "stable", port: 3000, autoUpdate: false });

  install.prune(["0.4.1"]);
  assert.deepEqual(install.installed(), ["0.4.1", "0.4.3-main.1", "0.4.3"]);
});

test("handover files: failed versions, a version being tried, confirmation", (t) => {
  const root = mkdtempSync(join(tmpdir(), "pispark-handover-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const install = new Install(root);
  assert.deepEqual(install.failed(), []);
  install.markFailed("0.4.3");
  install.markFailed("0.4.3");
  assert.deepEqual(install.failed(), ["0.4.3"]);
  install.startTrying("0.4.4", "0.4.2");
  assert.deepEqual(install.trying(), { version: "0.4.4", previous: "0.4.2" });
  assert.equal(readFileSync(join(root, "update", "previous"), "utf8").trim(), "0.4.2");
  install.confirm();
  assert.equal(install.trying(), undefined);
});

test("Windows: the windowless Node is the same program marked as windowed", { skip: !windows }, (t) => {
  const root = mkdtempSync(join(tmpdir(), "pispark-windowless-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const install = new Install(root);
  const r = fakeRelease(install, "0.4.2");
  // A minimal PE header: "MZ", the PE offset at 0x3c, "PE\0\0", and the subsystem field (console = 3).
  const exe = Buffer.alloc(512);
  exe.write("MZ", 0, "latin1");
  exe.writeUInt32LE(0x80, 0x3c);
  exe.write("PE\0\0", 0x80, "latin1");
  exe.writeUInt16LE(3, 0x80 + 24 + 68);
  writeFileSync(r.node, exe);
  ensureWindowless(r);
  const made = readFileSync(r.windowless);
  assert.equal(made.readUInt16LE(0x80 + 24 + 68), 2);
  assert.equal(made.length, exe.length);
  writeFileSync(r.node, Buffer.from("not a program"));
  rmSync(r.windowless);
  assert.throws(() => ensureWindowless(r), /not a Windows program/);
});

test("a specific version: found on any channel, only with this platform's archive", () => {
  const list = [release("0.5.0-main.3", true), release("0.4.3", false), release("0.4.4", false, ["linux-x64"])];
  assert.equal(find(list, "0.5.0-main.3", "win", "x64")?.version, "0.5.0-main.3");
  assert.equal(find(list, "0.4.3", "win", "x64")?.archive.name, "pispark-0.4.3-win-x64.tar.gz");
  assert.equal(find(list, "0.4.4", "win", "x64"), undefined);
  assert.equal(find(list, "0.9.9", "win", "x64"), undefined);
});

test("a kept version persists, and asking for a failed version clears its failure", (t) => {
  const root = mkdtempSync(join(tmpdir(), "pispark-kept-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const install = new Install(root);
  install.choose({ channel: "latest", kept: "0.4.2" });
  assert.equal(install.choices().kept, "0.4.2");
  install.choose({ kept: undefined });
  assert.equal(install.choices().kept, undefined);
  writeFileSync(join(root, "state.json"), JSON.stringify({ kept: "not a version" }));
  assert.equal(install.choices().kept, undefined);
  install.markFailed("0.4.3");
  install.markFailed("0.4.4");
  install.unmarkFailed("0.4.3");
  assert.deepEqual(install.failed(), ["0.4.4"]);
});

test("a version that didn't start is held back with its reason until it is tried again, across restarts", (t) => {
  const root = mkdtempSync(join(tmpdir(), "pispark-held-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const install = new Install(root);
  assert.equal(install.heldBack("0.8.0-main.76"), undefined);
  install.markFailed("0.8.0-main.77", "It stopped while starting (exit code 1). See the server log.", "2026-12-01T10:00:00.000Z");
  install.markFailed("0.8.0-main.78", "It did not answer within 60 seconds. See the server log.", "2026-12-01T19:30:12.000Z");
  // The newest one newer than what runs, with its own reason; read again as a restarted launcher would.
  assert.deepEqual(new Install(root).heldBack("0.8.0-main.76"), {
    version: "0.8.0-main.78",
    reason: "It did not answer within 60 seconds. See the server log.",
    at: "2026-12-01T19:30:12.000Z",
  });
  // Older launchers read the plain list, which keeps its shape.
  assert.deepEqual(
    readFileSync(join(root, "update", "failed"), "utf8")
      .trim()
      .split(/\r?\n/),
    ["0.8.0-main.77", "0.8.0-main.78"],
  );
  // Not newer than what runs: nothing is held back.
  assert.equal(install.heldBack("0.8.0-main.78"), undefined);
  // Tried again: no longer failed, and its reason goes; the one before it is still held back.
  install.unmarkFailed("0.8.0-main.78");
  assert.deepEqual(install.failed(), ["0.8.0-main.77"]);
  assert.equal(install.heldBack("0.8.0-main.76")?.version, "0.8.0-main.77");
  // A failure an older launcher recorded has no reason: it still says that it didn't start.
  writeFileSync(join(root, "update", "failed"), "0.8.0-main.79\n");
  assert.deepEqual(install.heldBack("0.8.0-main.76"), { version: "0.8.0-main.79", reason: "It didn’t start." });
  // A damaged reasons file is ignored, not trusted.
  writeFileSync(join(root, "update", "failed.json"), "{not json");
  assert.equal(install.heldBack("0.8.0-main.76")?.reason, "It didn’t start.");
  writeFileSync(join(root, "update", "failed.json"), JSON.stringify({ "0.8.0-main.79": { reason: 5, at: "x" } }));
  assert.equal(install.heldBack("0.8.0-main.76")?.reason, "It didn’t start.");
});

test("a named install is called apart from the main one everywhere it registers", () => {
  assert.deepEqual(identity(), { label: "PiSpark", run: "PiSpark", unit: "pispark.service", command: "pispark" });
  assert.deepEqual(identity("dev"), { label: "PiSpark (dev)", run: "PiSpark-dev", unit: "pispark-dev.service", command: "pispark-dev" });
  for (const good of ["dev", "test-2", "a"]) assert.ok(NAME.test(good), good);
  for (const bad of ["", "Dev", "-dev", "dev/x", "a".repeat(21), "dev test"]) assert.ok(!NAME.test(bad), bad);
});

test("a log past 5 MB moves to .1 while its writer keeps appending at the start", (t) => {
  const root = mkdtempSync(join(tmpdir(), "pispark-log-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "server.log");
  const log = openLog(file);
  try {
    writeSync(log, "x".repeat(5 * 1024 * 1024));
    trimLog(file);
    assert.equal(existsSync(`${file}.1`), false, "not past the limit yet");
    writeSync(log, "y");
    trimLog(file);
    assert.equal(statSync(`${file}.1`).size, 5 * 1024 * 1024 + 1);
    writeSync(log, "after");
    assert.equal(readFileSync(file, "utf8"), "after");
  } finally {
    closeSync(log);
  }
});

// A stand-in server: exits as "port in use" while `busy` exists and crashes while `crash` does; else
// answers health as `answer` says, after starting for `slowMs`. Asked while `hang` exists, it hangs (once).
const standInScript = (root: string, answer: string, slowMs: number) => `
const { existsSync, rmSync } = require("node:fs");
const file = (name) => require("node:path").join(${JSON.stringify(root)}, name);
const answer = ${JSON.stringify(answer)};
if (existsSync(file("busy"))) process.exit(${PORT_IN_USE_EXIT});
if (existsSync(file("crash"))) process.exit(1);
setTimeout(() => require("node:http").createServer((_, res) => {
  if (existsSync(file("hang"))) {
    rmSync(file("hang"));
    for (;;);
  }
  const instance = answer === "own" ? process.env.PISPARK_INSTANCE : "someone-else";
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify({ status: "ok", service: "pispark", instance }));
}).listen(Number(process.env.PORT), "127.0.0.1"), ${slowMs});
`;

async function standIn(t: TestContext, answer: "own" | "other", slowMs = 0, timing: SupervisorOptions["timing"] = {}) {
  const root = mkdtempSync(join(tmpdir(), "pispark-supervisor-"));
  const busy = join(root, "busy");
  const script = join(root, "server.cjs");
  writeFileSync(script, standInScript(root, answer, slowMs));
  const port = await freePort();
  let ready = 0;
  const trouble: string[] = [];
  const supervisor = new Supervisor({
    port,
    logFile: join(root, "server.log"),
    onMessage: () => {},
    onState: () => {},
    onReady: () => ready++,
    onTrouble: (what) => trouble.push(what),
    timing,
  });
  const release = { node: process.execPath, server: script } as unknown as Release;
  t.after(async () => {
    await supervisor.stop(2000);
    rmSync(root, { recursive: true, force: true });
  });
  return { supervisor, release, root, busy, trouble, ready: () => ready };
}

async function until(what: () => boolean, withinMs = 30_000) {
  const end = Date.now() + withinMs;
  while (!what() && Date.now() < end) await new Promise((done) => setTimeout(done, 50));
  assert.ok(what(), `not within ${withinMs} ms: ${what}`);
}

function freePort(): Promise<number> {
  return new Promise((done) => {
    const server = createNetServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => done(port));
    });
  });
}

test("a server whose port answers for another program is waited for, not counted as a crash", async (t) => {
  const { supervisor, release, busy, ready, trouble } = await standIn(t, "own");
  writeFileSync(busy, "");
  assert.equal(await supervisor.start(release, 5000), false);
  assert.equal(supervisor.portInUse, true);
  // Well past five quick crashes' worth of tries, it is still waiting rather than given up.
  await new Promise((done) => setTimeout(done, 6000));
  assert.equal(supervisor.state, "starting");
  assert.equal(trouble.length, 1, "said once, not at every try");
  rmSync(busy);
  await until(() => ready() > 0);
  assert.equal(ready(), 1);
  assert.equal(supervisor.state, "running");
  assert.equal(supervisor.portInUse, false);
});

test("an answer from another PiSpark on the port is not this server being healthy", async (t) => {
  const { supervisor, release } = await standIn(t, "other");
  assert.equal(await supervisor.start(release, 2000), false);
  assert.notEqual(supervisor.state, "running");
});

test("a server slow to start is waited for while it runs, and is running once it answers", async (t) => {
  const { supervisor, release, ready } = await standIn(t, "own", 3000);
  assert.equal(await supervisor.start(release), true);
  assert.equal(supervisor.state, "running");
  assert.equal(ready(), 1);
});

test("a start given up on in time is still watched, and becomes running when the server answers", async (t) => {
  const { supervisor, release, ready } = await standIn(t, "own", 3000);
  assert.equal(await supervisor.start(release, 500), false);
  assert.equal(supervisor.state, "starting");
  await until(() => ready() > 0);
  assert.equal(supervisor.state, "running");
  assert.equal(ready(), 1);
});

test("a server that keeps crashing is tried again later, and runs once it can", async (t) => {
  const { supervisor, release, root, ready } = await standIn(t, "own", 0, { slowRetryMs: 1000 });
  writeFileSync(join(root, "crash"), "");
  assert.equal(await supervisor.start(release), false);
  await until(() => supervisor.state === "crashed");
  rmSync(join(root, "crash"));
  await until(() => ready() === 1);
  assert.equal(supervisor.state, "running");
});

test("a running server that stops answering is ended and started again", async (t) => {
  const { supervisor, release, root, ready, trouble } = await standIn(t, "own", 0, { healthEveryMs: 100, healthTimeoutMs: 200 });
  assert.equal(await supervisor.start(release), true);
  // Healthy for well more than five checks: left alone.
  await new Promise((done) => setTimeout(done, 1500));
  assert.deepEqual(trouble, []);
  writeFileSync(join(root, "hang"), "");
  await until(() => ready() === 2);
  assert.equal(supervisor.state, "running");
  assert.match(trouble[0]!, /missed 5 health checks/);
});

test("the program holding a port is named", async (t) => {
  assert.equal(holderFromSs('LISTEN 0 511 127.0.0.1:3000 0.0.0.0:* users:(("node",pid=123,fd=23))\n'), "node (process 123)");
  assert.equal(holderFromSs("LISTEN 0 511 127.0.0.1:3000 0.0.0.0:*\n"), undefined);
  const netstat = [
    "  Proto  Local Address          Foreign Address        State           PID",
    "  TCP    127.0.0.1:3000         127.0.0.1:50111        ESTABLISHED     7",
    "  TCP    127.0.0.1:13000        0.0.0.0:0              LISTENING       8",
    "  TCP    127.0.0.1:3000         0.0.0.0:0              ABHÖREN         9",
  ].join("\r\n");
  assert.equal(pidFromNetstat(netstat, 3000), "9");
  assert.equal(pidFromNetstat(netstat, 4000), undefined);
  const server = createNetServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  assert.match(portHolder((server.address() as AddressInfo).port) ?? "", new RegExp(`process ${process.pid}\\b`));
});

test("Linux: another install's service is never rewritten", { skip: windows }, (t) => {
  const root = mkdtempSync(join(tmpdir(), "pispark-service-"));
  const before = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = root;
  t.after(() => {
    if (before === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = before;
    rmSync(root, { recursive: true, force: true });
  });
  const install = new Install(join(root, "mine"));
  assert.equal(refreshService(install), false, "no service: none is made");
  const units = join(root, "systemd", "user");
  mkdirSync(units, { recursive: true });
  const unit = join(units, "pispark.service");
  const other = serviceText(new Install(join(root, "other"))).replace("OOMPolicy=continue\n", "");
  writeFileSync(unit, other);
  assert.equal(refreshService(install), false);
  assert.equal(readFileSync(unit, "utf8"), other);
  writeFileSync(unit, serviceText(install));
  assert.equal(refreshService(install), false, "already up to date");
});
