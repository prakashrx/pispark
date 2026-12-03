import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { RemoteAction, RemoteStatus } from "../../server/src/contract/remote-protocol.ts";
import { pair, qr, remote } from "../src/remote.ts";

/** A stand-in for the server's `/api/remote`: answers from `state`, and records the actions it got. */
async function fake(state: RemoteStatus, onAction: (action: RemoteAction, state: RemoteStatus) => RemoteStatus | number = (_, s) => s) {
  const actions: RemoteAction[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      if (request.method === "POST") {
        const action = JSON.parse(body) as RemoteAction;
        actions.push(action);
        const next = onAction(action, state);
        if (typeof next === "number") return response.writeHead(next).end("{}");
        state = next;
      }
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(state));
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { address, actions, close: () => new Promise<void>((done) => server.close(() => done())), set: (s: RemoteStatus) => (state = s) };
}

const lines = () => {
  const said: string[] = [];
  return { said, say: (line = "") => void said.push(line), text: () => said.join("\n") };
};
const ready = { state: "ready", account: "me@example.com", machine: "box" } as const;
const ADDRESS = "https://box.tail1234.ts.net";

test("remote on, without Tailscale: says how to set it up, in one line, and that it asks for a password", async () => {
  const f = await fake({ tailscale: { state: "missing" }, on: false, devices: [] });
  const out = lines();
  assert.equal(await remote(f.address, "pispark", "on", out.say), undefined);
  assert.match(out.text(), /tailscale\.com\/install\.sh \| sh && sudo tailscale up --operator=\$USER/);
  assert.match(out.text(), /then run:  pispark remote on/);
  assert.deepEqual(f.actions, [], "nothing to turn on without Tailscale");
  await f.close();
});

test("remote on, when Tailscale won't let this user serve: the one operator line", async () => {
  const f = await fake({ tailscale: ready, address: ADDRESS, on: false, devices: [] }, (action, s) =>
    action.action === "on" ? { ...s, error: "Access denied: serve config denied" } : s,
  );
  const out = lines();
  assert.equal(await remote(f.address, "pispark-test", "on", out.say), undefined);
  assert.match(out.text(), /sudo tailscale set --operator=\$USER/);
  assert.match(out.text(), /pispark-test remote on/);
  await f.close();
});

test("remote on, when Serve isn't switched on for the tailnet: the admin link", async () => {
  const link = "https://login.tailscale.com/f/serve?node=abc123";
  const f = await fake({ tailscale: ready, address: ADDRESS, on: false, devices: [] }, (action, s) =>
    action.action === "on" ? { ...s, enableUrl: link } : s,
  );
  const out = lines();
  await remote(f.address, "pispark", "on", out.say);
  assert(out.text().includes(link));
  await f.close();
});

test("remote on turns it on and says where; status and off say what they did", async () => {
  const f = await fake({ tailscale: ready, address: ADDRESS, on: false, devices: [] }, (action, s) => ({
    ...s,
    on: action.action === "on",
  }));
  const out = lines();
  assert.equal((await remote(f.address, "pispark", "on", out.say))?.on, true);
  assert.match(out.text(), /On at https:\/\/box\.tail1234\.ts\.net · no devices yet/);
  assert.deepEqual(f.actions, [{ action: "on" }]);
  const off = lines();
  assert(await remote(f.address, "pispark", "off", off.say));
  assert.match(off.text(), /Remote access is off/);
  await assert.rejects(
    remote(f.address, "pispark", "sideways", () => {}),
    /remote \[on\|off\]/,
  );
  await f.close();
});

test("pair shows the code and a QR code, waits, and names the device that paired", async () => {
  const pairing = { code: "482913", expiresAt: new Date(Date.now() + 300_000).toISOString(), url: `${ADDRESS}/pair#482913` };
  const f = await fake({ tailscale: ready, address: ADDRESS, on: true, devices: [] }, (action, s) =>
    action.action === "pair" ? { ...s, pairing } : s,
  );
  const out = lines();
  const paired = pair(f.address, "pispark", out.say);
  setTimeout(() => f.set({ tailscale: ready, address: ADDRESS, on: true, devices: [{ id: "d1", name: "Pixel", pairedAt: "now" }] }), 500);
  assert.equal(await paired, true);
  assert.match(out.text(), /go to\nhttps:\/\/box\.tail1234\.ts\.net and enter 482 913/);
  assert.match(out.text(), /[▀▄█]/, "a QR code");
  assert.match(out.text(), /✓ Paired "Pixel"/);
  await f.close();
});

test("pair says when the code ended without a device, and isn't offered while remote access is off", async () => {
  const pairing = { code: "111222", expiresAt: new Date().toISOString(), url: `${ADDRESS}/pair#111222` };
  const f = await fake({ tailscale: ready, address: ADDRESS, on: true, devices: [] }, (action, s) =>
    action.action === "pair" ? { ...s, pairing } : s,
  );
  const out = lines();
  const paired = pair(f.address, "pispark", out.say);
  setTimeout(() => f.set({ tailscale: ready, address: ADDRESS, on: true, devices: [] }), 300);
  assert.equal(await paired, false);
  assert.match(out.text(), /The code ended without a device/);
  f.set({ tailscale: ready, address: ADDRESS, on: false, devices: [] });
  const off = lines();
  assert.equal(await pair(f.address, "pispark", off.say), false);
  assert.match(off.text(), /Turn it on with: pispark remote on/);
  await f.close();
});

test("the QR code is drawn in half blocks, one quiet border", () => {
  const drawn = qr("https://box.tail1234.ts.net/pair#482913").split("\n");
  assert(drawn.length > 10 && drawn.length < 30);
  assert(drawn.every((line) => line.startsWith("  ")));
});
