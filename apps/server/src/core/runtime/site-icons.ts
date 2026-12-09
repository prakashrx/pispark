import { fetchPublic } from "./public-fetch.js";

/** A picture to show for something on the web: its bytes and type. */
export interface SiteIcon {
  type: string;
  body: Buffer;
}

const IMAGE_LIMIT = 256 * 1024;
const PAGE_LIMIT = 512 * 1024;
const KEEP = 300;
const DAY_MS = 24 * 60 * 60 * 1000;
const IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/svg+xml",
  "image/x-icon",
  "image/vnd.microsoft.icon",
]);

/** The icon links a page names, the larger and the apple-touch ones first. */
export function iconLinks(html: string, base: string): string[] {
  const links: { href: string; rank: number }[] = [];
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = /\brel\s*=\s*["']?([^"'>]+)/i.exec(tag)?.[1]?.toLowerCase() ?? "";
    const href = /\bhref\s*=\s*["']?([^"'\s>]+)/i.exec(tag)?.[1];
    if (!href || !/\bicon\b/.test(rel)) continue;
    const size = Number(/\bsizes\s*=\s*["']?(\d+)/i.exec(tag)?.[1] ?? 0);
    const rank = (rel.includes("apple-touch") ? 180 : 0) + size + (/\.svg(\?|$)/i.test(href) ? 120 : 0);
    try {
      links.push({ href: new URL(href, base).href, rank });
    } catch {
      /* not an address */
    }
  }
  return links.sort((a, b) => b.rank - a.rank).map((link) => link.href);
}

/**
 * Icons for things on the web, found once and kept a day: a picture given for it, else the icon
 * its site names, else the site's `/favicon.ico`. Only public https addresses are read, and only
 * pictures up to 256 KiB are kept.
 */
export class SiteIcons {
  private readonly kept = new Map<string, { icon?: SiteIcon; at: number }>();
  private readonly finding = new Map<string, Promise<SiteIcon | undefined>>();

  /** `fetch` reads an address of the web; the public web by default. */
  constructor(private readonly fetch: typeof fetchPublic = fetchPublic) {}

  /** The icon for `key`, from `pictures` (image addresses) tried first, then each site in `sites`. */
  async icon(key: string, pictures: string[], sites: string[]): Promise<SiteIcon | undefined> {
    const kept = this.kept.get(key);
    if (kept && Date.now() - kept.at < DAY_MS) return kept.icon;
    const running = this.finding.get(key);
    if (running) return running;
    const finding = this.find(pictures, sites).finally(() => this.finding.delete(key));
    this.finding.set(key, finding);
    const icon = await finding;
    if (this.kept.size >= KEEP) this.kept.delete(this.kept.keys().next().value!);
    this.kept.set(key, { ...(icon ? { icon } : {}), at: Date.now() });
    return icon;
  }

  private async find(pictures: string[], sites: string[]): Promise<SiteIcon | undefined> {
    for (const picture of pictures) {
      const icon = await this.picture(picture);
      if (icon) return icon;
    }
    for (const site of sites) {
      const page = await this.fetch(site, PAGE_LIMIT);
      const named = page?.type === "text/html" ? iconLinks(page.body.toString("utf8"), page.url).slice(0, 3) : [];
      let origin: string;
      try {
        origin = new URL(page?.url ?? site).origin;
      } catch {
        continue;
      }
      for (const link of [...named, `${origin}/favicon.ico`]) {
        const icon = await this.picture(link);
        if (icon) return icon;
      }
    }
    return undefined;
  }

  private async picture(address: string): Promise<SiteIcon | undefined> {
    const got = await this.fetch(address, IMAGE_LIMIT);
    if (!got || !got.body.length) return undefined;
    const type = IMAGE_TYPES.has(got.type) ? got.type : sniff(got.body);
    return type ? { type, body: got.body } : undefined;
  }
}

/** A picture's type from its first bytes, for servers that send pictures as something else. */
function sniff(body: Buffer): string | undefined {
  if (body.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (body[0] === 0xff && body[1] === 0xd8) return "image/jpeg";
  if (body.subarray(0, 4).equals(Buffer.from([0, 0, 1, 0]))) return "image/x-icon";
  if (body.subarray(0, 3).toString() === "GIF") return "image/gif";
  return undefined;
}
