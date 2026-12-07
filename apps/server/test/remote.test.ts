import assert from "node:assert/strict";
import { test } from "node:test";
import { once } from "node:events";
import { request as httpRequest } from "node:http";
import { connect } from "node:net";
import { mkdtemp, rm } from "node:fs/promises";
import { readFileSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { deviceName, validPairRequest, validRemoteAction } from "../src/contract/remote-protocol.js";
import { PAIRING_MS, RemoteDevices } from "../src/core/remote/devices.js";
import { RemoteAccess, addressFor } from "../src/core/remote/remote-access.js";
import type { ServeResult, TailscaleCli } from "../src/core/remote/tailscale.js";
import { SessionRuntime } from "../src/core/runtime/session-runtime.js";
import { SessionHttp } from "../src/http/session-http.js";
import { createAppServer } from "../src/http/server.js";
import { localProviderSettings } from "./fixtures/provider-settings.js";

test("remote actions and pair requests: only the known shapes pass", () => {
  assert.deepEqual(validRemoteAction({ action: "on" }), { action: "on" });
  assert.deepEqual(validRemoteAction({ action: "remove", device: "a-1" }), { action: "remove", device: "a-1" });
  assert.deepEqual(validRemoteAction({ action: "rename", device: "a-1", name: "  S21 " }), {
    action: "rename",
    device: "a-1",
    name: "S21",
  });
  assert.deepEqual(validRemoteAction({ action: "add", address: "HTTPS://Pi.Example.com/" }), {
    action: "add",
    address: "https://pi.example.com",
  });
  assert.deepEqual(validRemoteAction({ action: "check", address: "https://pi.example.com:8443" }), {
    action: "check",
    address: "https://pi.example.com:8443",
  });
  for (const bad of [
    null,
    [],
    { action: "on", x: 1 },
    { action: "remove" },
    { action: "remove", device: "../x" },
    { action: "reset" },
    { action: "rename", device: "a-1", name: "" },
    { action: "add", address: "http://pi.example.com" },
    { action: "add", address: "https://localhost" },
    { action: "add", address: "https://pi.example.com/path" },
    { action: "add", address: "https://user@pi.example.com" },
  ])
    assert.equal(validRemoteAction(bad), undefined, JSON.stringify(bad));
  assert.deepEqual(validPairRequest({ code: "012345", name: "  My   phone " }), { code: "012345", name: "My phone" });
  for (const bad of [
    { code: "12345", name: "a" },
    { code: "123456" },
    { code: "123456", name: "" },
    { code: "123456", name: "a\u0007" },
    { code: "123456", name: "x".repeat(61) },
    { code: "123456", name: "a", more: 1 },
  ])
    assert.equal(validPairRequest(bad), undefined, JSON.stringify(bad));
  assert.equal(deviceName(5), undefined);
});

test("the address: plain for port 3000, the install's own port otherwise", () => {
  assert.equal(addressFor("desk.tail0.ts.net", 3000), "https://desk.tail0.ts.net");
  assert.equal(addressFor("desk.tail0.ts.net", 3100), "https://desk.tail0.ts.net:3100");
});

test("pairing: a code works once, expires, and a few wrong tries end it; tokens are stored hashed", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "pispark-devices-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, "remote.json");
  let now = Date.parse("2026-11-15T10:00:00Z");
  const devices = new RemoteDevices(file, () => now);
  assert.throws(() => devices.pair("000000", "x"), { code: "not-found" });

  const { code } = devices.startPairing();
  const { device, token } = devices.pair(code, "Phone");
  assert.equal(device.name, "Phone");
  assert.throws(() => devices.pair(code, "Again"), { code: "not-found" });
  assert.ok(!readFileSync(file, "utf8").includes(token), "the token itself is never written");
  assert.equal(devices.device(token)?.id, device.id);
  assert.equal(devices.device("x".repeat(43)), undefined);
  // Still known after a restart.
  assert.equal(new RemoteDevices(file, () => now).device(token)?.id, device.id);

  const second = devices.startPairing().code;
  const wrong = second === "999999" ? "999998" : "999999";
  for (let i = 0; i < 5; i++) assert.throws(() => devices.pair(wrong, "Guess"), { code: "invalid-input" });
  assert.throws(() => devices.pair(second, "Late"), { code: "not-found" }, "five wrong tries end the code");

  const third = devices.startPairing().code;
  now += PAIRING_MS;
  assert.equal(devices.currentPairing(), undefined);
  assert.throws(() => devices.pair(third, "Expired"), { code: "not-found" });

  devices.remove(device.id);
  assert.equal(devices.device(token), undefined);
  assert.deepEqual(devices.list(), []);
  // An unreadable file is off with no devices.
  writeFileSync(file, "{nope");
  assert.deepEqual(new RemoteDevices(file).list(), []);
  assert.equal(new RemoteDevices(file).address, undefined);
});

/** Tailscale as the tests need it: signed in, serving whatever it was last told to. */
class FakeTailscale implements TailscaleCli {
  served?: string;
  next: ServeResult = { ok: true };
  async info() {
    return { state: { state: "ready" as const, account: "me@example.com", machine: "desk" }, dnsName: "desk.tail0.ts.net" };
  }
  async serving(dnsName: string, port: number, target: string) {
    return this.served === `${dnsName}:${port} ${target}`;
  }
  async serve(port: number, target: string) {
    if (this.next.ok) this.served = `desk.tail0.ts.net:${port} ${target}`;
    return this.next;
  }
  async stop() {
    this.served = undefined;
  }
}

test("remote access: only paired devices at the address, and every paired device manages it", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "pispark-remote-http-"));
  const f = await localProviderSettings(root);
  const runtime = new SessionRuntime({ home: join(root, "pispark") }, f.settings);
  const cli = new FakeTailscale();
  const handlers = new SessionHttp(runtime, undefined, undefined, undefined, undefined, new RemoteAccess(join(root, "remote.json"), cli));
  const server = createAppServer({ sessions: handlers });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const port = address.port;
  t.after(async () => {
    await handlers.shutdown();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    await rm(root, { recursive: true, force: true });
  });
  const remoteHost = `desk.tail0.ts.net:${port}`;
  const call = (
    path: string,
    options: { host?: string; origin?: string; cookie?: string; body?: unknown; headers?: Record<string, string> } = {},
  ) =>
    new Promise<{ status: number; body: any; cookie?: string }>((resolve, reject) => {
      const data = options.body === undefined ? undefined : JSON.stringify(options.body);
      const req = httpRequest(
        {
          host: "127.0.0.1",
          port,
          path,
          method: data ? "POST" : "GET",
          headers: {
            Host: options.host ?? `127.0.0.1:${port}`,
            ...(options.origin ? { Origin: options.origin } : {}),
            ...(options.cookie ? { Cookie: options.cookie } : {}),
            ...options.headers,
            ...(data ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } : {}),
          },
        },
        (res) => {
          let text = "";
          res.on("data", (c) => (text += c));
          res.on("end", () =>
            resolve({
              status: res.statusCode!,
              body: text && res.headers["content-type"]?.includes("json") ? JSON.parse(text) : text || undefined,
              cookie: res.headers["set-cookie"]?.[0],
            }),
          );
        },
      );
      req.on("error", reject);
      req.end(data);
    });
  const local = `http://127.0.0.1:${port}`;
  const remote = { host: remoteHost, origin: `https://${remoteHost}` };

  // Off: the remote address is refused like any other Host.
  assert.equal((await call("/api/sessions", remote)).status, 403);
  let status = (await call("/api/remote")).body;
  assert.equal(status.on, false);
  assert.equal(status.address, `https://${remoteHost}`);
  assert.deepEqual(status.tailscale, { state: "ready", account: "me@example.com", machine: "desk" });

  // Serve not allowed on the tailnet: the admin link, still off.
  cli.next = { ok: false, enableUrl: "https://login.tailscale.com/f/serve?node=abc" };
  status = (await call("/api/remote", { origin: local, body: { action: "on" } })).body;
  assert.equal(status.on, false);
  assert.equal(status.enableUrl, "https://login.tailscale.com/f/serve?node=abc");
  assert.equal((await call("/api/sessions", remote)).status, 403);

  cli.next = { ok: true };
  status = (await call("/api/remote", { origin: local, body: { action: "on" } })).body;
  assert.equal(status.on, true);
  assert.equal(status.enableUrl, undefined);
  assert.equal(cli.served, `desk.tail0.ts.net:${port} http://127.0.0.1:${port}`);

  // On, unpaired: only "what am I" and pairing.
  assert.deepEqual((await call("/api/sessions", remote)).body, { error: "unpaired" });
  assert.equal((await call("/api/sessions", remote)).status, 401);
  // A service returning from a sign-in reaches the callback without the pairing cookie (gone: no sign-in waiting).
  assert.equal(
    (await call("/oauth/callback?code=x&state=unknown", { host: remoteHost, headers: { "sec-fetch-site": "cross-site" } })).status,
    410,
  );
  assert.deepEqual((await call("/api/remote/me", remote)).body, { remote: true });
  assert.deepEqual((await call("/api/remote/me")).body, { remote: false });
  // The address over plain HTTP, or from another site, is refused.
  assert.equal((await call("/api/remote/me", { host: remoteHost, origin: `http://${remoteHost}` })).status, 403);
  assert.equal((await call("/api/remote/me", { host: remoteHost, origin: "https://example.com" })).status, 403);

  // No code yet; then a code from this computer.
  assert.equal((await call("/api/remote/pair", { ...remote, body: { code: "123456", name: "Phone" } })).status, 403);
  status = (await call("/api/remote", { origin: local, body: { action: "pair" } })).body;
  const code: string = status.pairing.code;
  assert.match(code, /^\d{6}$/);
  assert.equal(status.pairing.url, `https://${remoteHost}/pair#${new URLSearchParams({ code, name: hostname() })}`);
  const wrong = code === "000000" ? "000001" : "000000";
  assert.equal((await call("/api/remote/pair", { ...remote, body: { code: wrong, name: "Phone" } })).status, 403);
  const paired = await call("/api/remote/pair", { ...remote, body: { code, name: "Phone" } });
  assert.equal(paired.status, 201);
  assert.equal(paired.body.device.name, "Phone");
  assert.match(paired.cookie!, new RegExp(`^__Host-pispark-${port}=[\\w-]{43}; Path=/; Max-Age=\\d+; HttpOnly; Secure; SameSite=Strict$`));
  const cookie = paired.cookie!.split(";")[0]!;
  assert.equal((await call("/api/remote/pair", { ...remote, body: { code, name: "Again" } })).status, 403, "a code works once");

  // Paired: the app works, and so do the settings: every paired device is the owner's. It sees
  // itself marked, renames itself, and pairs the next device at its own address.
  assert.equal((await call("/api/sessions", { ...remote, cookie })).status, 200);
  const seen = (await call("/api/remote", { ...remote, cookie })).body;
  assert.equal(seen.self, paired.body.device.id);
  status = (await call("/api/remote", { ...remote, cookie, body: { action: "rename", device: seen.self, name: "S21" } })).body;
  assert.equal(status.devices[0].name, "S21");
  status = (await call("/api/remote", { ...remote, cookie, body: { action: "pair" } })).body;
  assert.equal(status.pairing.url, `https://${remoteHost}/pair#${new URLSearchParams({ code: status.pairing.code, name: hostname() })}`);
  await call("/api/remote", { ...remote, cookie, body: { action: "cancel-pairing" } });
  // A device that isn't paired manages nothing.
  assert.equal((await call("/api/remote", remote)).status, 401);
  const me = await call("/api/remote/me", { ...remote, cookie });
  assert.equal(me.body.device.name, "S21");
  assert.ok(me.cookie?.startsWith(cookie), "opening the app renews the cookie");
  status = (await call("/api/remote")).body;
  assert.equal(status.devices.length, 1);
  assert.ok(status.devices[0].lastUsed);

  // The device's live stream: only the device may say what it follows.
  let endStream!: () => void;
  const streamEnded = new Promise<void>((resolve) => (endStream = resolve));
  const streamId = await new Promise<string>((resolve, reject) => {
    const req = httpRequest(
      { host: "127.0.0.1", port, path: "/api/live", headers: { Host: remoteHost, Origin: remote.origin, Cookie: cookie } },
      (res) => {
        res.setEncoding("utf8");
        res.on("data", (text: string) => {
          const ready = /"stream":"([\w-]+)"/.exec(text);
          if (ready) resolve(ready[1]!);
        });
        res.on("end", endStream);
        res.on("close", endStream);
      },
    );
    req.on("error", reject);
    req.end();
  });
  const follow = { rev: 1, sessions: [] };
  assert.equal((await call(`/api/live/${streamId}`, { origin: local, body: follow })).status, 404, "not this computer's stream");
  assert.equal((await call(`/api/live/${streamId}`, { ...remote, cookie, body: follow })).status, 200);

  // Removed: its access ends at once, and so does its stream.
  await call("/api/remote", { origin: local, body: { action: "remove", device: status.devices[0].id } });
  assert.equal((await call("/api/sessions", { ...remote, cookie })).status, 401);
  await streamEnded;

  // Off: PiSpark refuses the address and Tailscale stops serving it.
  status = (await call("/api/remote", { origin: local, body: { action: "off" } })).body;
  assert.equal(status.on, false);
  assert.equal(cli.served, undefined);
  assert.equal((await call("/api/remote/me", remote)).status, 403);
  // This computer is unaffected throughout.
  assert.equal((await call("/api/sessions")).status, 200);
  // A forwarded request is never this computer, even with a loopback Host.
  assert.equal((await call("/api/sessions", { headers: { "X-Forwarded-For": "100.64.0.2" } })).status, 403);
  assert.equal((await call("/api/sessions", { headers: { "Tailscale-User-Login": "me@example.com" } })).status, 403);
  for (const header of ["Via", "X-Real-IP", "Forwarded", "X-Forwarded-Proto", "X-Forwarded-Host"])
    assert.equal((await call("/api/sessions", { headers: { [header]: "x" } })).status, 403, header);
  // nginx left as it comes speaks HTTP/1.0 to the server behind it, passing a loopback Host and no
  // mark: that is never this computer either.
  const old = await new Promise<string>((resolve, reject) => {
    const socket = connect(port, "127.0.0.1", () => socket.end(`GET /api/sessions HTTP/1.0\r\nHost: 127.0.0.1:${port}\r\n\r\n`));
    let text = "";
    socket.on("data", (chunk) => (text += chunk));
    socket.on("end", () => resolve(text));
    socket.on("error", reject);
  });
  assert.match(old, /^HTTP\/1\.1 403/);
});

test("own addresses: accepted while listed, checked through the proxy, and dropped", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "pispark-remote-own-"));
  const f = await localProviderSettings(root);
  const runtime = new SessionRuntime({ home: join(root, "pispark") }, f.settings);
  let answer: () => Response = () => new Response(JSON.stringify({ remote: true }));
  const probed: string[] = [];
  const access = new RemoteAccess(join(root, "remote.json"), new FakeTailscale(), undefined, async (url) => {
    probed.push(url);
    return answer();
  });
  const handlers = new SessionHttp(runtime, undefined, undefined, undefined, undefined, access);
  const server = createAppServer({ sessions: handlers });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as { port: number }).port;
  t.after(async () => {
    await handlers.shutdown();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    await rm(root, { recursive: true, force: true });
  });
  const call = (path: string, options: { host?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
    new Promise<{ status: number; body: any }>((resolve, reject) => {
      const data = options.body === undefined ? undefined : JSON.stringify(options.body);
      const host = options.host ?? `127.0.0.1:${port}`;
      const req = httpRequest(
        {
          host: "127.0.0.1",
          port,
          path,
          method: data ? "POST" : "GET",
          headers: {
            Host: host,
            ...(data ? { Origin: options.host ? `https://${host}` : `http://${host}`, "Content-Type": "application/json" } : {}),
            ...options.headers,
          },
        },
        (res) => {
          let text = "";
          res.on("data", (c) => (text += c));
          res.on("end", () => resolve({ status: res.statusCode!, body: text ? JSON.parse(text) : undefined }));
        },
      );
      req.on("error", reject);
      req.end(data);
    });
  const own = { host: "pi.example.com", headers: { "X-Forwarded-For": "203.0.113.9" } };
  // Not listed: refused like any other name.
  assert.equal((await call("/api/remote/me", own)).status, 403);
  let status = (await call("/api/remote", { body: { action: "add", address: "https://Pi.Example.com/" } })).body;
  assert.equal((await call("/api/remote", { body: { action: "add", address: "http://pi.example.com" } })).status, 400, "HTTPS only");
  assert.deepEqual(status.own, ["https://pi.example.com"]);
  assert.deepEqual(status.checked, { address: "https://pi.example.com", ok: true });
  assert.deepEqual(probed, ["https://pi.example.com/api/remote/me"]);
  assert.equal(status.port, port);
  // Listed: devices pair there, without Tailscale.
  assert.deepEqual((await call("/api/remote/me", own)).body, { remote: true });
  assert.equal((await call("/api/sessions", own)).status, 401);
  status = (await call("/api/remote", { body: { action: "pair" } })).body;
  assert.equal(status.pairing.url, `https://pi.example.com/pair#${new URLSearchParams({ code: status.pairing.code, name: hostname() })}`);
  // What a check finds says what to change.
  for (const [response, problem] of [
    [() => new Response(JSON.stringify({ error: "forbidden" }), { status: 403 }), /proxy_set_header Host \$host/],
    [() => new Response("Bad Gateway", { status: 502 }), new RegExp(`point it at http://127\\.0\\.0\\.1:${port}`)],
    [() => new Response(JSON.stringify({ remote: false })), /as this computer’s own/],
    [() => new Response("<html>"), /Something else answers/],
    [
      () => {
        throw new Error("ENOTFOUND");
      },
      /couldn’t reach this address/,
    ],
  ] as const) {
    answer = response;
    status = (await call("/api/remote", { body: { action: "check", address: "https://pi.example.com" } })).body;
    assert.equal(status.checked.ok, false);
    assert.match(status.checked.problem, problem);
  }
  // Dropped: refused again, and the code showing goes with the last way in.
  status = (await call("/api/remote", { body: { action: "drop", address: "https://pi.example.com" } })).body;
  assert.deepEqual(status.own, []);
  assert.equal(status.pairing, undefined);
  assert.equal((await call("/api/remote/me", own)).status, 403);
  assert.equal((await call("/api/remote", { body: { action: "drop", address: "https://pi.example.com" } })).status, 404);
});
