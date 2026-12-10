import { openSync } from "node:fs";
import { createInterface } from "node:readline";
import { ReadStream, WriteStream } from "node:tty";
import { renderUnicodeCompact } from "uqr";
import { ownAddress, proxyLines, type RemoteAction, type RemoteStatus } from "../../server/src/contract/remote-protocol.ts";

/**
 * `pispark remote` and `pispark pair`: remote access from the command line, for a computer with no
 * browser of its own (a server). They call the running server's own `/api/remote` on loopback, as
 * Settings → Remote access does; nothing here is new authority.
 */

type Say = (line?: string) => void;
/** Asks the person a question in the terminal; undefined when there is no terminal to ask in. */
type Ask = (question: string) => Promise<string | undefined>;
export interface Io {
  say: Say;
  ask?: Ask;
}
const plain: Io = { say: (line = "") => console.log(line) };

const TAILSCALE_INSTALL = "curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up --operator=$USER";
const TAILSCALE_OPERATOR = "sudo tailscale set --operator=$USER";
/** What Tailscale says when this user may not change Serve. */
const NOT_OPERATOR = /access denied|permission denied|operator|use 'sudo/i;

async function call(address: string, action?: RemoteAction): Promise<RemoteStatus> {
  const response = await fetch(`${address}/api/remote`, {
    method: action ? "POST" : "GET",
    ...(action ? { headers: { "content-type": "application/json" }, body: JSON.stringify(action) } : {}),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    const { error } = (await response.json().catch(() => ({}))) as { error?: string };
    if (error === "not-found") throw new Error("There is no such device or address.");
    if (error === "limit") throw new Error("PiSpark already has as many as it allows.");
    // Turning on without Tailscale ready answers an error; the status says why.
    if (action?.action === "on") return call(address);
    throw new Error(`PiSpark answered ${response.status}${error ? ` (${error})` : ""}`);
  }
  return (await response.json()) as RemoteStatus;
}

/** Some address accepts devices: Tailscale on, or an own address. */
const open = (status: RemoteStatus) => status.on || status.own.length > 0;
const tunnel = (port: number) => `ssh -N -L 3300:127.0.0.1:${port} you@<server>`;

/** What to do when Tailscale can't serve yet. Returns false when it isn't on. */
function explain(status: RemoteStatus, command: string, say: Say): boolean {
  if (status.on) return true;
  const tailscale = status.tailscale;
  if (tailscale.state === "missing") {
    say("Set up Tailscale, a private network between your devices. Once (this asks for your password):");
    say();
    say(`  ${TAILSCALE_INSTALL}`);
    say();
    say(`then run:  ${command} remote on`);
  } else if (tailscale.state === "stopped") {
    say("Tailscale is installed but not signed in. Sign in once (this asks for your password):");
    say();
    say("  sudo tailscale up --operator=$USER");
    say();
    say(`then run:  ${command} remote on`);
  } else if (status.enableUrl) {
    say("Tailscale Serve isn't switched on for your tailnet yet. Switch it on here, then run this again:");
    say(`  ${status.enableUrl}`);
  } else if (status.error && NOT_OPERATOR.test(status.error)) {
    say("Tailscale is here, but needs to let PiSpark serve on it. Run once (this asks for your password):");
    say();
    say(`  ${TAILSCALE_OPERATOR}`);
    say();
    say(`then run:  ${command} remote on`);
  } else if (status.error) {
    say(`Tailscale didn't turn it on: ${status.error}`);
  } else say(`Tailscale is off. Turn it on with: ${command} remote on`);
  return false;
}

/** Where remote access stands, with the devices numbered for `rename` and `remove`. */
function show(status: RemoteStatus, command: string, say: Say) {
  say(
    status.on
      ? `Tailscale: on at ${status.address}`
      : `Tailscale: ${status.tailscale.state === "missing" ? "not installed" : status.tailscale.state === "stopped" ? "not signed in" : "off"}`,
  );
  for (const address of status.own) {
    const checked = status.checked?.address === address ? status.checked : undefined;
    say(`Own address: ${address}${checked ? (checked.ok ? " · reaches PiSpark" : ` · ${checked.problem}`) : ""}`);
  }
  if (!open(status)) {
    say("Only this computer can open PiSpark now.");
    return;
  }
  if (!status.devices.length) say(`No devices yet. Pair one: ${command} pair`);
  else {
    say("Devices:");
    // The dates tell apart two devices with the same name.
    status.devices.forEach((device, i) =>
      say(
        `  ${i + 1}  ${device.name} · paired ${day(device.pairedAt)} · ${device.lastUsed ? `last used ${day(device.lastUsed)}` : "not used yet"}`,
      ),
    );
    say(`Pair another: ${command} pair · rename: ${command} remote rename <n> <name> · remove: ${command} remote remove <n>`);
  }
}

/** A date as a person says it: today, yesterday, 3 Dec, or 3 Dec 2025 in another year. */
export function day(iso: string, now = new Date()): string {
  const date = new Date(iso);
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const ago = Math.round((midnight(now) - midnight(date)) / 86_400_000);
  if (ago === 0) return "today";
  if (ago === 1) return "yesterday";
  const year = date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" as const };
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...year });
}

/** The device a number from the list (or a name) means. */
function deviceFor(status: RemoteStatus, which: string | undefined, command: string) {
  const n = Number(which);
  const device =
    Number.isInteger(n) && n >= 1 ? status.devices[n - 1] : status.devices.find((d) => d.name.toLowerCase() === which?.toLowerCase());
  if (!device) throw new Error(`No device ${which ?? ""}. See the numbers with: ${command} remote`);
  return device;
}

function proxy(address: string, port: number, say: Say) {
  const lines = proxyLines(address, port);
  say("nginx, inside the server block for your address:");
  say();
  say(lines.nginx.replace(/^/gm, "  "));
  say();
  say("Or Caddy, which gets the certificate itself:");
  say();
  say(lines.caddy.replace(/^/gm, "  "));
  say();
}

/**
 * `pispark remote [on | off | add <address> | drop <address> | check | rename <n> <name> | remove <n>]`.
 * With nothing set up and a terminal to ask in, asks how the person wants to reach PiSpark.
 */
export async function remote(address: string, command: string, args: string[], io: Io = plain): Promise<RemoteStatus | undefined> {
  const [verb, ...rest] = args;
  const say = io.say;
  switch (verb) {
    case undefined: {
      const status = await call(address);
      if (!open(status) && io.ask) return (await setUp(address, command, io)) ? call(address) : undefined;
      show(status, command, say);
      return open(status) ? status : undefined;
    }
    case "on": {
      let status = await call(address);
      if (!status.on && status.tailscale.state === "ready") status = await call(address, { action: "on" });
      if (!explain(status, command, say)) return undefined;
      show(status, command, say);
      return status;
    }
    case "off": {
      const status = await call(address, { action: "off" });
      say(status.error ?? "Tailscale access is off. Paired devices stay paired for next time.");
      return status;
    }
    case "add": {
      const given = ownAddress(rest[0]?.includes("://") ? rest[0] : `https://${rest[0] ?? ""}`);
      if (!given) throw new Error(`${command} remote add https://pi.example.com`);
      const status = await call(address, { action: "add", address: given });
      say(`PiSpark accepts ${given} from now on.`);
      say();
      proxy(given, status.port, say);
      say(status.checked?.ok ? `✓ ${given} reaches PiSpark.` : `Not yet: ${status.checked?.problem ?? "not checked"}`);
      if (!status.checked?.ok) say(`Once your proxy is set up: ${command} remote check`);
      return status;
    }
    case "drop": {
      const given = ownAddress(rest[0]);
      if (!given) throw new Error(`${command} remote drop https://pi.example.com`);
      const status = await call(address, { action: "drop", address: given });
      say(`PiSpark no longer accepts ${given}.`);
      return status;
    }
    case "check": {
      let status = await call(address);
      if (!status.own.length) throw new Error(`No own address to check. Add one: ${command} remote add https://pi.example.com`);
      for (const each of rest.length ? rest.map((r) => ownAddress(r) ?? r) : status.own) {
        status = await call(address, { action: "check", address: each });
        say(status.checked?.ok ? `✓ ${each} reaches PiSpark.` : `${each}: ${status.checked?.problem}`);
      }
      return status;
    }
    case "rename": {
      const device = deviceFor(await call(address), rest[0], command);
      const name = rest.slice(1).join(" ").trim();
      if (!name) throw new Error(`${command} remote rename <n> <new name>`);
      const status = await call(address, { action: "rename", device: device.id, name });
      say(`Renamed "${device.name}" to "${name}".`);
      show(status, command, say);
      return status;
    }
    case "remove": {
      const device = deviceFor(await call(address), rest[0], command);
      const status = await call(address, { action: "remove", device: device.id });
      say(`Removed "${device.name}". It has to pair again to open PiSpark.`);
      // The numbers move up: the list shows them as they are now.
      show(status, command, say);
      return status;
    }
    default:
      throw new Error(`${command} remote [on | off | add <address> | drop <address> | check | rename <n> <name> | remove <n>]`);
  }
}

/**
 * How will the person reach PiSpark: Tailscale, their own domain, or only from this computer for now.
 * Asked once at install on a server, and again by `pispark remote` while nothing is set up. Returns
 * whether some address accepts devices afterwards (and pairs the first one when it does).
 */
export async function setUp(address: string, command: string, io: Io): Promise<boolean> {
  const { say, ask } = io;
  const port = Number(new URL(address).port || 80);
  if (!ask) {
    say(`To open PiSpark from your phone or laptop, run in a terminal: ${command} remote`);
    say("(Tailscale, your own domain, or only this computer through SSH.)");
    say(`Or now, from your computer through SSH: ${tunnel(port)}, then open http://127.0.0.1:3300`);
    return false;
  }
  say("How will you open PiSpark from your phone or laptop?");
  say("  1  Tailscale: a private network between your devices");
  say("  2  My own domain, behind nginx or Caddy on this computer");
  say("  3  Only from this computer for now, through SSH");
  const choice = (await ask("Choose 1, 2 or 3: "))?.trim();
  say();
  if (choice === "1") {
    const status = await remote(address, command, ["on"], { say: () => {} }).catch(() => undefined);
    if (!status) {
      explain(await call(address), command, say);
      return false;
    }
    return pair(address, command, io);
  }
  if (choice === "2") {
    const given = ownAddress(((await ask("Your address, such as https://pi.example.com: ")) ?? "").replace(/^(?!https?:\/\/)/, "https://"));
    if (!given) {
      say(`That isn't an https:// address. Add it later: ${command} remote add https://pi.example.com`);
      return false;
    }
    say();
    const status = await remote(address, command, ["add", given], io);
    if (!status?.checked?.ok) return false;
    say();
    return pair(address, command, io);
  }
  say("Open PiSpark from your computer through SSH:");
  say(`  ${tunnel(port)}`);
  say("then open http://127.0.0.1:3300");
  say();
  say(`Later, to open it from your phone: ${command} remote`);
  return false;
}

/**
 * `pispark pair`: a pairing code and its QR code, then waits until a device pairs with it. A code
 * that runs out is offered again; Ctrl+C takes it back.
 */
export async function pair(address: string, command: string, io: Io = plain): Promise<boolean> {
  const { say, ask } = io;
  const before = await call(address);
  if (!open(before)) {
    explain(before, command, say);
    say(`Or use your own domain: ${command} remote add https://pi.example.com`);
    return false;
  }
  const known = new Set(before.devices.map((d) => d.id));
  const cancel = () => {
    void call(address, { action: "cancel-pairing" }).finally(() => process.exit(130));
  };
  process.once("SIGINT", cancel);
  try {
    for (;;) {
      const started = await call(address, { action: "pair" });
      const pairing = started.pairing;
      if (!pairing) throw new Error("PiSpark gave no pairing code.");
      say(`Open it on your phone or laptop: scan this, or go to`);
      say(`${new URL(pairing.url).origin} and enter ${pairing.code.slice(0, 3)} ${pairing.code.slice(3)}`);
      say();
      say(qr(pairing.url));
      say(`Waiting for a device… (Ctrl+C to skip; pair later with: ${command} pair)`);
      for (;;) {
        await new Promise((done) => setTimeout(done, 1500));
        const now = await call(address);
        const added = now.devices.find((d) => !known.has(d.id));
        if (added) {
          say(`✓ Paired "${added.name}". It can manage PiSpark too: Settings → Remote access.`);
          return true;
        }
        if (!now.pairing || now.pairing.code !== pairing.code) break;
      }
      const again = ask ? await ask("The code expired. Press Enter for a new one, or Ctrl+C to stop: ") : undefined;
      if (again === undefined) {
        say(`The code expired without a device. For a new one: ${command} pair`);
        return false;
      }
      say();
    }
  } finally {
    process.off("SIGINT", cancel);
  }
}

/**
 * A QR code drawn with half blocks, light modules as glyphs in its own colours (white on black), so a
 * camera reads it on any terminal. A terminal without colour shows its own: right on a dark one.
 */
export function qr(text: string): string {
  return renderUnicodeCompact(text, { border: 4 })
    .split("\n")
    .map((line) => `  \x1b[38;5;231;48;5;16m${line}\x1b[0m`)
    .join("\n");
}

/**
 * Asks in the person's terminal, even when standard input is the install script (`curl … | sh`): then
 * the terminal is `/dev/tty`. No terminal at all (a script, a service): undefined, and nothing is asked.
 */
export function terminal(): Ask | undefined {
  const own = process.stdin.isTTY && process.stdout.isTTY;
  /** The terminal's streams for one question; the device is let go after, so the command can end. */
  const open = (): { input: NodeJS.ReadableStream; output: NodeJS.WritableStream; close: () => void } | undefined => {
    if (own) return { input: process.stdin, output: process.stdout, close: () => process.stdin.pause() };
    if (process.platform === "win32") return;
    try {
      const fd = openSync("/dev/tty", "r+");
      const input = new ReadStream(fd);
      const output = new WriteStream(fd);
      return { input, output, close: () => input.destroy() };
    } catch {
      return;
    }
  };
  const probe = open();
  if (!probe) return;
  probe.close();
  return (question) =>
    new Promise((resolve) => {
      const streams = open();
      if (!streams) return resolve(undefined);
      const lines = createInterface({ input: streams.input, output: streams.output });
      // Ctrl+D (or the terminal going away) closes without an answer.
      let answer: string | undefined;
      lines.question(question, (text) => {
        answer = text;
        lines.close();
      });
      lines.once("close", () => {
        streams.close();
        resolve(answer);
      });
    });
}
