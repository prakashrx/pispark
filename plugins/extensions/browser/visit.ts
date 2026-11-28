import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";

export interface Size {
  width: number;
  height: number;
}

export const SIZES = {
  phone: { width: 390, height: 844 },
  tablet: { width: 768, height: 1024 },
  desktop: { width: 1280, height: 800 },
} as const satisfies Record<string, Size>;

const NAVIGATION_MS = 30_000;
const IDLE_MS = 15 * 60_000;
const MAX_PROBLEMS = 20;

/** A size by its name, or as `1024x768`. */
export function sizeOf(text: string | undefined): Size | undefined {
  if (!text) return undefined;
  const named = SIZES[text.trim().toLowerCase() as keyof typeof SIZES];
  if (named) return named;
  const given = /^(\d{3,4})\s*[x×]\s*(\d{3,4})$/i.exec(text.trim());
  if (!given) throw new Error("Give a size as phone, tablet, desktop, or a width and height such as 1024x768.");
  return { width: Number(given[1]), height: Number(given[2]) };
}

/** What a size is called, for the model and the person. */
export function sizeName(size: Size): string {
  const name = Object.entries(SIZES).find(([, each]) => each.width === size.width && each.height === size.height)?.[0];
  return `${size.width}×${size.height}${name ? ` (${name})` : ""}`;
}

/** An address a session may open: a web address only. `localhost:5173` and `example.com` get their scheme. */
export function address(text: string): string {
  const given = text.trim();
  const local = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:\d+)?(\/|$)/i.test(given);
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(given) ? given : `${local ? "http" : "https"}://${given}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error("Give a web address, such as https://example.com or localhost:5173.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    throw new Error("Only web addresses (http and https) can be opened. Read a file with the file tools.");
  return url.href;
}

/** Browsers on the path, for machines without Edge or Chrome where Playwright looks for them. */
function onPath(): string[] {
  if (process.platform === "win32") return [];
  const folders = (process.env.PATH ?? "").split(delimiter).filter(Boolean);
  return ["chromium", "chromium-browser", "google-chrome", "google-chrome-stable"].flatMap((name) => {
    const found = folders.map((folder) => join(folder, name)).find((file) => existsSync(file));
    return found ? [found] : [];
  });
}

/** Starts a browser this machine already has: Edge, then Chrome, then a Chromium on the path. None is downloaded. */
export async function launch(): Promise<Browser> {
  const own = process.env.PISPARK_BROWSER?.trim();
  const ways = own
    ? [{ executablePath: own }]
    : [{ channel: "msedge" }, { channel: "chrome" }, ...onPath().map((executablePath) => ({ executablePath }))];
  for (const way of ways) {
    try {
      return await chromium.launch({ ...way, headless: true });
    } catch {
      // The next one may be there.
    }
  }
  throw new Error("No browser could be started on this machine. Install Chrome or Chromium to use the browser tools.");
}

const short = (text: string) => (text.length > 300 ? `${text.slice(0, 299)}…` : text);

/**
 * One browser and one page for a session. The browser starts on first use and closes when the
 * session ends or after a while unused; the next use starts it again. Each start is a clean profile
 * held in memory, so nothing is kept between starts.
 */
export class Visit {
  private browser?: Browser;
  private page?: Page;
  private idle?: NodeJS.Timeout;
  private noticed: string[] = [];
  /** Told when the browser has closed, however that came about. */
  onClose?: () => void;

  constructor(
    private readonly start: () => Promise<Browser> = launch,
    private readonly idleMs = IDLE_MS,
  ) {}

  /** The page, taken to an address. */
  async open(url: string, size?: Size): Promise<Page> {
    const page = await this.ready(size);
    // Loading a page is use: the browser is not at rest until it is done.
    clearTimeout(this.idle);
    try {
      await page.goto(url, { waitUntil: "load", timeout: NAVIGATION_MS });
    } catch (error) {
      const why = error instanceof Error ? (error.message.split("\n")[0] ?? "") : String(error);
      throw new Error(`Could not open ${url}: ${why.replace(/^page\.goto: /, "").replace(/ at http.*$/, "")}`);
    } finally {
      this.rest();
    }
    return page;
  }

  /** The page as it is now, at another size if one is given. */
  async showing(size?: Size): Promise<Page> {
    if (!this.page) throw new Error("No page is open. Open one with browser_open.");
    return this.ready(size);
  }

  /** What the page has complained of since this was last asked: console errors, failed requests and error answers. */
  problems(): string[] {
    const noticed = this.noticed;
    this.noticed = [];
    return noticed;
  }

  async close(): Promise<void> {
    clearTimeout(this.idle);
    const browser = this.browser;
    this.forget();
    await browser?.close().catch(() => {});
  }

  private forget(): void {
    const open = !!this.page;
    this.browser = undefined;
    this.page = undefined;
    this.noticed = [];
    if (open) this.onClose?.();
  }

  private async ready(size?: Size): Promise<Page> {
    clearTimeout(this.idle);
    try {
      return await this.started(size);
    } finally {
      // The clock starts when the browser is there, so a slow start is not mistaken for no use.
      this.rest();
    }
  }

  /** The browser is at rest from now: left unused for long enough, it closes. */
  private rest(): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => void this.close(), this.idleMs);
    this.idle.unref();
  }

  private async started(size?: Size): Promise<Page> {
    if (!this.page) {
      const browser = (this.browser = await this.start());
      browser.on("disconnected", () => this.browser === browser && this.forget());
      const context = await browser.newContext({ viewport: size ?? SIZES.desktop, acceptDownloads: false, serviceWorkers: "block" });
      this.page = this.watched(await context.newPage());
    } else if (size) await this.page.setViewportSize(size);
    return this.page;
  }

  private watched(page: Page): Page {
    const note = (line: string) => this.noticed.length < MAX_PROBLEMS && this.noticed.push(short(line));
    // A request that failed is told once, with its address, by the two handlers below; a browser asks for a favicon unbidden.
    page.on(
      "console",
      (message) =>
        message.type() === "error" && !message.text().startsWith("Failed to load resource") && note(`console: ${message.text()}`),
    );
    page.on("pageerror", (error) => note(`error: ${error.message}`));
    page.on("requestfailed", (request) =>
      note(`failed: ${request.method()} ${request.url()} (${request.failure()?.errorText ?? "no answer"})`),
    );
    page.on(
      "response",
      (response) =>
        response.status() >= 400 &&
        !response.url().endsWith("/favicon.ico") &&
        note(`${response.status()}: ${response.request().method()} ${response.url()}`),
    );
    return page;
  }
}
