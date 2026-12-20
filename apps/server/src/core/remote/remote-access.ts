import type { IncomingMessage } from "node:http";
import { connect } from "node:net";
import type { AddressCheck, OpenPort, RemoteStatus } from "../../contract/remote-protocol.js";
import { RuntimeError } from "../runtime/errors.js";
import { RemoteDevices } from "./devices.js";
import { startForwarder, type Forwarder } from "./forwarder.js";
import { Tailscale, type TailscaleCli } from "./tailscale.js";

/** An open port closes after this long without a request. */
const IDLE_MS = 2 * 60 * 60_000;
/** An open port closes once nothing has listened on it at this many checks in a row (one a minute). */
const GONE_CHECKS = 2;
/** When an open port closes, in words for the agent and the person. */
export const CLOSES =
  "It closes when nothing listens on the port any more (the server stopped), when its session is archived, when the person closes it in Settings › Remote access, after two hours unused, or when PiSpark stops.";
/** At most this many ports open at once. */
const MAX_OPEN = 8;

/** What opening a port came to: its address, or why not, in words for the person or the agent. */
export type OpenAnswer = { ok: true; port: OpenPort; already: boolean } | { ok: false; text: string };

/** Opening ports, as a session's tool sees it (`pispark_forward`). */
export interface Forwarding {
  /** Whether a port can be opened now; if not, why, and what to do instead. */
  ready(port: number): Promise<{ ok: true } | { ok: false; text: string }>;
  isOpen(port: number): boolean;
  open(port: number, session?: string): Promise<OpenAnswer>;
  close(port: number): Promise<boolean>;
  /** Closes the ports a session opened (it is archived). */
  closeSession(session: string): Promise<void>;
}

/**
 * The HTTPS port Tailscale serves a PiSpark on: 443 for the usual port 3000 (a plain address), the
 * PiSpark's own port for any other install, so installs side by side never share an address.
 */
const httpsPortFor = (port: number) => (port === 3000 ? 443 : port);
export const addressFor = (dnsName: string, port: number) => {
  const https = httpsPortFor(port);
  return `https://${dnsName}${https === 443 ? "" : `:${https}`}`;
};

/** What a pairing QR opens: the address's pair page, with the code and the server's name after `#`, never sent to a server. */
export const pairingLink = (address: string, code: string, name?: string): string =>
  `${address}/pair#${new URLSearchParams({ code, ...(name ? { name } : {}) }).toString()}`;

/** How long a check of an own address waits for it to answer. */
const CHECK_MS = 8000;

/**
 * Remote access: turning Tailscale Serve on and off for this PiSpark, the owner's own addresses,
 * pairing codes, and the paired devices. PiSpark accepts Tailscale's address only while it is on, and
 * an own address while it is listed; turning Tailscale off forgets its address before Tailscale stops
 * serving, so nothing more is let in from that moment.
 */
export class RemoteAccess {
  readonly devices: RemoteDevices;
  private enableUrl?: string;
  private error?: string;
  private checked?: AddressCheck;
  private changing = false;
  /** Ports opened to the owner's devices: the forwarder, its address, who asked, when it was last used. */
  private readonly opened = new Map<number, { forwarder: Forwarder; open: OpenPort; used: number; gone: number }>();
  /** The port PiSpark itself listens on, once it does. */
  private own?: number;
  private idle?: ReturnType<typeof setInterval>;
  constructor(
    file: string,
    private readonly cli: TailscaleCli = new Tailscale(),
    now?: () => number,
    /** How an own address is asked whether it reaches this PiSpark; replaced in tests. */
    private readonly probe: (url: string, signal: AbortSignal) => Promise<Response> = (url, signal) => fetch(url, { signal }),
  ) {
    this.devices = new RemoteDevices(file, now);
  }

  /**
   * `target`: where Tailscale proxies to, this server's own loopback address. `origin`: the address a
   * paired device asks from, which its pairing link then uses too. `name`: what this PiSpark is called,
   * carried in the pairing link so a device can say which server it pairs with.
   */
  async status(port: number, target: string, asking?: { origin?: string; device?: string }, name?: string): Promise<RemoteStatus> {
    const info = await this.cli.info();
    const address = info.dnsName ? addressFor(info.dnsName, port) : undefined;
    const on = !!info.dnsName && this.devices.address === address && (await this.cli.serving(info.dnsName, httpsPortFor(port), target));
    const own = this.devices.own;
    const where = asking?.origin ?? (on ? address : own[0]);
    const pairing = where ? this.devices.currentPairing() : undefined;
    return {
      port,
      tailscale: info.state,
      ...(address ? { address } : {}),
      on,
      ...(this.enableUrl && !on ? { enableUrl: this.enableUrl } : {}),
      ...(this.error ? { error: this.error } : {}),
      own,
      ...(this.checked && own.includes(this.checked.address) ? { checked: this.checked } : {}),
      devices: this.devices.list(),
      ...(pairing ? { pairing: { ...pairing, url: pairingLink(where!, pairing.code, name) } } : {}),
      ...(asking?.device ? { self: asking.device } : {}),
      forwarding: this.devices.forwarding,
      forwards: [...this.opened.values()].map((each) => each.open),
    };
  }

  async turnOn(port: number, target: string): Promise<void> {
    await this.change(async () => {
      const info = await this.cli.info();
      if (info.state.state !== "ready" || !info.dnsName) throw new RuntimeError("unsupported");
      const result = await this.cli.serve(httpsPortFor(port), target);
      this.enableUrl = !result.ok && "enableUrl" in result ? result.enableUrl : undefined;
      this.error = !result.ok && "error" in result ? result.error : undefined;
      if (result.ok) this.devices.setAddress(addressFor(info.dnsName, port));
    });
  }

  async turnOff(port: number): Promise<void> {
    await this.change(async () => {
      this.devices.setAddress(undefined);
      if (!this.devices.own.length) this.devices.cancelPairing();
      this.enableUrl = undefined;
      try {
        await this.cli.stop(httpsPortFor(port));
        this.error = undefined;
      } catch (error) {
        // PiSpark already refuses the address; say that Tailscale may still be serving it.
        this.error = `PiSpark no longer accepts the address, but Tailscale didn’t stop serving it: ${(error as Error).message}`;
      }
    });
  }

  /** Accepts an own address from now on, and checks it reaches this PiSpark. */
  async addOwn(address: string, port: number): Promise<void> {
    this.devices.addOwn(address);
    await this.check(address, port);
  }

  /** Stops accepting an own address. The last way in gone, a code showing ends too. */
  dropOwn(address: string): void {
    this.devices.dropOwn(address);
    if (this.checked?.address === address) this.checked = undefined;
    if (!this.devices.address && !this.devices.own.length) this.devices.cancelPairing();
  }

  /**
   * Asks the address, from this computer, whether it reaches this PiSpark through its proxy: what comes
   * back says what to change (a proxy that doesn't pass the address, one that can't reach PiSpark,
   * something else answering).
   */
  async check(address: string, port: number): Promise<AddressCheck> {
    if (!this.devices.own.includes(address)) throw new RuntimeError("not-found");
    let checked: AddressCheck;
    try {
      const response = await this.probe(`${address}/api/remote/me`, AbortSignal.timeout(CHECK_MS));
      const body = await response.text();
      let self: unknown;
      try {
        self = JSON.parse(body);
      } catch {
        /* not PiSpark's answer */
      }
      if (response.ok && (self as { remote?: unknown })?.remote === true) checked = { address, ok: true };
      else if (response.status === 403 && (self as { error?: unknown })?.error === "forbidden")
        checked = {
          address,
          ok: false,
          problem: "The proxy reaches PiSpark but doesn’t pass the address on. In nginx add: proxy_set_header Host $host;",
        };
      else if ([502, 503, 504].includes(response.status))
        checked = { address, ok: false, problem: `The proxy answers but can’t reach PiSpark: point it at http://127.0.0.1:${port}` };
      else if (response.ok && (self as { remote?: unknown })?.remote === false)
        checked = { address, ok: false, problem: "The proxy passes the address as this computer’s own. Pass the host name instead." };
      else checked = { address, ok: false, problem: `Something else answers at this address (it said ${response.status}), not PiSpark.` };
    } catch {
      checked = {
        address,
        ok: false,
        problem:
          "PiSpark couldn’t reach this address from this computer. Check its DNS name, the proxy and its certificate, or open it on your phone to see.",
      };
    }
    this.checked = checked;
    return checked;
  }

  /** A pairing code; only while some address accepts devices, since the code is used there. */
  startPairing() {
    if (!this.devices.address && !this.devices.own.length) throw new RuntimeError("unsupported");
    return this.devices.startPairing();
  }

  /**
   * PiSpark listens on `port`. Ports Tailscale still serves from before a restart are stopped:
   * nothing forwards them any more.
   */
  async listening(port: number): Promise<void> {
    this.own = port;
    const stale = this.devices.forwarded;
    if (!stale.length) return;
    this.devices.setForwarded([]);
    for (const each of stale) await this.cli.stop(each).catch(() => {});
  }

  isOpen(port: number): boolean {
    return this.opened.has(port);
  }

  /** Whether `port` can be opened to the owner's devices now; if not, why, and what to do instead. */
  async ready(port: number): Promise<{ ok: true } | { ok: false; text: string }> {
    if (!this.devices.forwarding) return { ok: false, text: "Opening ports is switched off in Settings › Remote access." };
    if (port === this.own) return { ok: false, text: "That is PiSpark itself: it reaches the person's devices through remote access." };
    const info = await this.cli.info();
    if (info.state.state !== "ready" || !info.dnsName)
      return {
        ok: false,
        text: `Ports open to the person's devices through Tailscale, which isn't set up here. From their computer, through SSH: ssh -N -L ${port}:127.0.0.1:${port} you@<server>, then open http://127.0.0.1:${port}`,
      };
    if (port === 443 || (this.own !== undefined && port === httpsPortFor(this.own)))
      return { ok: false, text: `Port ${port} is PiSpark's own address on Tailscale. Run it on another port.` };
    if (!(await listens(port))) return { ok: false, text: `Nothing answers on port ${port} yet. Start it first, then open it.` };
    if (await isPiSpark(port))
      return {
        ok: false,
        text: "That is another PiSpark. It has remote access of its own: turn it on there (Settings › Remote access, or its pispark remote) and pair the device with it.",
      };
    return { ok: true };
  }

  /**
   * Opens `port` to the owner's devices: Tailscale serves `https://<computer>.ts.net:<port>` to a
   * forwarder that lets in only their devices. Opening one that is open answers with it.
   */
  async open(port: number, session?: string): Promise<OpenAnswer> {
    const known = this.opened.get(port);
    if (known) return { ok: true, port: known.open, already: true };
    const ready = await this.ready(port);
    if (!ready.ok) return ready;
    if (this.opened.size >= MAX_OPEN)
      return { ok: false, text: `${MAX_OPEN} ports are open already. Close one in Settings › Remote access first.` };
    const info = await this.cli.info();
    const account = info.state.state === "ready" ? info.state.account : "";
    const address = `https://${info.dnsName}:${port}`;
    let entry: { forwarder: Forwarder; open: OpenPort; used: number; gone: number } | undefined;
    const forwarder = await startForwarder(
      port,
      address,
      (request) => this.mine(request, account),
      () => {
        if (entry) entry.used = Date.now();
      },
    );
    const served = await this.cli.serve(port, `http://127.0.0.1:${forwarder.port}`);
    if (!served.ok) {
      await forwarder.close();
      if ("enableUrl" in served)
        return {
          ok: false,
          text: `Tailscale Serve isn't switched on for the tailnet yet. The person switches it on here: ${served.enableUrl}`,
        };
      return {
        ok: false,
        text: /access denied|operator|sudo/i.test(served.error)
          ? "Tailscale doesn't let PiSpark serve yet. On the server, once: sudo tailscale set --operator=$USER"
          : `Tailscale didn't open it: ${served.error}`,
      };
    }
    entry = {
      forwarder,
      used: Date.now(),
      gone: 0,
      open: { port, address, ...(session ? { session } : {}), since: new Date().toISOString() },
    };
    this.opened.set(port, entry);
    this.devices.setForwarded([...this.opened.keys()]);
    this.idle ??= setInterval(() => void this.sweep(), 60_000);
    this.idle.unref?.();
    return { ok: true, port: entry.open, already: false };
  }

  /** Closes an open port: Tailscale stops serving it, then the forwarder ends. */
  async close(port: number): Promise<boolean> {
    const entry = this.opened.get(port);
    if (!entry) return false;
    this.opened.delete(port);
    this.devices.setForwarded([...this.opened.keys()]);
    await this.cli.stop(port).catch(() => {});
    await entry.forwarder.close();
    if (!this.opened.size && this.idle) {
      clearInterval(this.idle);
      this.idle = undefined;
    }
    return true;
  }

  /** Every open port closes (PiSpark is stopping). */
  async closeAll(): Promise<void> {
    for (const port of [...this.opened.keys()]) await this.close(port);
  }

  /** Closes the ports a session opened (it is archived): what it served is no longer anyone's to open. */
  async closeSession(session: string): Promise<void> {
    for (const [port, entry] of [...this.opened]) if (entry.open.session === session) await this.close(port);
  }

  /**
   * The minute's check: a port nothing has listened on for two checks closes (its server stopped:
   * another program later on that port is opened afresh, with the person's yes), and so does one
   * unused for two hours.
   */
  async sweep(): Promise<void> {
    for (const [port, entry] of [...this.opened]) {
      entry.gone = (await listens(port)) ? 0 : entry.gone + 1;
      if (entry.gone >= GONE_CHECKS || Date.now() - entry.used > IDLE_MS) await this.close(port);
    }
  }

  /**
   * A request to an open port from the owner: their Tailscale account (Tailscale says who on the
   * tailnet asks), or a device paired with PiSpark (its cookie comes along: cookies don't keep to a port).
   */
  private mine(request: IncomingMessage, account: string): boolean {
    const login = request.headers["tailscale-user-login"];
    if (account && typeof login === "string" && login.toLowerCase() === account.toLowerCase()) return true;
    if (this.own === undefined) return false;
    const name = `__Host-pispark-${this.own}=`;
    const token = (request.headers.cookie ?? "")
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(name))
      ?.slice(name.length);
    return !!token && /^[\w-]{43}$/.test(token) && !!this.devices.device(token);
  }

  private async change(work: () => Promise<void>) {
    if (this.changing) throw new RuntimeError("busy");
    this.changing = true;
    try {
      await work();
    } finally {
      this.changing = false;
    }
  }
}

/** Whether something listens on `port` on loopback. */
function listens(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(port, "127.0.0.1");
    const done = (yes: boolean) => {
      socket.destroy();
      resolve(yes);
    };
    socket.setTimeout(1500, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

/** Whether a PiSpark answers on `port`: it has remote access of its own, and refuses forwarded requests as itself. */
async function isPiSpark(port: number): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1500) });
    const body = (await response.json()) as { service?: unknown };
    return body.service === "pispark";
  } catch {
    return false;
  }
}
