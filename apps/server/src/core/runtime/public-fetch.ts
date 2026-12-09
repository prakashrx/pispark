import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * Fetching from the public web on the person's behalf, for addresses that come from elsewhere (a
 * registry's entries): https only, never this computer or its private network, a few redirects at
 * most, a time limit and a size limit. What comes back is untrusted bytes.
 */

const TIMEOUT_MS = 6_000;
const REDIRECTS = 3;

/** A loopback, private, link-local or otherwise not-public address. */
export function isPrivateAddress(address: string): boolean {
  if (isIP(address) === 6) {
    const a = address.toLowerCase();
    if (a === "::" || a === "::1") return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a);
    if (mapped) return isPrivateAddress(mapped[1]!);
    return /^(fc|fd|fe[89ab])/.test(a);
  }
  const [a = 0, b = 0] = address.split(".").map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

async function publicUrl(address: string): Promise<URL | undefined> {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" || url.username || url.password) return undefined;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host)
    ? [host]
    : await lookup(host, { all: true }).then(
        (all) => all.map((each) => each.address),
        () => [],
      );
  return addresses.length && !addresses.some(isPrivateAddress) ? url : undefined;
}

/** The body of a public https address, up to `limit` bytes, with its content type; undefined when it can't be had. */
export async function fetchPublic(address: string, limit: number): Promise<{ type: string; body: Buffer; url: string } | undefined> {
  let next = address;
  for (let hop = 0; hop <= REDIRECTS; hop++) {
    const url = await publicUrl(next);
    if (!url) return undefined;
    let response: Response;
    try {
      response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { "user-agent": "PiSpark" } });
    } catch {
      return undefined;
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => {});
      if (!location) return undefined;
      next = new URL(location, url).href;
      continue;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => {});
      return undefined;
    }
    if (Number(response.headers.get("content-length") ?? 0) > limit) {
      await response.body.cancel().catch(() => {});
      return undefined;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.byteLength;
        if (size > limit) return undefined;
        chunks.push(Buffer.from(chunk));
      }
    } catch {
      return undefined;
    }
    return {
      type: (response.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase(),
      body: Buffer.concat(chunks),
      url: url.href,
    };
  }
  return undefined;
}
