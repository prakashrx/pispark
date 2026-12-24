import { isIP } from "node:net";

const MAX_SOURCE_URL = 1_500;

/** Only public web addresses go to a search service, and only those come back as sources. */
export function webUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > MAX_SOURCE_URL) return undefined;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.port ||
      !host.includes(".") ||
      isIP(host) ||
      /(?:^|\.)(?:local|localhost|internal|home\.arpa|ts\.net)$/.test(host) ||
      url.href.length > MAX_SOURCE_URL
    )
      return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}
