import { renderUnicodeCompact } from "uqr";
import type { RemoteAction, RemoteStatus } from "../../server/src/contract/remote-protocol.ts";

/**
 * `pispark remote` and `pispark pair`: remote access from the command line, for a computer with no
 * browser of its own (a server). They call the running server's own `/api/remote` on loopback, as
 * Settings → Remote access does; nothing here is new authority.
 */

type Say = (line?: string) => void;

const TAILSCALE_INSTALL = "curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up --operator=$USER";
const TAILSCALE_OPERATOR = "sudo tailscale set --operator=$USER";
/** What Tailscale says when this user may not change Serve. */
const NOT_OPERATOR = /access denied|permission denied|operator|use 'sudo/i;

async function call(address: string, action?: RemoteAction): Promise<RemoteStatus> {
  const response = await fetch(`${address}/api/remote`, {
    method: action ? "POST" : "GET",
    ...(action ? { headers: { "content-type": "application/json" }, body: JSON.stringify(action) } : {}),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    // Turning on without Tailscale ready answers an error; the status says why.
    if (action) return call(address);
    throw new Error(`PiSpark answered ${response.status}`);
  }
  return (await response.json()) as RemoteStatus;
}

function devices(status: RemoteStatus) {
  const n = status.devices.length;
  return n === 0 ? "no devices yet" : `${n} device${n === 1 ? "" : "s"}: ${status.devices.map((d) => d.name).join(", ")}`;
}

/** What to do when remote access can't be on yet. Returns false when it isn't on. */
function explain(status: RemoteStatus, command: string, say: Say): boolean {
  if (status.on) return true;
  const tailscale = status.tailscale;
  if (tailscale.state === "missing") {
    say("To use PiSpark from your phone or laptop, PiSpark uses Tailscale, a private network between your");
    say("devices. Set it up once (this asks for your password):");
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
  } else say(`Remote access is off. Turn it on with: ${command} remote on`);
  return false;
}

/** `pispark remote [on|off]`. */
export async function remote(
  address: string,
  command: string,
  verb: string | undefined,
  say: Say = console.log,
): Promise<RemoteStatus | undefined> {
  if (verb === "off") {
    const status = await call(address, { action: "off" });
    say(status.error ?? "Remote access is off. Paired devices stay paired for next time.");
    return status.on ? undefined : status;
  }
  if (verb !== undefined && verb !== "on") throw new Error(`${command} remote [on|off]`);
  let status = await call(address);
  if (verb === "on" && !status.on && status.tailscale.state === "ready") status = await call(address, { action: "on" });
  if (!explain(status, command, say)) return undefined;
  say(`On at ${status.address} · ${devices(status)}`);
  return status;
}

/**
 * `pispark pair`: a pairing code and its QR code, then waits until a device pairs with it (or the
 * code ends). Ctrl+C takes the code back.
 */
export async function pair(address: string, command: string, say: Say = console.log): Promise<boolean> {
  const before = await call(address);
  if (!explain(before, command, say)) return false;
  const known = new Set(before.devices.map((d) => d.id));
  const started = await call(address, { action: "pair" });
  const pairing = started.pairing;
  if (!pairing) throw new Error("PiSpark gave no pairing code.");
  const cancel = () => {
    void call(address, { action: "cancel-pairing" }).finally(() => process.exit(130));
  };
  process.once("SIGINT", cancel);
  say(`Open it on your phone or laptop: scan this, or go to`);
  say(`${started.address} and enter ${pairing.code.slice(0, 3)} ${pairing.code.slice(3)}`);
  say();
  say(qr(pairing.url));
  say(`Waiting for a device… (Ctrl+C to skip; pair later with: ${command} pair)`);
  try {
    for (;;) {
      await new Promise((done) => setTimeout(done, 1500));
      const now = await call(address);
      const added = now.devices.find((d) => !known.has(d.id));
      if (added) {
        say(`✓ Paired "${added.name}".`);
        return true;
      }
      if (!now.pairing || now.pairing.code !== pairing.code) {
        say(`The code ended without a device. Try again with: ${command} pair`);
        return false;
      }
    }
  } finally {
    process.off("SIGINT", cancel);
  }
}

/** A QR code drawn with half blocks, light modules as glyphs: right way round on a dark terminal, the usual kind. */
export function qr(text: string): string {
  return renderUnicodeCompact(text, { border: 2, invert: true })
    .split("\n")
    .map((line) => `  ${line}`)
    .join("\n");
}
