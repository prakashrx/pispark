import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import { chromium, type Browser, type Dialog, type Page, type Request } from "playwright-core";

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
/** A page is settled when nothing has loaded or changed for this long. */
const QUIET_MS = 150;
/** A page that never goes quiet (it streams, polls or animates) is read anyway after this long. */
const SETTLE_MS = 3_000;
/** A request still open after this long is a stream, not something loading. */
const STREAM_MS = 2_000;

/** Resolves once the document has not changed for `quiet` ms, or after `limit` ms. Runs in the page, so it is text (see `LAYOUT` in look.ts). */
const UNCHANGED = `([quiet, limit]) => new Promise((done) => {
  let timer;
  const end = () => { watching.disconnect(); done(); };
  const again = () => { clearTimeout(timer); timer = setTimeout(end, quiet); };
  const watching = new MutationObserver(again);
  watching.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  again();
  setTimeout(end, limit);
})`;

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
 * One browser and one page for a session. The browser starts on first use. Left unused for a
 * while it goes to sleep: it closes and gives its memory back, and the next use starts it again at
 * the address it was on. Each start is a clean profile held in memory, so nothing is kept between
 * starts. A tab the page opens becomes the page, and closing it brings the one before back.
 */
export class Visit {
  private browser?: Browser;
  /** The page and the tabs it opened, the one in use last. */
  private pages: Page[] = [];
  private idle?: NodeJS.Timeout;
  private noticed: string[] = [];
  private dialogs: string[] = [];
  /** What is still loading, and since when. */
  private loading = new Map<Request, number>();
  /** How the next dialog is answered; without it an alert is closed and a question is declined. */
  answer?: "accept" | "dismiss";
  /** Where the page was when it was last used, to wake a sleeping browser there. */
  private where?: { url: string; size: Size };
  private woken = false;
  /** Told when the browser has closed, however that came about: asleep when a next use will wake it. */
  onClose?: (asleep: boolean) => void;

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

  /** The page as it is now, at another size if one is given. A sleeping browser wakes at the address it was on. */
  async showing(size?: Size): Promise<Page> {
    if (this.page) return this.ready(size);
    if (!this.where) throw new Error("No page is open. Open one with browser_open.");
    this.woken = true;
    return this.open(this.where.url, size ?? this.where.size);
  }

  /** Whether the browser woke since this was last asked: the page was loaded again, so what was unsaved in it is gone. */
  woke(): boolean {
    const woken = this.woken;
    this.woken = false;
    return woken;
  }

  /** Someone is looking at the page: it is in use. */
  touch(): void {
    if (this.page) this.rest();
  }

  /** Closes the browser and remembers where it was. */
  async sleep(): Promise<void> {
    clearTimeout(this.idle);
    const browser = this.browser;
    this.forget();
    await browser?.close().catch(() => {});
  }

  private get page(): Page | undefined {
    return this.pages.at(-1);
  }

  /** What the page has complained of since this was last asked: console errors, failed requests and error answers. */
  problems(): string[] {
    const noticed = this.noticed;
    this.noticed = [];
    return noticed;
  }

  /** The dialogs the page has shown since this was last asked, each with how it was answered. */
  asked(): string[] {
    const dialogs = this.dialogs;
    this.dialogs = [];
    return dialogs;
  }

  /**
   * Waits until the page has stopped loading and changing, so it is read as a person would see it.
   * False when it was still busy at the limit: a page that streams, polls or animates never stops.
   */
  async settle(): Promise<boolean> {
    const end = Date.now() + SETTLE_MS;
    const left = () => Math.max(0, end - Date.now());
    const busy = () => [...this.loading.values()].some((since) => Date.now() - since < STREAM_MS);
    for (;;) {
      const page = this.page;
      if (!page) return true;
      const was = busy();
      // A page on its way somewhere else has no document to watch: wait for the next one.
      await page
        .waitForLoadState("load", { timeout: left() })
        .then(() => page.evaluate(`(${UNCHANGED})(${JSON.stringify([QUIET_MS, left()])})`))
        .catch(() => {});
      if (!was && !busy() && page === this.page) return true;
      if (!left()) return false;
    }
  }

  /** Closes the browser for good: nothing is left to wake. */
  async close(): Promise<void> {
    const asleep = !this.page;
    this.where = undefined;
    await this.sleep();
    if (asleep) this.onClose?.(false);
  }

  private forget(): void {
    const open = !!this.page;
    this.browser = undefined;
    this.pages = [];
    this.noticed = [];
    this.dialogs = [];
    this.loading.clear();
    if (open) this.onClose?.(!!this.where);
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

  /** The browser is at rest from now: left unused for long enough, it goes to sleep. */
  private rest(): void {
    clearTimeout(this.idle);
    const page = this.page;
    if (page && page.url() !== "about:blank") this.where = { url: page.url(), size: page.viewportSize() ?? SIZES.desktop };
    this.idle = setTimeout(() => void this.sleep(), this.idleMs);
    this.idle.unref();
  }

  private async started(size?: Size): Promise<Page> {
    if (!this.page) {
      const browser = (this.browser = await this.start());
      browser.on("disconnected", () => this.browser === browser && this.forget());
      const context = await browser.newContext({ viewport: size ?? SIZES.desktop, acceptDownloads: false, serviceWorkers: "block" });
      // A tab the page opens is where its work went on: it becomes the page.
      context.on("page", (opened) => this.watched(opened));
      this.watched(await context.newPage());
    } else if (size) await this.page.setViewportSize(size);
    return this.page!;
  }

  private watched(page: Page): void {
    if (this.pages.includes(page)) return;
    // A tab the page opened starts at the size the browser began with: it takes the size the page has now.
    const size = this.page?.viewportSize();
    if (size) void page.setViewportSize(size).catch(() => {});
    this.pages.push(page);
    page.on("close", () => {
      this.pages = this.pages.filter((each) => each !== page);
      // The last one gone is the browser done with.
      if (!this.pages.length && this.browser) void this.sleep();
    });
    page.on("dialog", (dialog) => void this.answered(dialog));
    const note = (line: string) => this.noticed.length < MAX_PROBLEMS && this.noticed.push(short(line));
    page.on("request", (request) => {
      // A new page starts here: what the one before complained of is not this one's.
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) this.noticed = [];
      if (!["eventsource", "websocket"].includes(request.resourceType())) this.loading.set(request, Date.now());
    });
    page.on("requestfinished", (request) => this.loading.delete(request));
    // A request that failed is told once, with its address, by the two handlers below; a browser asks for a favicon unbidden.
    page.on(
      "console",
      (message) =>
        message.type() === "error" && !message.text().startsWith("Failed to load resource") && note(`console: ${message.text()}`),
    );
    page.on("pageerror", (error) => note(`error: ${error.message}`));
    page.on("requestfailed", (request) => {
      this.loading.delete(request);
      const why = request.failure()?.errorText ?? "no answer";
      // A request the page itself gave up, as when it leaves, is not a failure.
      if (why !== "net::ERR_ABORTED") note(`failed: ${request.method()} ${request.url()} (${why})`);
    });
    page.on(
      "response",
      (response) =>
        response.status() >= 400 &&
        !response.url().endsWith("/favicon.ico") &&
        note(`${response.status()}: ${response.request().method()} ${response.url()}`),
    );
  }

  /** A dialog stops the page until it is answered, so it is answered at once and told afterwards. */
  private async answered(dialog: Dialog): Promise<void> {
    const accept = this.answer ? this.answer === "accept" : dialog.type() === "alert";
    this.dialogs.push(`${dialog.type()} "${short(dialog.message())}": ${accept ? "accepted" : "declined"}`);
    await (accept ? dialog.accept() : dialog.dismiss()).catch(() => {});
  }
}
