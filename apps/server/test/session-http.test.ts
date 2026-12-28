import assert from "node:assert/strict";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { mkdir, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { request, type IncomingMessage, type ServerResponse } from "node:http";
import { livePage, observeLive } from "./fixtures/live-client.js";
import { SessionRuntime } from "../src/core/runtime/session-runtime.js";
import { SafeLogger } from "../src/core/logger.js";
import { bundledTransportPatched } from "../src/core/runtime/transport-gate.js";
import { eventually } from "./fixtures/local-provider.js";
import { selectLocal } from "./fixtures/home.js";
import { httpFixture as fixture } from "./fixtures/http-host.js";
import type { ItemsPage, PartPage } from "../src/contract/protocol.js";

/** An ordinary Pi extension whose tool returns far more than a session shows inline. */
const BIG = `
export default function (pi) {
  pi.registerTool({
    name: "big",
    label: "Big",
    description: "Returns a lot of text",
    parameters: { type: "object", properties: {} },
    async execute() {
      return { content: [{ type: "text", text: "y".repeat(200000) }], details: { rows: Array.from({ length: 3000 }, (_, i) => i) } };
    },
  });
}
`;
const observe = observeLive;

test("SessionHttp: actual concurrent SDK execution, correlated acceptance/settlement, snapshot race, disconnect/cancel/queue isolation and restart history", async (t) => {
  const f = await fixture(t);
  const a = await f.create("a");
  const b = await f.create("b");
  const stream = await observe(f.base, a);
  const runA = await f.post({ type: "start", sessionId: a, text: "alpha" });
  const runB = await f.post({ type: "start", sessionId: b, text: "beta" });
  assert.equal(runA.state, "accepted");
  await eventually(() => f.provider.active === 2);
  await eventually(() => stream.state.doc?.tail.some((item) => item.role === "assistant") === true);
  assert.equal(stream.events[0]!.type, "snapshot");
  // Operations arrive in consecutive order (the helper asserts it) and only the tail streams.
  assert(stream.events.length > 1);
  await stream.close();
  assert.equal(f.provider.active, 2);
  const reconnected = await observe(f.base, a);
  await eventually(() => reconnected.events.length > 0);
  const initial = reconnected.events[0]!;
  assert(initial.type === "snapshot");
  assert.equal(initial.doc.session.status, "running");
  assert(initial.doc.tail.some((item) => item.role === "assistant"));
  const queued = await f.settle(await f.post({ type: "follow-up", sessionId: a, text: "queued" }));
  assert.equal(queued.outcome, "queued");
  await f.settle(await f.post({ type: "cancel", sessionId: a }));
  assert.equal((await f.settle(runA)).outcome, "cancelled");
  assert.deepEqual(f.runtime.session(a).queue, { steering: 0, followUp: 0 });
  assert.equal(f.provider.active, 1);
  f.provider.requests[1]!.release();
  assert.equal((await f.settle(runB)).outcome, "completed");
  await reconnected.close();
  await f.http.shutdown();
  const reopened = new SessionRuntime(f.configuration);
  await reopened.open(b);
  assert.match(JSON.stringify(reopened.items(b, {})), /local:beta/);
  assert.equal(f.provider.requests.length, 2);
  await reopened.shutdown();
});

test("SessionHttp: strict Host/Origin/JSON/identity, explicit failures, receipts are idempotent while retained", async (t) => {
  const f = await fixture(t);
  for (const headers of [
    { Origin: "http://evil.invalid" },
    { Origin: "null" },
    { Host: "evil.invalid" },
    { "Sec-Fetch-Site": "cross-site" },
  ] as Record<string, string>[]) {
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(`${f.base}/api/catalog`, { headers }, (response) => {
        response.resume();
        resolve(response.statusCode);
      });
      req.on("error", reject);
      req.end();
    });
    assert.equal(status, 403, JSON.stringify(headers));
  }
  for (const payload of [
    {},
    {
      commandId: randomUUID(),
      type: ["start"],
      sessionId: randomUUID(),
      text: "invalid discriminator",
    },
    { commandId: randomUUID(), type: "open", sessionId: "/etc/passwd" },
    {
      commandId: randomUUID(),
      type: "create",
      folder: "/tmp",
      apiKey: "NEVER",
    },
    { commandId: randomUUID(), type: "create", folder: "/tmp", agent: "../x" },
    {
      commandId: randomUUID(),
      type: "start",
      sessionId: randomUUID(),
      text: "x".repeat(80_000),
    },
  ]) {
    const response = await fetch(`${f.base}/api/commands`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    // A body past its limit says so; everything else is plain bad input.
    assert.equal(response.status, JSON.stringify(payload).length > 72 * 1024 ? 413 : 400);
  }
  for (const contentType of ["text/plain", "application/x-www-form-urlencoded"])
    assert.equal(
      (
        await fetch(`${f.base}/api/commands`, {
          method: "POST",
          headers: { "Content-Type": contentType },
          body: "{}",
        })
      ).status,
      400,
    );
  const bad = await f.settle(await f.post({ type: "create", folder: join(f.root, "missing") }));
  assert.equal(bad.error, "folder");
  const catalog = await (await fetch(`${f.base}/api/catalog`)).json();
  assert.equal(typeof catalog.home, "string");
  assert.deepEqual(catalog.recentFolders, []);
  const command = {
    commandId: randomUUID(),
    type: "create",
    folder: f.folders.a,
  };
  const first = await f.settle(await f.post(command));
  const second = await f.settle(await f.post(command));
  assert.equal(second.sessionId, first.sessionId);
  assert.equal(f.runtime.list().length, 1);
  assert.equal((await fetch(`${f.base}/api/receipts/${randomUUID()}`)).status, 404);
  const id = first.sessionId!;
  f.provider.automatic = true;
  const failed = await f.settle(await f.post({ type: "start", sessionId: id, text: "provider-error" }));
  assert.equal(failed.outcome, "failed");
  assert.equal(failed.error, "execution");
  // The next message goes: the session starts again from its transcript after a failed reply.
  assert.equal((await f.settle(await f.post({ type: "start", sessionId: id, text: "again" }))).outcome, "completed");
});

test("SessionHttp: a quick command is answered settled in one trip; a reply is answered accepted and runs on", async (t) => {
  const f = await fixture(t);
  const created = await f.post({ type: "create", folder: f.folders.a });
  assert.equal(created.state, "settled");
  assert.equal(created.outcome, "completed");
  const renamed = await f.post({ type: "rename", sessionId: created.sessionId, title: "Quick" });
  assert.equal(renamed.state, "settled");
  const reply = await f.post({ type: "start", sessionId: created.sessionId, text: "hello" });
  assert.equal(reply.state, "accepted", "a reply never holds its answer");
  // Stopping it is quick: answered settled.
  assert.equal((await f.post({ type: "cancel", sessionId: created.sessionId })).state, "settled");
});

test("SessionHttp: a request turned away because 32 are already open is answered busy and leaves a log line", async (t) => {
  const logs: string[] = [];
  const f = await fixture(t, {}, {}, new SafeLogger({ sink: async (line) => void logs.push(line) }));
  // 32 commands whose bodies never come hold every place.
  const held = Array.from({ length: 32 }, () => {
    const req = request(`${f.base}/api/commands`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: f.base, "Content-Length": "100" },
    });
    req.on("error", () => {});
    req.flushHeaders();
    return req;
  });
  t.after(() => held.forEach((req) => req.destroy()));
  const id = randomUUID();
  const upload = () => fetch(`${f.base}/api/sessions/${id}/attachments`, { method: "POST", headers: { Origin: f.base }, body: "x" });
  // Until all 32 have reached the server, the upload is answered on its own (no such session).
  let status = 0;
  for (let tries = 0; tries < 100 && status !== 503; tries++) status = (await upload()).status;
  assert.equal(status, 503);
  const reject = () => logs.map((l) => JSON.parse(l) as Record<string, unknown>).find((l) => l.event === "http.reject");
  await eventually(() => reject() !== undefined);
  const line = reject()!;
  assert.deepEqual(
    { outcome: line.outcome, code: line.code, route: line.route },
    { outcome: "rejected", code: "limit", route: "/api/sessions/:id/attachments" },
  );
  assert(!logs.some((l) => l.includes(id)), "the session id is never logged");
});

test("SessionHttp: a page's live stream that ends leaves one log line: how long it lasted, why, and for whom", async (t) => {
  const logs: string[] = [];
  const f = await fixture(t, {}, {}, new SafeLogger({ sink: async (line) => void logs.push(line) }));
  const page = new AbortController();
  await fetch(`${f.base}/api/live`, { signal: page.signal });
  page.abort();
  const ends = () => logs.map((line) => JSON.parse(line) as Record<string, unknown>).filter((line) => line.event === "live.end");
  await eventually(() => ends().length > 0);
  const [line] = ends();
  assert.deepEqual({ code: line!.code, paired: line!.paired }, { code: "gone", paired: false });
  assert.equal(typeof line!.durationMs, "number");
  assert.equal(ends().length, 1);
});

test("SessionHttp: a loopback Host on another port is this computer (an SSH tunnel); look-alikes and cross-origin pages are not", async (t) => {
  const f = await fixture(t);
  const status = (headers: Record<string, string>, method = "GET") =>
    new Promise<number | undefined>((resolve, reject) => {
      const req = request(`${f.base}/api/catalog`, { method, headers }, (response) => {
        response.resume();
        resolve(response.statusCode);
      });
      req.on("error", reject);
      req.end();
    });
  // `ssh -L 3300:127.0.0.1:<port>`: the browser addresses 127.0.0.1:3300.
  for (const host of ["127.0.0.1:3300", "localhost:3300", "[::1]:3300", "LOCALHOST:8080", "127.0.0.1"])
    assert.equal(await status({ Host: host, Origin: `http://${host}` }), 200, host);
  assert.equal(await status({ Host: "127.0.0.1:3300" }), 200, "no Origin: a local client");
  for (const headers of [
    { Host: "127.0.0.1.evil.invalid:3300" },
    { Host: "localhost.evil.invalid" },
    { Host: "127.0.0.2:3300" },
    { Host: "127.0.0.1:3300", Origin: "http://127.0.0.1:8080" },
    { Host: "127.0.0.1:3300", Origin: "https://127.0.0.1:3300" },
    { Host: "127.0.0.1:3300", "X-Forwarded-For": "100.64.0.1" },
  ] as Record<string, string>[])
    assert.equal(await status(headers), 403, JSON.stringify(headers));
});

test("history is read from Pi's session: byte-bounded pages, cursors both ways, clipped text read in chunks", async (t) => {
  const f = await fixture(t, { "extensions/big.mjs": BIG });
  const id = await f.create("a");
  f.provider.automatic = true;
  await f.runtime.start(id, "tool:big:{}").completion;
  for (const word of ["a", "b", "c"]) await f.runtime.start(id, word).completion;
  const get = async <T>(query: string) => {
    const response = await fetch(`${f.base}/api/sessions/${id}/items${query}`);
    assert.equal(response.status, 200);
    return (await response.json()) as T;
  };
  // Newest first by cursor: each page is bounded, nothing is dropped, ids are Pi's entry ids.
  let page = await get<ItemsPage>("");
  const newest = page;
  assert(page.more && page.items.length >= 6 && page.items.length < 10, `${page.items.length} items, more=${page.more}`);
  assert(JSON.stringify(page).length < 1024 * 1024);
  const ids: string[] = [];
  for (;;) {
    ids.unshift(...page.items.map((item) => item.id!));
    if (!page.more) break;
    page = await get<ItemsPage>(`?before=${page.items[0]!.id}`);
  }
  assert.equal(ids.length, 10);
  assert.equal(new Set(ids).size, 10);
  // Forwards from any cursor reaches the same end.
  let forward: string[] = [];
  let after = ids[0]!;
  for (;;) {
    const next = await get<ItemsPage>(`?after=${after}`);
    forward.push(...next.items.map((item) => item.id!));
    if (!next.more) break;
    after = next.items.at(-1)!.id!;
  }
  assert.deepEqual(forward, ids.slice(1));
  assert.equal(newest.head, f.runtime.items(id, { limit: 1 }).head);
  // An overlong part arrives clipped with its full size, and is read whole in chunks.
  const result = (await get<ItemsPage>(`?after=${ids[1]}&limit=1`)).items[0]!;
  assert.equal(result.role, "toolResult");
  const part = result.parts[0]!;
  assert(part.type === "text" && part.size === 200_000 && part.text.length === 128 * 1024);
  // Pi's structured details are bounded, not dropped.
  assert.deepEqual(Object.keys(result.details as object), ["rows"]);
  assert.equal((result.details as { rows: unknown[] }).rows.length, 256);
  let complete = "";
  for (let offset: number | undefined = 0; offset !== undefined;) {
    const chunk: PartPage = await (await fetch(`${f.base}/api/sessions/${id}/items/${result.id}/parts/0?offset=${offset}`)).json();
    assert(chunk.text.length <= 64 * 1024);
    complete += chunk.text;
    offset = chunk.next;
  }
  assert.equal(complete.length, part.size);
  assert.equal(complete, "y".repeat(200_000));
  // Bad input is refused, not guessed at.
  for (const query of ["?before=a&after=b", "?limit=abc", "?other=1"])
    assert.equal((await fetch(`${f.base}/api/sessions/${id}/items${query}`)).status, 400, query);
  assert.equal((await fetch(`${f.base}/api/sessions/${id}/items?before=missing`)).status, 404);
  assert.equal((await fetch(`${f.base}/api/sessions/${id}/items/${result.id}/parts/0?x=1`)).status, 400);
});

test("a bad metadata record is counted, a rejected new session is never published, and sending loads an unloaded session", async (t) => {
  const f = await fixture(t);
  const rejected = new SessionRuntime({
    ...f.configuration,
    fixedModel: { ...f.configuration.fixedModel!, id: "missing" },
  });
  await assert.rejects(rejected.create({ folder: f.folders.a }));
  await rejected.shutdown();
  const id = await f.create("a");
  const damaged = join(f.home, "sessions", randomUUID());
  await mkdir(damaged);
  await writeFile(join(damaged, "session.json"), "{");
  const list = await (await fetch(f.base + "/api/sessions")).json();
  assert.equal(list.unreadable, 1);
  assert.deepEqual(
    list.sessions.map((s: { id: string }) => s.id),
    [id],
  );
  assert.equal(f.provider.requests.length, 0);
  // A start on an unloaded session loads it first, then sends.
  await f.runtime.stop(id);
  f.provider.automatic = true;
  const sent = await f.settle(await f.post({ type: "start", sessionId: id, text: "sent after unload" }));
  assert.equal(sent.outcome, "completed");
  assert.equal(f.provider.requests.length, 1);
});

test("SessionHttp: long stream/coalescing and blocked writable cleanup", async (t) => {
  const f = await fixture(t);
  const id = await f.create("a");
  f.provider.automatic = true;
  // Deliberately non-draining socket boundary. Real SDK continues independently while one bounded frame waits.
  class Blocked extends EventEmitter {
    headersSent = false;
    destroyed = false;
    writableEnded = false;
    writes = 0;
    bytes = 0;
    text: string[] = [];
    writeHead() {
      this.headersSent = true;
    }
    write(value: string) {
      this.writes++;
      this.bytes += Buffer.byteLength(value);
      this.text.push(value);
      // The first frame (ready) goes; then the reader stops reading.
      return this.writes === 1;
    }
    destroy() {
      this.destroyed = true;
      this.emit("close");
    }
    end() {
      this.writableEnded = true;
      this.emit("close");
    }
  }
  const response = new Blocked();
  // SAFETY: only these HTTP members are used by handle/observe; this is a deliberately blocked transport fixture.
  const requestFixture = {
    url: `/api/live`,
    method: "GET",
    headers: { host: "127.0.0.1:1234" },
    socket: { localAddress: "127.0.0.1", localPort: 1234 },
  } as unknown as IncomingMessage;
  // SAFETY: fixture implements the writable/event surface used by SessionHttp.
  const handling = f.http.handle(requestFixture, response as unknown as ServerResponse);
  await eventually(() => response.writes === 1);
  const stream = JSON.parse(response.text[0]!.split("data: ")[1]!).stream as string;
  const follow = await fetch(`${f.base}/api/live/${stream}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ rev: 1, sessions: [id] }),
  });
  assert.equal(follow.status, 200);
  // The snapshot is written, and waits for a reader that never reads.
  await eventually(() => response.writes === 2);
  for (let i = 0; i < 50; i++) await f.runtime.start(id, `burst${i}`).completion;
  assert.equal(response.writes, 2);
  assert(response.bytes < 256 * 1024);
  await handling;
  assert(response.destroyed);
  // Observer was released, not the runtime. Reconnect returns current finalized state.
  const reconnected = await observe(f.base, id);
  await eventually(() => reconnected.events.length > 0);
  // The snapshot is small (only what is in flight) and names the head; history is read by cursor.
  const first = reconnected.events[0]!;
  assert(first.type === "snapshot");
  assert.equal(first.doc.tail.length, 0);
  const history = f.runtime.items(id, { limit: 4 });
  assert.equal(first.head, history.head);
  assert.match(JSON.stringify(history), /local:burst49/);
  await reconnected.close();
});

test("SessionHttp: real token burst is coalesced, bounded and terminal settlement survives", async (t) => {
  const f = await fixture(t);
  const id = await f.create("a");
  const stream = await observe(f.base, id);
  const receipt = await f.post({
    type: "start",
    sessionId: id,
    text: "burst-stream",
  });
  await eventually(() => f.provider.requests.length === 1);
  const start = performance.now();
  const heap = process.memoryUsage().heapUsed;
  for (let batch = 0; batch < 20; batch++) {
    for (let n = 0; n < 500; n++) f.provider.requests[0]!.pushText("delta".repeat(10));
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  // The live text is clipped at the part limit; what streams past it is not resent.
  await eventually(() => {
    const text = stream.state.doc?.tail[0]?.parts[0];
    return text?.type === "text" && (text.size ?? 0) > 0;
  });
  const elapsed = performance.now() - start;
  assert(stream.events.length < 40, "10000 native events must not become 10000 serialized frames");
  assert(stream.events.every((event) => Buffer.byteLength(JSON.stringify(event)) < 256 * 1024));
  f.provider.requests[0]!.release();
  assert.equal((await f.settle(receipt)).outcome, "completed");
  await eventually(() => stream.state.doc?.session.status === "idle" && stream.state.committed.length >= 2);
  // Deltas: the live text crossed the wire about once, not once per frame.
  assert(stream.state.bytes < 400 * 1024, `${stream.state.bytes} bytes for a 128 KB answer`);
  console.log(
    JSON.stringify({
      probe: "10000-token-events",
      milliseconds: Math.round(elapsed),
      heapDeltaBytes: process.memoryUsage().heapUsed - heap,
      frames: stream.events.length,
      maxFrameBytes: Math.max(...stream.events.map((e) => Buffer.byteLength(JSON.stringify(e)))),
    }),
  );
  await stream.close();
});

test("SessionHttp: observer admission releases on disconnect, receipt expiry is explicitly unknown", async (t) => {
  const f = await fixture(t);
  const id = await f.create("a");
  const streams = await Promise.all(Array.from({ length: 16 }, () => observe(f.base, id)));
  // Sixteen pages at once, across every device: the next is refused until one goes.
  assert.equal((await fetch(`${f.base}/api/live`)).status, 429);
  await streams[0]!.close();
  // The server lets go of a page as soon as it sees it gone.
  for (let i = 0; i < 100; i++) {
    const probe = new AbortController();
    const answer = await fetch(`${f.base}/api/live`, { signal: probe.signal });
    probe.abort();
    if (answer.status === 200) break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  await new Promise((resolve) => setTimeout(resolve, 50));
  const replacement = await observe(f.base, id);
  await replacement.close();
  await Promise.all(streams.slice(1).map((stream) => stream.close()));
  const receipt = await f.settle(await f.post({ type: "cancel", sessionId: id }));
  const now = Date.now;
  Date.now = () => now() + 601_000;
  try {
    assert.equal((await fetch(`${f.base}/api/receipts/${receipt.commandId}`)).status, 404);
  } finally {
    Date.now = now;
  }
});

test("bundledTransportPatched: numeric patched branches and unknown/prerelease fail closed", () => {
  for (const version of ["6.28.0", "6.29.0", "7.30.0", "8.12.1", "8.9.99", "5.99.0", "8.12.2-rc.1", undefined])
    assert.equal(bundledTransportPatched(version), false, version);
  for (const version of ["6.29.1", "6.30.0", "7.30.1", "8.12.2", "8.13.0", "9.0.0"])
    assert.equal(bundledTransportPatched(version), true, version);
});

for (const boundary of ["retained", "pending"] as const) {
  test(`SessionHttp: lifecycle remains available at ordinary ${boundary} saturation and coalesces bounded controls`, async (t) => {
    // A start may wait for its turn, so only other commands fill the pending reserve: 16 sessions, each with a pending steer.
    const f = await fixture(t, {}, boundary === "pending" ? { maxLiveSessions: 16, maxRunning: 16 } : {});
    let release!: () => void;
    if (boundary === "pending") {
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const key = `pispark-http-input:${f.root}`;
      const globals = globalThis as unknown as Record<string, unknown>;
      globals[key] = () => gate;
      const dir = join(f.home, "agents", "default", "extensions");
      await mkdir(dir, { recursive: true });
      await writeFile(
        join(dir, "pending-input.mjs"),
        `export default pi => pi.on('input', async event => { if(event.text === 'pending') await globalThis[${JSON.stringify(key)}](); return {action:'continue'}; });`,
      );
      await selectLocal(f.home, "default", [["extensions", "pending-input"]]);
      t.after(() => {
        release();
        delete globals[key];
      });
    }
    const ids: string[] = [];
    for (let i = 0; i < (boundary === "pending" ? 16 : 1); i++) ids.push(await f.create("a"));
    if (boundary === "retained") {
      for (let i = 0; i < 254; i++) await f.settle(await f.post({ type: "open", sessionId: ids[0] }));
    }
    for (const id of ids) await f.post({ type: "start", sessionId: id, text: "hold" });
    await eventually(() => f.provider.active === ids.length);
    if (boundary === "pending") {
      for (const id of ids) await f.post({ type: "steer", sessionId: id, text: "pending" });
    }
    const overflow = await fetch(`${f.base}/api/commands`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        commandId: randomUUID(),
        type: boundary === "pending" ? "steer" : "start",
        sessionId: ids[0],
        text: "overflow",
      }),
    });
    // Only commands still running fill the limit; settled ones never refuse the next.
    assert.equal(overflow.status, boundary === "pending" ? 429 : 202);
    const cancel = await f.post({ type: "cancel", sessionId: ids[0] });
    const stop = await f.post({ type: "stop", sessionId: ids.at(-1) });
    release?.();
    assert.equal((await f.settle(cancel)).outcome, "completed");
    assert.equal((await f.settle(stop)).outcome, "completed");
  });
}

test("SessionHttp: repeated pending lifecycle controls share a retained canonical receipt and reserve is bounded", async (t) => {
  const f = await fixture(t);
  const id = await f.create("a");
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const original = f.runtime.cancel.bind(f.runtime);
  let calls = 0;
  t.mock.method(f.runtime, "cancel", async (id: string) => {
    calls++;
    await gate;
    return original(id);
  });
  const first = await f.post({ type: "cancel", sessionId: id });
  for (let i = 0; i < 300; i++) {
    const repeat = await f.post({ type: "cancel", sessionId: id });
    assert.equal(repeat.commandId, first.commandId);
  }
  assert.equal(calls, 1);
  release();
  assert.equal((await f.settle(first)).outcome, "completed");
  // Finished controls never count against the limit; only those still running do.
  for (let i = 0; i < 40; i++) await f.settle(await f.post({ type: "stop", sessionId: randomUUID() }));
  let open!: () => void;
  const held = new Promise<void>((resolve) => {
    open = resolve;
  });
  t.mock.method(f.runtime, "stop", async () => held);
  const pending = await Promise.all(Array.from({ length: 16 }, () => f.post({ type: "stop", sessionId: randomUUID() })));
  const response = await fetch(`${f.base}/api/commands`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      commandId: randomUUID(),
      type: "cancel",
      sessionId: id,
    }),
  });
  assert.equal(response.status, 429);
  assert.equal(((await response.json()) as { error: string }).error, "limit");
  // Lifecycle flooding cannot consume ordinary admission or evict accepted receipts.
  await f.create("b");
  assert.equal((await fetch(`${f.base}/api/receipts/${first.commandId}`)).status, 200);
  open();
  for (const each of pending) await f.settle(each);
});

test("SessionHttp: finished commands never refuse the next", async (t) => {
  const f = await fixture(t);
  const id = await f.create("a");
  for (let i = 0; i < 300; i++) assert.equal((await f.settle(await f.post({ type: "seen", sessionId: id }))).outcome, "completed");
});

test("SessionHttp: a create command for a project agent carries no folder", async (t) => {
  const f = await fixture(t);
  await mkdir(join(f.home, "agents", "project"), { recursive: true });
  await writeFile(join(f.home, "agents", "project", "agent.json"), JSON.stringify({ name: "Project", folder: f.folders.a }));
  const made = await f.settle(await f.post({ type: "create", agent: "project" }));
  assert.equal(made.outcome, "completed");
  assert.equal(f.runtime.session(made.sessionId!).folder, await realpath(f.folders.a));
  const named = await f.settle(await f.post({ type: "create", agent: "project", folder: f.folders.b }));
  assert.equal(named.error, "invalid-input");
  // Any other agent given none starts where New session would.
  const none = await f.settle(await f.post({ type: "create" }));
  assert.equal(none.outcome, "completed");
  assert.equal(f.runtime.session(none.sessionId!).folder, f.runtime.defaultFolder());
});

test("SessionHttp: archive, restore and delete are commands; the list says how many are archived", async (t) => {
  const f = await fixture(t);
  const a = await f.create("a");
  const b = await f.create("b");
  const list = async (query = "") =>
    (await (await fetch(`${f.base}/api/sessions${query}`)).json()) as { sessions: { id: string }[]; archived: number };
  assert.equal((await f.settle(await f.post({ type: "archive", sessionId: a }))).outcome, "completed");
  assert.deepEqual(
    (await list()).sessions.map((s) => s.id),
    [b],
  );
  assert.equal((await list()).archived, 1);
  assert.deepEqual(
    (await list("?archived")).sessions.map((s) => s.id),
    [a],
  );
  // Only an archived session is deleted.
  assert.equal((await f.settle(await f.post({ type: "delete", sessionId: b }))).error, "busy");
  assert.equal((await f.settle(await f.post({ type: "restore", sessionId: a }))).outcome, "completed");
  assert.equal((await list()).archived, 0);
  await f.settle(await f.post({ type: "archive", sessionId: a }));
  assert.equal((await f.settle(await f.post({ type: "delete", sessionId: a }))).outcome, "completed");
  assert.deepEqual((await list("?archived")).sessions, []);
  assert.deepEqual(
    (await list()).sessions.map((s) => s.id),
    [b],
  );
  // No other query is accepted.
  assert.equal((await fetch(`${f.base}/api/sessions?all`)).status, 404);
});

/** Reads the workspace stream's frames as they come. */
async function workspaceStream(base: string) {
  const controller = new AbortController();
  const response = await fetch(`${base}/api/live`, { signal: controller.signal });
  assert.equal(response.headers.get("content-type"), "text/event-stream");
  const events: { type: string; areas?: string[] }[] = [];
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  void (async () => {
    let pending = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        pending += decoder.decode(value, { stream: true });
        let end: number;
        while ((end = pending.indexOf("\n\n")) >= 0) {
          const frame = pending.slice(0, end);
          pending = pending.slice(end + 2);
          events.push(JSON.parse(frame.slice(frame.indexOf("data: ") + 6)));
        }
      }
    } catch {
      /* aborted */
    }
  })();
  return { events, close: () => controller.abort() };
}

test("one page's stream carries the workspace and every session it follows", async (t) => {
  const f = await fixture(t);
  const a = await f.create("a");
  const b = await f.create("b");
  const page = await livePage(f.base);
  t.after(() => page.close());
  await page.ready();
  assert.equal((await page.follow([a, b])).status, 200);
  await eventually(() => page.sessions.get(a)?.events[0]?.type === "snapshot" && page.sessions.get(b)?.events[0]?.type === "snapshot");
  // Both reply at once; each session's operations arrive in order on the one stream (the helper checks each seq).
  f.provider.automatic = true;
  await f.settle(await f.post({ type: "start", sessionId: a, text: "alpha" }));
  await f.settle(await f.post({ type: "start", sessionId: b, text: "beta" }));
  await eventually(() => page.sessions.get(a)!.committed.length >= 2 && page.sessions.get(b)!.committed.length >= 2);
  assert.match(JSON.stringify(page.sessions.get(a)!.committed), /alpha/);
  assert.doesNotMatch(JSON.stringify(page.sessions.get(a)!.committed), /beta/);
  // And the workspace's changes come on the same stream.
  await eventually(() => page.events.some((event) => event.type === "changed" && event.areas.includes("sessions")));
});

test("a page states its whole set: a session gone from it stops, one new to it starts with a snapshot, a late set is ignored", async (t) => {
  const f = await fixture(t);
  const a = await f.create("a");
  const b = await f.create("b");
  const page = await livePage(f.base);
  t.after(() => page.close());
  assert.equal((await page.follow([a])).status, 200);
  await eventually(() => page.sessions.get(a)?.events.length === 1);
  assert.equal((await page.follow([b])).status, 200);
  await eventually(() => page.sessions.get(b)?.events[0]?.type === "snapshot");
  f.provider.automatic = true;
  await f.settle(await f.post({ type: "start", sessionId: a, text: "unseen" }));
  await f.settle(await f.post({ type: "start", sessionId: b, text: "seen" }));
  await eventually(() => page.sessions.get(b)!.committed.length >= 2);
  assert.equal(page.sessions.get(a)!.events.length, 1, "a session gone from the set sends nothing more");
  // A set stated earlier but arriving late changes nothing.
  assert.equal((await page.follow([a], { rev: 1 })).status, 200);
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(page.sessions.get(a)!.events.length, 1);
  // Stating a session again after dropping it gives it a fresh snapshot: how a page catches up on one session.
  assert.equal((await page.follow([])).status, 200);
  assert.equal((await page.follow([a, b])).status, 200);
  await eventually(() => page.sessions.get(a)!.events.length === 2 && page.sessions.get(b)!.events.at(-1)?.type === "snapshot");
  assert.equal(page.sessions.get(a)!.events[1]!.type, "snapshot");
});

test("stating a set: only for a stream that is open, in exactly its shape", async (t) => {
  const f = await fixture(t);
  const id = await f.create("a");
  const page = await livePage(f.base);
  const stream = await page.ready();
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${f.base}${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  for (const body of [
    { rev: 0, sessions: [id] },
    { rev: 1.5, sessions: [id] },
    { rev: 1, sessions: [id, id] },
    { rev: 1, sessions: ["not-a-session"] },
    { rev: 1, sessions: Array.from({ length: 17 }, () => crypto.randomUUID()) },
    { rev: 1, sessions: [id], more: true },
    { sessions: [id] },
  ])
    assert.equal((await post(`/api/live/${stream}`, body)).status, 400, JSON.stringify(body));
  // A stream nobody opened, and one that ended, are not found.
  assert.equal((await post(`/api/live/${crypto.randomUUID()}`, { rev: 1, sessions: [id] })).status, 404);
  await page.close();
  let status = 0;
  for (let i = 0; i < 100 && status !== 404; i++) {
    status = (await post(`/api/live/${stream}`, { rev: 1, sessions: [id] })).status;
    if (status !== 404) await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(status, 404);
  // A browser must say where a change comes from; another site may not.
  const other = await livePage(f.base);
  t.after(() => other.close());
  const otherStream = await other.ready();
  assert.equal((await post(`/api/live/${otherStream}`, { rev: 1, sessions: [id] }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await post(`/api/live/${otherStream}`, { rev: 1, sessions: [id] }, { "sec-fetch-site": "same-origin" })).status, 403);
  // The old address for one session's stream is gone.
  assert.equal((await fetch(`${f.base}/api/sessions/${id}/live`)).status, 404);
});

test("a session that stops while a page follows it says unloaded and leaves the set; others go on", async (t) => {
  const f = await fixture(t);
  const a = await f.create("a");
  const b = await f.create("b");
  const page = await livePage(f.base);
  t.after(() => page.close());
  await page.follow([a, b]);
  await eventually(() => page.sessions.get(a)?.events.length === 1 && page.sessions.get(b)?.events.length === 1);
  await f.runtime.stop(a);
  await eventually(() => page.sessions.get(a)!.events.at(-1)?.type === "unloaded");
  f.provider.automatic = true;
  await f.settle(await f.post({ type: "start", sessionId: b, text: "still here" }));
  await eventually(() => page.sessions.get(b)!.committed.length >= 2);
  // Opened again and stated again, it starts afresh.
  await f.runtime.open(a);
  await page.follow([a, b]);
  await eventually(() => page.sessions.get(a)!.events.at(-1)?.type === "snapshot");
});

test("the workspace stream says which areas changed, soon after a session changes, and nothing while nothing does", async (t) => {
  const f = await fixture(t);
  const stream = await workspaceStream(f.base);
  await eventually(() => stream.events[0]?.type === "ready");
  const id = await f.create("a");
  await eventually(() => stream.events.some((event) => event.type === "changed" && event.areas!.includes("sessions")));
  // A running reply is in the list with when it started; the stream says so without polling.
  f.provider.automatic = false;
  const before = stream.events.length;
  const run = await f.post({ type: "start", sessionId: id, text: "slow" });
  await eventually(() => f.provider.active === 1);
  await eventually(() => stream.events.length > before);
  const working = f.runtime.list().find((session) => session.id === id)!;
  assert.ok(working.workingSince && Date.parse(working.workingSince) <= Date.now());
  f.provider.requests.at(-1)!.release();
  await f.settle(run);
  await eventually(() => f.runtime.list().find((session) => session.id === id)!.workingSince === undefined);
  // Quiet when nothing changes.
  await new Promise((resolve) => setTimeout(resolve, 2500));
  const quiet = stream.events.length;
  await new Promise((resolve) => setTimeout(resolve, 2500));
  assert.equal(stream.events.length, quiet);
  stream.close();
});

test("notification routes: the key, subscribe with a push service only, state, presence; unread clears when seen", async (t) => {
  const f = await fixture(t);
  const post = (path: string, body: unknown) =>
    fetch(`${f.base}/api/notifications/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: f.base },
      body: JSON.stringify(body),
    });
  const endpoint = "https://fcm.googleapis.com/fcm/send/device";
  const state = await (await post("state", {})).json();
  assert.match(state.publicKey, /^[\w-]{87}$/);
  assert.equal(state.subscribed, false);
  assert.equal((await post("subscribe", { endpoint: "https://127.0.0.1/x", events: ["failed"] })).status, 400);
  assert.equal((await post("subscribe", { endpoint, events: ["nope"] })).status, 400);
  assert.equal((await post("subscribe", { endpoint, events: ["failed", "needs-you"] })).status, 200);
  assert.deepEqual(await (await post("state", { endpoint })).json(), {
    publicKey: state.publicKey,
    subscribed: true,
    events: ["failed", "needs-you"],
  });
  assert.equal((await post("presence", { page: "p1", visible: true })).status, 200);
  assert.equal((await post("presence", { page: "../x", visible: true })).status, 400);
  assert.equal((await post("unsubscribe", { endpoint })).status, 200);

  // Unread: a session that did something since it was seen; seeing it reads it, on every device.
  // It is new once its turn ends, not on every step while it works.
  const id = await f.create("a");
  const run = await f.post({ type: "start", sessionId: id, text: "hello" });
  await eventually(() => f.provider.requests.length === 1);
  f.provider.requests[0]!.pushText(" more");
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(f.runtime.list().find((s) => s.id === id)?.status, "running");
  assert.equal(f.runtime.list().find((s) => s.id === id)?.unread, undefined);
  f.provider.requests[0]!.release();
  assert.equal((await f.settle(run)).outcome, "completed");
  await eventually(() => f.runtime.list().find((s) => s.id === id)?.unread === true);
  assert.equal((await f.settle(await f.post({ type: "seen", sessionId: id }))).outcome, "completed");
  assert.equal(f.runtime.list().find((s) => s.id === id)?.unread, undefined);
});
