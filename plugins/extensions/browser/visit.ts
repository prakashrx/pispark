import { existsSync, readdirSync } from "node:fs";
import { isIPv4 } from "node:net";
import { homedir } from "node:os";
import { basename, delimiter, join, parse } from "node:path";
import {
  chromium,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Dialog,
  type Download,
  type Page,
  type Request,
  type Response,
} from "playwright-core";

export interface Size {
  width: number;
  height: number;
}

export const SIZES = {
  phone: { width: 390, height: 844 },
  tablet: { width: 768, height: 1024 },
  desktop: { width: 1280, height: 800 },
} as const satisfies Record<string, Size>;

/** A window as narrow as a tablet or a phone is a touch device, as those are. */
export const touch = (size: Size) => size.width <= SIZES.tablet.width;

export const NAVIGATION_MS = 30_000;
const IDLE_MS = 15 * 60_000;
const MAX_PROBLEMS_NOTICED = 20;
/** A page is settled when nothing has loaded or changed for this long. */
const QUIET_MS = 150;
/** A page that has just loaded is given longer: it may draw itself a moment after it arrives. */
const LOADED_QUIET_MS = 400;
/** A page that never goes quiet (it streams, polls or animates) is read anyway after this long. */
const SETTLE_MS = 3_000;
/** A request still open after this long is a stream, not something loading. */
const STREAM_MS = 2_000;
/** A file still coming after this long is given up. */
const DOWNLOAD_MS = 60_000;

/** Resolves once the document has not changed for `quiet` ms and nothing is moving to its place (an endless animation is not waited for), or after `limit` ms. Runs in the page, so it is text (see `LAYOUT` in look.ts). */
const UNCHANGED = `([quiet, limit]) => new Promise((done) => {
  let timer;
  const end = () => { clearTimeout(timer); watching.disconnect(); done(); };
  const moving = () => document.getAnimations().some((each) => each.playState === "running" && each.effect?.getComputedTiming().endTime < Infinity);
  const again = () => { clearTimeout(timer); timer = setTimeout(() => (moving() ? again() : end()), quiet); };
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

/** Whether an address is on this machine or its own network: a page someone here is building, not a site on the web. */
export function own(url: string): boolean {
  const host = new URL(url).hostname;
  return (
    !/[.:]/.test(host) ||
    /\.(localhost|local|internal|ts\.net)$/.test(host) ||
    (isIPv4(host) && /^(127|10|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(host)) ||
    host === "[::1]"
  );
}

/** The browser's own name for itself, as it is on a phone: sites send a phone's page to a browser that says it is on one. */
async function phoneAgent(browser: Browser): Promise<string> {
  const asking = await browser.newBrowserCDPSession();
  const { userAgent } = await asking.send("Browser.getVersion");
  await asking.detach();
  return userAgent.replace(/\([^)]*\)/, "(Linux; Android 10; K)").replace(" Safari/", " Mobile Safari/");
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

/** Where Playwright keeps the browsers it downloads, as Playwright itself decides it. */
function playwrightCache(): string {
  const given = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (given && given !== "0") return given;
  const home = homedir();
  const caches =
    process.platform === "win32"
      ? process.env.LOCALAPPDATA || join(home, "AppData", "Local")
      : process.platform === "darwin"
        ? join(home, "Library", "Caches")
        : process.env.XDG_CACHE_HOME || join(home, ".cache");
  return join(caches, "ms-playwright");
}

/** The program in each kind of Chromium Playwright downloads, inside its one platform folder. */
const CHROMIUM_PROGRAMS = [
  "chrome-headless-shell",
  "chrome-headless-shell.exe",
  "chrome",
  "chrome.exe",
  join("Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"),
];

/** The Chromiums `playwright install` has put in Playwright's cache, newest first, whatever version this Playwright expects. */
export function cached(folder = playwrightCache()): string[] {
  const list = (dir: string) => {
    try {
      return readdirSync(dir);
    } catch {
      return [];
    }
  };
  return list(folder)
    .map((name) => ({ name, revision: Number(/^chromium(?:_headless_shell)?-(\d+)$/.exec(name)?.[1]) }))
    .filter(({ revision }) => revision > 0)
    .sort((a, b) => b.revision - a.revision)
    .flatMap(({ name }) =>
      list(join(folder, name)).flatMap((platform) => CHROMIUM_PROGRAMS.map((program) => join(folder, name, platform, program))),
    )
    .filter((file) => existsSync(file));
}

/**
 * Starts a browser this machine already has: the one the agent's Browser setting names (or
 * `PISPARK_BROWSER`), else Edge, then Chrome, then a Chromium on the path, then the Chromium
 * Playwright downloaded for itself (the version it expects, else the newest in its cache). None is
 * downloaded.
 */
export async function launch(chosen?: string): Promise<Browser> {
  const own = chosen?.trim() || process.env.PISPARK_BROWSER?.trim();
  const ways = own
    ? [{ executablePath: own }]
    : [
        { channel: "msedge" },
        { channel: "chrome" },
        ...onPath().map((executablePath) => ({ executablePath })),
        {}, // Playwright's own Chromium, the version it expects
        ...cached().map((executablePath) => ({ executablePath })),
      ];
  for (const way of ways) {
    try {
      return await chromium.launch({ ...way, headless: true });
    } catch {
      // The next one may be there.
    }
  }
  throw new Error(
    own
      ? `The browser at ${own} could not be started. Check the Browser setting (or PISPARK_BROWSER), or leave it empty to use Edge or Chrome.`
      : "No browser could be started on this machine. Install Chrome or Chromium (or run `npx playwright install chromium`) to use the browser tools.",
  );
}

const short = (text: string) => (text.length > 300 ? `${text.slice(0, 299)}…` : text);

/**
 * One browser serves every session of this PiSpark that needs one, because a browser is heavy and a
 * window in it is not. Each session has a window to itself (a browser context) with its own
 * cookies, storage and cache, so sessions share the browser's memory and nothing else. The browser
 * closes with its last window. It is kept on the global object so that it is one however many times
 * this file is loaded.
 */
const HELD = Symbol.for("pispark.browser");
const held = ((globalThis as { [HELD]?: { browser?: Promise<Browser>; windows: number } })[HELD] ??= { windows: 0 });

/** A window of the session's own in the shared browser, which is started if it is not running. */
async function enter(start: () => Promise<Browser>, options: BrowserContextOptions): Promise<BrowserContext> {
  held.windows += 1;
  try {
    if (!held.browser) {
      const starting = (held.browser = start());
      const gone = () => void (held.browser === starting && (held.browser = undefined));
      starting.then((browser) => browser.on("disconnected", gone), gone);
    }
    const browser = await held.browser;
    const context = await browser.newContext(options.isMobile ? { ...options, userAgent: await phoneAgent(browser) } : options);
    context.on("close", leave);
    return context;
  } catch (error) {
    leave();
    throw error;
  }
}

function leave(): void {
  held.windows -= 1;
  if (held.windows || !held.browser) return;
  const closing = held.browser;
  held.browser = undefined;
  void closing.then(
    (browser) => browser.close(),
    () => {},
  );
}

/**
 * A session's window in the browser, and its one page. The window opens on first use. Left unused
 * for a while it goes to sleep: it closes and gives its memory back, and the next use opens it
 * again at the address it was on. Each window is a clean profile held in memory, so nothing is kept
 * between them. A tab the page opens becomes the page, and closing it brings the one before back.
 */
export class Visit {
  private context?: BrowserContext;
  /** The sign-ins a page keeps when it moves to a window of the other kind (see `device`). */
  private carried?: Awaited<ReturnType<BrowserContext["storageState"]>>;
  /** The page and the tabs it opened, the one in use last. */
  private pages: Page[] = [];
  private idle?: NodeJS.Timeout;
  private noticed: { line: string; refused: boolean }[] = [];
  private downloads: Promise<string>[] = [];
  private dialogs: string[] = [];
  /** What is still loading, and since when. */
  private loading = new Map<Request, number>();
  /** The page has loaded since it last settled. */
  private fresh = false;
  /** How the next dialog is answered; without it an alert is closed and a question is declined. */
  answer?: "accept" | "dismiss";
  /** Where the page was when it was last used, to wake a sleeping browser there. */
  private where?: { url: string; size: Size };
  private loaded?: "sleep" | "device";
  /** Told when the browser has closed, however that came about: asleep when a next use will wake it. */
  onClose?: (asleep: boolean) => void;
  /** The size a first page opens at when none is asked for: the person's screen, once it is known. */
  usual: Size = SIZES.desktop;

  constructor(
    private readonly start: () => Promise<Browser> = launch,
    private readonly idleMs = IDLE_MS,
    /** Where the files a page sends are saved. Without one they are refused. */
    private readonly folder?: () => string,
  ) {}

  /** The page, taken to an address. */
  async open(url: string, size?: Size): Promise<Page> {
    const page = await this.ready(size, false);
    // Loading a page is use: the browser is not at rest until it is done.
    clearTimeout(this.idle);
    try {
      await page.goto(url, { waitUntil: "load", timeout: NAVIGATION_MS });
    } catch (error) {
      const why = error instanceof Error ? (error.message.split("\n")[0] ?? "") : String(error);
      // The address is a file, not a page: it is on its way, and the page stays where it was.
      if (why.includes("Download is starting")) return page;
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
    this.loaded = "sleep";
    return this.open(this.where.url, size ?? this.where.size);
  }

  /**
   * Why the page was loaded again since this was last asked, if it was: the browser woke from sleep,
   * or the page moved to another kind of device. Either way what was unsaved in it is gone.
   */
  again(): "sleep" | "device" | undefined {
    const loaded = this.loaded;
    this.loaded = undefined;
    return loaded;
  }

  /** Someone is looking at the page: it is in use. */
  touch(): void {
    if (this.page) this.rest();
  }

  /** Closes the window and remembers where it was. */
  /** Empties the password fields of the page and its frames; says whether any had something in it. */
  async blank(): Promise<boolean> {
    const emptied = await Promise.all(
      (this.page?.frames() ?? []).map((frame) =>
        frame
          .evaluate<boolean>(
            `[...document.querySelectorAll("input[type=password]")].filter((field) => field.value && !(field.value = "")).length > 0`,
          )
          .catch(() => false),
      ),
    );
    return emptied.includes(true);
  }

  async sleep(): Promise<void> {
    clearTimeout(this.idle);
    const context = this.context;
    this.forget();
    await context?.close().catch(() => {});
  }

  private get page(): Page | undefined {
    return this.pages.at(-1);
  }

  /**
   * What the page has complained of since this was last asked: console errors, failed requests and
   * error answers. With `all` off, only what the site refused, which changes what the page shows.
   */
  problems(all: boolean): string[] {
    const told = this.noticed.filter((each) => all || each.refused);
    this.noticed = this.noticed.filter((each) => !told.includes(each));
    return told.map((each) => each.line);
  }

  /** The files the page has sent since this was last asked, once they are here: where each was saved, or why it was not. */
  async files(): Promise<string[]> {
    return Promise.all(this.downloads.splice(0));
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
   * What a page does on a timer cannot be seen coming: one that fills itself in later than a moment
   * after it loads looks finished before it is.
   */
  async settle(): Promise<boolean> {
    const end = Date.now() + SETTLE_MS;
    const quiet = this.fresh ? LOADED_QUIET_MS : QUIET_MS;
    this.fresh = false;
    const left = () => Math.max(0, end - Date.now());
    const busy = () => [...this.loading.values()].some((since) => Date.now() - since < STREAM_MS);
    for (;;) {
      const page = this.page;
      if (!page) return true;
      const was = busy();
      // A page on its way somewhere else has no document to watch: wait for the next one.
      await page
        .waitForLoadState("load", { timeout: left() })
        .then(() => page.evaluate(`(${UNCHANGED})(${JSON.stringify([quiet, left()])})`))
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
    this.context = undefined;
    this.pages = [];
    this.noticed = [];
    this.dialogs = [];
    this.downloads = [];
    this.loading.clear();
    // A page on its way to another window has not closed.
    if (open && !this.carried) this.onClose?.(!!this.where);
  }

  /** The page, at a size if one is given. With `stay` it is still on its address afterwards, whatever the size took. */
  private async ready(size?: Size, stay = true): Promise<Page> {
    clearTimeout(this.idle);
    try {
      const now = this.page?.viewportSize();
      return size && now && touch(size) !== touch(now) ? await this.device(size, stay) : await this.started(size);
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

  /**
   * A phone has touch and a desktop has a mouse, and a window is one or the other from its start.
   * So a change between the two moves the page to a new window, with its sign-ins, and loads it again.
   */
  private async device(size: Size, stay: boolean): Promise<Page> {
    const url = this.page!.url();
    this.carried = await this.context!.storageState();
    await this.sleep();
    const page = await this.started(size);
    if (stay) {
      this.loaded = "device";
      await page.goto(url, { waitUntil: "load", timeout: NAVIGATION_MS });
    }
    return page;
  }

  private async started(size?: Size): Promise<Page> {
    if (!this.page) {
      const viewport = size ?? this.usual;
      const carried = this.carried;
      this.carried = undefined;
      const context = (this.context = await enter(this.start, {
        viewport,
        acceptDownloads: !!this.folder,
        serviceWorkers: "block",
        ...(touch(viewport) ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}),
        ...(carried ? { storageState: carried } : {}),
      }));
      // The browser may close under the window, as when it crashes.
      context.on("close", () => this.context === context && this.forget());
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
      if (!this.pages.length && this.context) void this.sleep();
    });
    page.on("dialog", (dialog) => void this.answered(dialog));
    page.on("download", (download) => this.folder && this.downloads.push(saved(download, this.folder())));
    const note = (line: string, refused = false) =>
      this.noticed.filter((each) => each.refused === refused).length < MAX_PROBLEMS_NOTICED &&
      this.noticed.push({ line: short(line), refused });
    page.on("request", (request) => {
      // A new page starts here: what the one before complained of is not this one's.
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
        this.noticed = [];
        this.fresh = true;
      }
      if (!["eventsource", "websocket"].includes(request.resourceType())) this.loading.set(request, Date.now());
    });
    page.on("requestfinished", (request) => this.loading.delete(request));
    // A page's own request is done loading once it is answered: a stream stays open after that, and the
    // browser never says a `keepalive` one finished.
    page.on("response", (response) => {
      const request = response.request();
      if (["fetch", "xhr"].includes(request.resourceType())) this.loading.delete(request);
    });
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
        note(`${response.status()}: ${response.request().method()} ${response.url()}`, refused(page, response)),
    );
  }

  /** A dialog stops the page until it is answered, so it is answered at once and told afterwards. */
  private async answered(dialog: Dialog): Promise<void> {
    const accept = this.answer ? this.answer === "accept" : dialog.type() === "alert";
    this.dialogs.push(`${dialog.type()} "${short(dialog.message())}": ${accept ? "accepted" : "declined"}`);
    await (accept ? dialog.accept() : dialog.dismiss()).catch(() => {});
  }
}

/** Whether an error answer is the site turning the page away: the page itself, or something the page asked its own site for. */
function refused(page: Page, response: Response): boolean {
  const request = response.request();
  if (request.isNavigationRequest()) return request.frame() === page.mainFrame();
  const site = (url: string) => new URL(url).hostname.replace(/^www\./, "");
  return [401, 403, 429].includes(response.status()) && site(response.url()) === site(page.url());
}

/** Keeps a file the page sent, under its own name or the next one free, and says where. */
async function saved(download: Download, folder: string): Promise<string> {
  const name = basename(download.suggestedFilename());
  const { name: stem, ext } = parse(name);
  let file = join(folder, name);
  for (let n = 2; existsSync(file); n++) file = join(folder, `${stem}-${n}${ext}`);
  const late = setTimeout(() => void download.cancel().catch(() => {}), DOWNLOAD_MS);
  return download
    .saveAs(file)
    .then(
      () => `The page sent a file, saved to ${file}`,
      () => `The page sent a file, ${name}, that did not arrive.`,
    )
    .finally(() => clearTimeout(late));
}
