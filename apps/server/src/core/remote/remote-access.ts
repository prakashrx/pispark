import type { AddressCheck, RemoteStatus } from "../../contract/remote-protocol.js";
import { RuntimeError } from "../runtime/errors.js";
import { RemoteDevices } from "./devices.js";
import { Tailscale, type TailscaleCli } from "./tailscale.js";

/**
 * The HTTPS port Tailscale serves a PiSpark on: 443 for the usual port 3000 (a plain address), the
 * PiSpark's own port for any other install, so installs side by side never share an address.
 */
const httpsPortFor = (port: number) => (port === 3000 ? 443 : port);
export const addressFor = (dnsName: string, port: number) => {
  const https = httpsPortFor(port);
  return `https://${dnsName}${https === 443 ? "" : `:${https}`}`;
};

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
   * paired device asks from, which its pairing link then uses too.
   */
  async status(port: number, target: string, asking?: { origin?: string; device?: string }): Promise<RemoteStatus> {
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
      ...(pairing ? { pairing: { ...pairing, url: `${where}/pair#${pairing.code}` } } : {}),
      ...(asking?.device ? { self: asking.device } : {}),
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
