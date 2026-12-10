import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { RemoteAction, RemoteStatus } from "../../server/src/contract/remote-protocol.ts";
import { encode } from "uqr";
import { day, pair, qr, remote, setUp, type Io } from "../src/remote.ts";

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

/** What was said, and answers to give in order when asked. */
function terminal(...answers: (string | undefined)[]) {
  const said: string[] = [];
  const asked: string[] = [];
  const io: Io = {
    say: (line = "") => void said.push(line),
    ask: async (question) => {
      asked.push(question);
      return answers.shift();
    },
  };
  return { io, said, asked, text: () => said.join("\n") };
}
const quiet = () => {
  const said: string[] = [];
  return { io: { say: (line = "") => void said.push(line) } as Io, text: () => said.join("\n") };
};
const ready = { state: "ready", account: "me@example.com", machine: "box" } as const;
const ADDRESS = "https://box.tail1234.ts.net";
const base = {
  port: 3000,
  own: [] as string[],
  devices: [] as RemoteStatus["devices"],
  forwarding: true,
  forwards: [] as RemoteStatus["forwards"],
};
const pairing = (code: string, at = ADDRESS) => ({
  code,
  expiresAt: new Date(Date.now() + 300_000).toISOString(),
  url: `${at}/pair#${code}`,
});

test("remote on, without Tailscale: the one line to set it up, and that it asks for a password", async () => {
  const f = await fake({ ...base, tailscale: { state: "missing" }, on: false });
  const out = quiet();
  assert.equal(await remote(f.address, "pispark", ["on"], out.io), undefined);
  assert.match(out.text(), /tailscale\.com\/install\.sh \| sh && sudo tailscale up --operator=\$USER/);
  assert.match(out.text(), /asks for your password/);
  assert.deepEqual(f.actions, [], "nothing to turn on without Tailscale");
  await f.close();
});

test("remote on, when Tailscale won't let this user serve: the one operator line", async () => {
  const f = await fake({ ...base, tailscale: ready, address: ADDRESS, on: false }, (action, s) =>
    action.action === "on" ? { ...s, error: "Access denied: serve config denied" } : s,
  );
  const out = quiet();
  assert.equal(await remote(f.address, "pispark-test", ["on"], out.io), undefined);
  assert.match(out.text(), /sudo tailscale set --operator=\$USER/);
  assert.match(out.text(), /pispark-test remote on/);
  await f.close();
});

test("remote with nothing set up and no terminal: says how, and the SSH way for now", async () => {
  const f = await fake({ ...base, tailscale: { state: "missing" }, on: false });
  const out = quiet();
  assert.equal(await remote(f.address, "pispark", [], out.io), undefined);
  assert.match(out.text(), /Only this computer can open PiSpark now/);
  const asked = quiet();
  assert.equal(await setUp(f.address, "pispark", asked.io), false);
  assert.match(asked.text(), /run in a terminal: pispark remote/);
  assert.match(asked.text(), /ssh -N -L 3300:127\.0\.0\.1:\d+ you@<server>/);
  await f.close();
});

test("set up, only this computer for now: the SSH way, and how to set it up later", async () => {
  const f = await fake({ ...base, tailscale: { state: "missing" }, on: false });
  const out = terminal("3");
  assert.equal(await remote(f.address, "pispark", [], out.io), undefined);
  assert.match(out.text(), /How will you open PiSpark from your phone or laptop\?/);
  assert.match(out.text(), /open http:\/\/127\.0\.0\.1:3300/);
  assert.match(out.text(), /Later, to open it from your phone: pispark remote/);
  assert.deepEqual(f.actions, []);
  await f.close();
});

test("set up with Tailscale ready: turns it on and pairs the first device", async () => {
  const f = await fake({ ...base, tailscale: ready, address: ADDRESS, on: false }, (action, s) =>
    action.action === "on" ? { ...s, on: true } : action.action === "pair" ? { ...s, pairing: pairing("123456") } : s,
  );
  const out = terminal("1");
  const done = setUp(f.address, "pispark", out.io);
  setTimeout(
    () => f.set({ ...base, tailscale: ready, address: ADDRESS, on: true, devices: [{ id: "d1", name: "Pixel", pairedAt: "now" }] }),
    400,
  );
  assert.equal(await done, true);
  assert.deepEqual(
    f.actions.map((a) => a.action),
    ["on", "pair"],
  );
  assert.match(out.text(), /✓ Paired "Pixel"/);
  await f.close();
});

test("set up with an own domain: accepts it, shows the proxy lines, and pairs once it reaches PiSpark", async () => {
  const own = "https://pi.example.com";
  const f = await fake({ ...base, tailscale: { state: "missing" }, on: false }, (action, s) =>
    action.action === "add"
      ? { ...s, own: [action.address], checked: { address: action.address, ok: true } }
      : action.action === "pair"
        ? { ...s, pairing: pairing("654321", own) }
        : s,
  );
  const out = terminal("2", "pi.example.com");
  const done = setUp(f.address, "pispark", out.io);
  setTimeout(
    () =>
      f.set({ ...base, tailscale: { state: "missing" }, on: false, own: [own], devices: [{ id: "d", name: "Laptop", pairedAt: "now" }] }),
    400,
  );
  assert.equal(await done, true);
  assert.deepEqual(f.actions[0], { action: "add", address: own });
  assert.match(out.text(), /proxy_set_header Host \$host;/);
  assert.match(out.text(), /pi\.example\.com \{\n\s+reverse_proxy 127\.0\.0\.1:3000/);
  assert.match(out.text(), /go to\nhttps:\/\/pi\.example\.com and enter 654 321/);
  await f.close();
});

test("an own address that doesn't reach PiSpark yet says what to change, and how to check again", async () => {
  const f = await fake({ ...base, tailscale: { state: "missing" }, on: false }, (action, s) =>
    action.action === "add"
      ? { ...s, own: [action.address], checked: { address: action.address, ok: false, problem: "The proxy doesn’t pass the address on." } }
      : s,
  );
  const out = quiet();
  await remote(f.address, "pispark", ["add", "https://pi.example.com/"], out.io);
  assert.match(out.text(), /Not yet: The proxy doesn’t pass the address on\./);
  assert.match(out.text(), /Once your proxy is set up: pispark remote check/);
  await assert.rejects(remote(f.address, "pispark", ["add", "http://plain.example.com"], out.io), /remote add https:/);
  await f.close();
});

test("a day reads as a person says it", () => {
  const now = new Date(2026, 11, 10, 9);
  assert.equal(day(new Date(2026, 11, 10, 1).toISOString(), now), "today");
  assert.equal(day(new Date(2026, 11, 9, 23).toISOString(), now), "yesterday");
  assert.equal(day(new Date(2026, 11, 3, 12).toISOString(), now), "3 Dec");
  assert.equal(day(new Date(2025, 11, 3, 12).toISOString(), now), "3 Dec 2025");
});

test("devices are listed by number with their dates; rename and remove take the number (or the name), then list them again", async () => {
  const now = new Date().toISOString();
  const devices = [
    { id: "a", name: "Hydrogen", pairedAt: "2025-03-04T12:00:00.000Z", lastUsed: now },
    { id: "b", name: "Windows", pairedAt: now },
  ];
  const f = await fake({ ...base, tailscale: ready, address: ADDRESS, on: true, devices }, (action, s) =>
    action.action === "rename"
      ? { ...s, devices: s.devices.map((d) => (d.id === action.device ? { ...d, name: action.name } : d)) }
      : action.action === "remove"
        ? { ...s, devices: s.devices.filter((d) => d.id !== action.device) }
        : s,
  );
  const out = quiet();
  await remote(f.address, "pispark", [], out.io);
  assert.match(out.text(), /1 {2}Hydrogen · paired 4 Mar 2025 · last used today\n {2}2 {2}Windows · paired today · not used yet/);
  await remote(f.address, "pispark", ["rename", "Hydrogen", "S21"], out.io);
  assert.deepEqual(f.actions.at(-1), { action: "rename", device: "a", name: "S21" });
  assert.match(out.text(), /Renamed "Hydrogen" to "S21"\.\n.*\nDevices:\n {2}1 {2}S21 ·/);
  const before = out.text().length;
  await remote(f.address, "pispark", ["remove", "2"], out.io);
  assert.deepEqual(f.actions.at(-1), { action: "remove", device: "b" });
  const after = out.text().slice(before);
  assert.match(after, /Removed "Windows"[^]*Devices:\n {2}1 {2}S21 ·/);
  assert.doesNotMatch(after, / {2}2 {2}/);
  await assert.rejects(remote(f.address, "pispark", ["remove", "9"], out.io), /No device 9/);
  await assert.rejects(remote(f.address, "pispark", ["sideways"], out.io), /remote \[on/);
  await f.close();
});

test("a pairing code that runs out is offered again, and the next one pairs", async () => {
  let codes = 0;
  const f = await fake({ ...base, tailscale: ready, address: ADDRESS, on: true }, (action, s) =>
    action.action === "pair" ? { ...s, pairing: pairing(String(++codes).padStart(6, "0")) } : s,
  );
  const out = terminal("");
  const done = pair(f.address, "pispark", out.io);
  // The first code runs out; the person presses Enter; the second one is used.
  setTimeout(() => f.set({ ...base, tailscale: ready, address: ADDRESS, on: true }), 300);
  setTimeout(
    () => f.set({ ...base, tailscale: ready, address: ADDRESS, on: true, devices: [{ id: "d", name: "S21", pairedAt: "now" }] }),
    3500,
  );
  assert.equal(await done, true);
  assert.equal(codes, 2);
  assert.match(out.asked.join(), /The code expired\. Press Enter for a new one/);
  assert.match(out.text(), /enter 000 002/);
  await f.close();
});

test("without a terminal, a code that runs out says how to get a new one", async () => {
  const f = await fake({ ...base, tailscale: ready, address: ADDRESS, on: true }, (action, s) =>
    action.action === "pair" ? { ...s, pairing: pairing("111222") } : s,
  );
  const out = quiet();
  const done = pair(f.address, "pispark", out.io);
  setTimeout(() => f.set({ ...base, tailscale: ready, address: ADDRESS, on: true }), 300);
  assert.equal(await done, false);
  assert.match(out.text(), /The code expired without a device\. For a new one: pispark pair/);
  await f.close();
});

test("the QR code reads the right way round on any terminal: dark modules dark, a full quiet border", () => {
  const url = "https://box.tail1234.ts.net/pair#482913";
  const lines = qr(url).split("\n");
  // Its own colours: white glyphs on black, whatever the terminal's.
  assert(lines.every((line) => line.startsWith("  \x1b[38;5;231;48;5;16m") && line.endsWith("\x1b[0m")));
  // Back to modules: a lit half is a light module.
  const rows = lines.flatMap((line) => {
    const cells = [...line.replace(/\x1b\[[\d;]*m/g, "").slice(2)];
    return [cells.map((c) => c === "█" || c === "▀"), cells.map((c) => c === "█" || c === "▄")];
  });
  const { data } = encode(url, { border: 0 });
  const size = data.length;
  for (let y = -4; y < size + 4; y++)
    for (let x = -4; x < size + 4; x++) {
      const dark = data[y]?.[x] ?? false;
      assert.equal(rows[y + 4]?.[x + 4], !dark, `module ${x},${y}`);
    }
});
