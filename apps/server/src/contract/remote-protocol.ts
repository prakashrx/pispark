/**
 * Remote access: this PiSpark served to the owner's own devices, through Tailscale Serve or through
 * the owner's own address (a domain behind their nginx or Caddy), and the devices paired with it. The
 * server keeps listening on loopback; Tailscale or the proxy forwards to it. Managed from the computer
 * running PiSpark and from any paired device: every paired device is the owner's.
 */

/** What PiSpark found of Tailscale on this computer. */
export type TailscaleState =
  /** The `tailscale` command isn't there. */
  | { state: "missing" }
  /** Installed, but not running or not signed in. */
  | { state: "stopped" }
  | { state: "ready"; account: string; machine: string };

export interface RemoteDevice {
  id: string;
  name: string;
  pairedAt: string;
  lastUsed?: string;
}

/** A code that pairs one device: works once, for a few minutes. */
export interface RemotePairing {
  code: string;
  expiresAt: string;
  /** What the QR code opens on the device. */
  url: string;
}

export interface RemoteStatus {
  /** The port PiSpark listens on, on loopback: what Tailscale or the owner's proxy forwards to. */
  port: number;
  tailscale: TailscaleState;
  /** Where Tailscale serves (or would serve) this PiSpark. */
  address?: string;
  /** PiSpark accepts its paired devices at the address, and Tailscale serves it there. */
  on: boolean;
  /** Tailscale refused because Serve isn't switched on for the tailnet: the admin page that switches it on. */
  enableUrl?: string;
  /** The last attempt to turn on or off failed: what Tailscale said. */
  error?: string;
  /** The owner's own addresses PiSpark accepts besides Tailscale's (`https://pi.example.com`). */
  own: string[];
  /** What the last check of an own address found. */
  checked?: AddressCheck;
  devices: RemoteDevice[];
  pairing?: RemotePairing;
  /** The paired device asking, when it is one: it is marked "this device". */
  self?: string;
  /** Agents may offer to open a port to the owner's devices (each time, the owner says yes). */
  forwarding: boolean;
  /** Ports on this computer opened to the owner's devices, through Tailscale. */
  forwards: OpenPort[];
}

/** A port on this computer the owner's devices can open, at `address`. */
export interface OpenPort {
  port: number;
  address: string;
  /** The session that asked for it, when one did. */
  session?: string;
  since: string;
}

/** Whether an own address reaches this PiSpark through its proxy, and if not, what to change. */
export interface AddressCheck {
  address: string;
  ok: boolean;
  /** What is wrong, in a line the owner can act on. */
  problem?: string;
}

export type RemoteAction =
  | { action: "on" }
  | { action: "off" }
  | { action: "pair" }
  | { action: "cancel-pairing" }
  | { action: "remove"; device: string }
  | { action: "rename"; device: string; name: string }
  | { action: "add"; address: string }
  | { action: "drop"; address: string }
  | { action: "check"; address: string }
  | { action: "forward"; port: number }
  | { action: "unforward"; port: number }
  | { action: "forwarding"; on: boolean };

/** A port another program listens on, that could be opened to the owner's devices. */
export const validPort = (value: unknown): value is number =>
  Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 65535;

/** An own address: HTTPS, a host name and an optional port, nothing else. */
export const OWN_ADDRESS = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+(?::\d{1,5})?$/;
export const MAX_OWN_ADDRESSES = 4;

/** An address as the owner typed it, made plain (lowercase, no trailing slash); undefined if it isn't one. */
export function ownAddress(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const address = value.trim().toLowerCase().replace(/\/+$/, "");
  return address.length <= 260 && OWN_ADDRESS.test(address) ? address : undefined;
}

/** What the browser asking is: this computer, or a device at the remote address (paired or not). */
export type RemoteSelf = { remote: false } | { remote: true; device?: RemoteDevice };

export const PAIRING_CODE = /^\d{6}$/;
export const DEVICE_NAME_MAX = 60;

export function validRemoteAction(value: unknown): RemoteAction | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const v = value as Record<string, unknown>;
  const keys = Object.keys(v);
  switch (v.action) {
    case "on":
    case "off":
    case "pair":
    case "cancel-pairing":
      return keys.length === 1 ? { action: v.action } : undefined;
    case "remove":
      return keys.length === 2 && typeof v.device === "string" && /^[\w-]{1,64}$/.test(v.device)
        ? { action: "remove", device: v.device }
        : undefined;
    case "rename": {
      const name = deviceName(v.name);
      return keys.length === 3 && typeof v.device === "string" && /^[\w-]{1,64}$/.test(v.device) && name
        ? { action: "rename", device: v.device, name }
        : undefined;
    }
    case "add":
    case "drop":
    case "check": {
      const address = ownAddress(v.address);
      return keys.length === 2 && address ? { action: v.action, address } : undefined;
    }
    case "forward":
    case "unforward":
      return keys.length === 2 && validPort(v.port) ? { action: v.action, port: v.port } : undefined;
    case "forwarding":
      return keys.length === 2 && typeof v.on === "boolean" ? { action: "forwarding", on: v.on } : undefined;
  }
}

/** A device's own name for itself: trimmed, printable, short. */
export function deviceName(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const name = value.trim().replace(/\s+/g, " ");
  return name && name.length <= DEVICE_NAME_MAX && !/[\u0000-\u001f\u007f]/.test(name) ? name : undefined;
}

export function validPairRequest(value: unknown): { code: string; name: string } | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const v = value as Record<string, unknown>;
  const name = deviceName(v.name);
  if (Object.keys(v).length !== 2 || typeof v.code !== "string" || !PAIRING_CODE.test(v.code) || !name) return;
  return { code: v.code, name };
}

/**
 * The few lines that put PiSpark behind the owner's own address, for nginx and for Caddy: they pass
 * the address on (PiSpark accepts only addresses it knows), mark the request as forwarded, and keep
 * live updates flowing (no buffering, long reads).
 */
export function proxyLines(address: string, port: number): { nginx: string; caddy: string } {
  const host = new URL(address).host;
  return {
    nginx: [
      `location / {`,
      `    proxy_pass http://127.0.0.1:${port};`,
      `    proxy_http_version 1.1;`,
      `    proxy_set_header Host $host;`,
      `    proxy_set_header X-Forwarded-For $remote_addr;`,
      `    proxy_buffering off;`,
      `    proxy_read_timeout 1h;`,
      `}`,
    ].join("\n"),
    caddy: [`${host} {`, `    reverse_proxy 127.0.0.1:${port}`, `}`].join("\n"),
  };
}
