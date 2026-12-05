import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { createServer, request as httpRequest, type IncomingHttpHeaders, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inward, outward, startForwarder } from "../src/core/remote/forwarder.js";
import { RemoteAccess } from "../src/core/remote/remote-access.js";
import type { ServeResult, TailscaleCli } from "../src/core/remote/tailscale.js";

/** A dev server stand-in: answers with what it was asked, redirects `/go` to itself, and upgrades WebSockets. */
async function app(answer?: (path: string) => { status: number; headers?: Record<string, string>; body?: string }) {
  const seen: IncomingHttpHeaders[] = [];
  const server = createServer((request, response) => {
    seen.push(request.headers);
    if (request.url === "/go") return void response.writeHead(302, { Location: `http://127.0.0.1:${port}/landed?x=1` }).end();
    const custom = answer?.(request.url ?? "/");
    if (custom) return void response.writeHead(custom.status, custom.headers).end(custom.body ?? "");
    response
      .writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify({ host: request.headers.host, origin: request.headers.origin ?? null, cookie: request.headers.cookie ?? null }));
  });
  const upgraded = new Set<import("node:stream").Duplex>();
  server.on("upgrade", (request, socket) => {
    upgraded.add(socket);
    seen.push(request.headers);
    socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
    socket.on("data", (chunk) => socket.write(chunk));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as AddressInfo).port;
  return {
    server,
    port,
    seen,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        for (const socket of upgraded) socket.destroy();
        server.close(() => done());
      }),
  };
}

const get = (port: number, path: string, headers: Record<string, string> = {}) =>
  new Promise<{ status: number; headers: IncomingHttpHeaders; body: string }>((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, path, headers }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });

test("the forwarder speaks to the app as this computer, and points its redirects back at the person's address", async () => {
  const target = await app();
  const origin = "https://desk.tail0.ts.net:5173";
  let used = 0;
  const forwarder = await startForwarder(
    target.port,
    origin,
    (request) => request.headers["x-mine"] === "yes",
    () => used++,
  );
  try {
    const answer = await get(forwarder.port, "/page", {
      "x-mine": "yes",
      Host: "desk.tail0.ts.net:5173",
      Origin: origin,
      Cookie: `__Host-pispark-3000=${"t".repeat(43)}; app=1`,
      "Tailscale-User-Login": "me@example.com",
    });
    assert.equal(answer.status, 200);
    assert.deepEqual(JSON.parse(answer.body), {
      host: `127.0.0.1:${target.port}`,
      origin: `http://127.0.0.1:${target.port}`,
      cookie: "app=1",
    });
    assert.equal(target.seen.at(-1)!["tailscale-user-login"], undefined, "Tailscale's own headers stay out");
    const redirect = await get(forwarder.port, "/go", { "x-mine": "yes" });
    assert.equal(redirect.headers.location, `${origin}/landed?x=1`);
    assert.equal(used, 2);
    // Someone else: refused before the app hears of it.
    const before = target.seen.length;
    assert.equal((await get(forwarder.port, "/page")).status, 401);
    assert.equal(target.seen.length, before);
  } finally {
    await forwarder.close();
    await target.close();
  }
});

test("live reload's WebSocket goes through, as this computer, both ways", async () => {
  const target = await app();
  const forwarder = await startForwarder(
    target.port,
    "https://desk.tail0.ts.net:5173",
    () => true,
    () => {},
  );
  try {
    const echoed = await new Promise<string>((resolve, reject) => {
      const socket = connect(forwarder.port, "127.0.0.1", () =>
        socket.write(
          "GET /hmr HTTP/1.1\r\nHost: desk.tail0.ts.net:5173\r\nOrigin: https://desk.tail0.ts.net:5173\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
        ),
      );
      let text = "";
      socket.on("data", (chunk) => {
        text += chunk;
        if (text.includes("\r\n\r\n") && !text.includes("ping")) socket.write("ping");
        if (text.endsWith("ping")) {
          socket.destroy();
          resolve(text);
        }
      });
      socket.on("error", reject);
    });
    assert.match(echoed, /^HTTP\/1\.1 101/);
    const handshake = target.seen.at(-1)!;
    assert.equal(handshake.host, `127.0.0.1:${target.port}`);
    assert.equal(handshake.origin, `http://127.0.0.1:${target.port}`);
    assert.equal(handshake.upgrade, "websocket");
  } finally {
    await forwarder.close();
    await target.close();
  }
});

test("a stopped app says so, instead of hanging", async () => {
  const target = await app();
  const port = target.port;
  await target.close();
  const forwarder = await startForwarder(
    port,
    "https://desk.tail0.ts.net:5173",
    () => true,
    () => {},
  );
  try {
    const answer = await get(forwarder.port, "/");
    assert.equal(answer.status, 502);
    assert.match(answer.body, new RegExp(`Nothing answers on port ${port}`));
  } finally {
    await forwarder.close();
  }
});

test("headers in and out: only exact loopback addresses of the app are rewritten", () => {
  const origin = "https://desk.tail0.ts.net:5173";
  assert.equal(outward("http://127.0.0.1:5173", 5173, origin), origin);
  assert.equal(outward("http://localhost:5173/a", 5173, origin), `${origin}/a`);
  assert.equal(outward("http://127.0.0.1:51730/a", 5173, origin), "http://127.0.0.1:51730/a");
  assert.equal(outward("https://example.com/", 5173, origin), "https://example.com/");
  const headers = inward(
    { host: "x", origin: "https://elsewhere.example", referer: `${origin}/p`, connection: "keep-alive" },
    5173,
    origin,
  );
  assert.equal(headers.origin, "https://elsewhere.example", "another site's origin stays as it is");
  assert.equal(headers.referer, "http://127.0.0.1:5173/p");
  assert.equal(headers.connection, undefined);
});

class FakeTailscale implements TailscaleCli {
  served = new Map<number, string>();
  stopped: number[] = [];
  next: ServeResult = { ok: true };
  missing = false;
  async info() {
    return this.missing
      ? { state: { state: "missing" as const } }
      : { state: { state: "ready" as const, account: "me@example.com", machine: "desk" }, dnsName: "desk.tail0.ts.net" };
  }
  async serving() {
    return false;
  }
  async serve(port: number, target: string) {
    if (this.next.ok) this.served.set(port, target);
    return this.next;
  }
  async stop(port: number) {
    this.served.delete(port);
    this.stopped.push(port);
  }
}

test("opening a port: checked first, served by Tailscale to a forwarder that lets in only the owner, closed again", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "pispark-forward-"));
  const cli = new FakeTailscale();
  const access = new RemoteAccess(join(root, "remote.json"), cli);
  const target = await app();
  const pispark = await app((path) =>
    path === "/api/health" ? { status: 200, body: JSON.stringify({ status: "ok", service: "pispark" }) } : { status: 404 },
  );
  const free: Server = createServer();
  free.listen(0, "127.0.0.1");
  await once(free, "listening");
  const nothing = (free.address() as AddressInfo).port;
  free.close();
  t.after(async () => {
    await access.closeAll();
    await target.close();
    await pispark.close();
    await rm(root, { recursive: true, force: true });
  });
  await access.listening(3000);
  // What can't be opened says why, and what to do instead.
  const refused = async (port: number) => {
    const answer = await access.open(port);
    assert.equal(answer.ok, false);
    return (answer as { text: string }).text;
  };
  assert.match(await refused(3000), /PiSpark itself/);
  assert.match(await refused(nothing), new RegExp(`Nothing answers on port ${nothing}`));
  assert.match(await refused(pispark.port), /another PiSpark/);
  assert.match(await refused(443), /PiSpark's own address/);
  cli.missing = true;
  assert.match(await refused(target.port), new RegExp(`ssh -N -L ${target.port}:127\\.0\\.0\\.1:${target.port}`));
  cli.missing = false;
  cli.next = { ok: false, error: "Access denied: serve config denied" };
  assert.match(await refused(target.port), /sudo tailscale set --operator=\$USER/);
  cli.next = { ok: true };

  // Opened: Tailscale serves the port to the forwarder; asking again answers with the same.
  const opened = await access.open(target.port, "session-1");
  assert(opened.ok);
  assert.equal(opened.port.address, `https://desk.tail0.ts.net:${target.port}`);
  assert.equal(opened.port.session, "session-1");
  const forwarded = Number(new URL(cli.served.get(target.port)!).port);
  assert((await access.open(target.port)).ok && ((await access.open(target.port)) as { already: boolean }).already);
  const status = await access.status(3000, "http://127.0.0.1:3000");
  assert.deepEqual(
    status.forwards.map((f) => f.port),
    [target.port],
  );
  // The owner on the tailnet gets through; anyone else doesn't.
  assert.equal((await get(forwarded, "/", { "Tailscale-User-Login": "Me@Example.com" })).status, 200);
  assert.equal((await get(forwarded, "/", { "Tailscale-User-Login": "someone@example.com" })).status, 401);
  assert.equal((await get(forwarded, "/")).status, 401);

  // Closed: Tailscale stops serving it and the forwarder ends.
  assert.equal(await access.close(target.port), true);
  assert.equal(cli.served.has(target.port), false);
  await assert.rejects(get(forwarded, "/"));
  assert.equal(await access.close(target.port), false);

  // Switched off: nothing opens.
  access.devices.setForwarding(false);
  assert.match(await refused(target.port), /switched off/);
  access.devices.setForwarding(true);

  // The minute's check: a running server keeps its port; a stopped one closes it at the second check.
  const brief = await app();
  assert((await access.open(brief.port, "session-2")).ok);
  await access.sweep();
  assert.equal(access.isOpen(brief.port), true, "still listening");
  await brief.close();
  await access.sweep();
  assert.equal(access.isOpen(brief.port), true, "one miss is not enough");
  await access.sweep();
  assert.equal(access.isOpen(brief.port), false, "closed once its server stopped");
  assert.equal(cli.served.has(brief.port), false);
  // Its session archived: the ports it opened close; others stay.
  assert((await access.open(target.port, "session-3")).ok);
  await access.closeSession("session-other");
  assert.equal(access.isOpen(target.port), true);
  await access.closeSession("session-3");
  assert.equal(access.isOpen(target.port), false);

  // A restart: what Tailscale still serves for ports from before is stopped.
  assert((await access.open(target.port)).ok);
  const again = new RemoteAccess(join(root, "remote.json"), cli);
  cli.stopped = [];
  await again.listening(3000);
  assert.deepEqual(cli.stopped, [target.port]);
});
