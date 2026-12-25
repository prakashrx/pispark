import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Call, PiSpark, Placed } from "@pispark/extension";
import type { Page } from "playwright-core";
import { SIZES, type Size } from "./visit.js";

const FRAME_MS = 250;
const MAX_STEPS = 30;
/** Problems a step shows in the view; the agent is told of more (`visit.ts`). */
const PROBLEMS_SHOWN = 5;
/** The view says it is on screen every 15 seconds; after this long without word it is taken to be closed. */
const WATCHED_MS = 40_000;

export interface Point {
  x: number;
  y: number;
}

/** One thing done to the page, as the person sees it: what, where on the page, and what the page said. */
export interface Step {
  n: number;
  /** The step whose picture shows the page after this one: its own, or an earlier one's when nothing looked different. */
  picture: number;
  what: string;
  url: string;
  size: Size;
  at?: Point;
  problems: string[];
}

/**
 * What the person sees of the session's browser: the "Browser" view (the page, live, and the steps
 * taken on it) and one line above the reply box that opens it. Both are there from the first page
 * until the session ends. While the browser sleeps the view keeps its last picture and its steps.
 * A page needs room, so the view asks for half the screen, and it asks to be shown the first time
 * a page opens. Pictures travel as files in the extension's folder for the session, because a
 * view's props are small; the props say which file is the newest.
 */
export class Pane {
  /** What the view's controls may ask of the extension. */
  calls: Record<string, Call> = {};
  /** Where the pictures are kept: the extension's folder for the session. */
  folder = "";
  private page?: Page;
  /** Where the page is and at what size: kept while the browser sleeps. */
  private at?: { url: string; size: Size };
  private steps: Step[] = [];
  private taken = 0;
  /** The newest live picture the view shows. */
  private frame = 0;
  /** Live pictures named so far: a write still under way never shares a name with the next one. */
  private frames = 0;
  private latest?: Buffer;
  /** The newest step's picture, to tell whether the next one looks any different. */
  private shown?: Buffer;
  private writing?: NodeJS.Timeout;
  /** The size the live pictures are taken at, while they are. */
  private cast?: Size;
  /** Stops the live pictures once the view has not said it is on screen for a while. */
  private unwatched?: NodeJS.Timeout;
  /** The view asked to be shown once; after that the person opens it when they want it. */
  private asked = false;
  /** The line above the reply box as it was last offered: it is offered again only when it changes. */
  private line = "";
  /** When the view last said it is on screen. */
  private seen = 0;
  /** Pictures being written or deleted, so the session's end can wait for them. */
  private readonly busy = new Set<Promise<unknown>>();

  /** The view and the line, once placed. */
  private view?: Placed;
  private lineShown?: Placed;

  constructor(private readonly ui: PiSpark["ui"]) {}

  /** Whether the person has the view on screen. */
  get watched(): boolean {
    return Date.now() - this.seen < WATCHED_MS;
  }

  /** The view says it is on screen: live pictures come until it stops saying so. */
  async watching(): Promise<void> {
    this.seen = Date.now();
    clearTimeout(this.unwatched);
    this.unwatched = setTimeout(() => void this.sized(), WATCHED_MS);
    await this.sized();
  }

  /** Shows this page, and follows it as it changes. A tab the page opened, or the page a sleeping browser woke on, carries on the same steps. */
  async follow(page: Page): Promise<void> {
    if (this.page !== page) {
      await this.page?.screencast.stop().catch(() => {});
      this.page = page;
      this.cast = undefined;
      await mkdir(this.folder, { recursive: true });
    }
    await this.sized();
  }

  /**
   * The window may have changed size, or the person opened or left the view. Live pictures are
   * taken only while someone watches, since each one is sent to every client, and at the size the
   * window has now.
   */
  async sized(): Promise<void> {
    const page = this.page;
    if (!page) return;
    const size = this.watched ? (page.viewportSize() ?? SIZES.desktop) : undefined;
    if (this.cast?.width !== size?.width || this.cast?.height !== size?.height) {
      if (this.cast) await page.screencast.stop().catch(() => {});
      this.cast = size;
      if (size) await page.screencast.start({ onFrame: ({ data }) => this.live(data), quality: 60, size });
    }
    this.offer();
  }

  /**
   * Something done to the page, kept with a picture of the page afterwards. With `always` off it is
   * a step only when the page looks different (a wait, a script). A picture the same as the last
   * one is not stored again.
   */
  async step(what: string, problems: string[], at?: Point, always = true): Promise<void> {
    const page = this.page;
    if (!page) return;
    const picture = await page.screenshot({ type: "jpeg", quality: 60, scale: "css" }).catch(() => undefined);
    if (!picture) return;
    const last = this.steps.at(-1);
    const same = !!last && !!this.shown?.equals(picture);
    if (same && !always) return;
    const n = ++this.taken;
    if (!same && !(await this.keep(page, `step-${n}.jpg`, picture))) return;
    this.shown = picture;
    this.steps.push({
      n,
      picture: same ? last.picture : n,
      what,
      url: page.url(),
      size: page.viewportSize() ?? SIZES.desktop,
      ...(at ? { at } : {}),
      problems: problems.slice(0, PROBLEMS_SHOWN),
    });
    for (const old of this.steps.splice(0, Math.max(0, this.steps.length - MAX_STEPS)))
      if (!this.steps.some((step) => step.picture === old.picture)) this.drop(`step-${old.picture}.jpg`);
    this.offer();
  }

  /** Asks PiSpark to put the view on screen. */
  show(): void {
    this.offer(true);
  }

  /** The browser went to sleep: the view stays, with the page as it last looked. */
  asleep(): void {
    if (!this.page) return;
    this.page = undefined;
    this.cast = undefined;
    clearTimeout(this.writing);
    this.writing = undefined;
    this.offer();
  }

  /** The browser is closed for good: the view and the line go, with their pictures. */
  gone(): void {
    this.asleep();
    if (!this.at) return;
    for (const step of this.steps) this.drop(`step-${step.picture}.jpg`);
    this.drop(`page-${this.frame}.jpg`);
    this.steps = [];
    this.shown = undefined;
    this.at = undefined;
    this.line = "";
    this.view?.remove();
    this.lineShown?.remove();
    this.view = this.lineShown = undefined;
  }

  /** A live picture from the browser. The newest one is written at most four times a second, each under its own name. */
  private live(data: Buffer): void {
    this.latest = data;
    this.writing ??= setTimeout(() => {
      this.writing = undefined;
      const page = this.page;
      const picture = this.latest;
      if (!picture || !page) return;
      const frame = ++this.frames;
      this.track(this.keep(page, `page-${frame}.jpg`, picture)).then(
        (kept) => {
          if (!kept) return;
          // A slow write can finish after a newer one: the view keeps the newer picture.
          if (frame < this.frame) return this.drop(`page-${frame}.jpg`);
          this.drop(`page-${this.frame}.jpg`);
          this.frame = frame;
          this.offer();
        },
        () => {},
      );
    }, FRAME_MS);
  }

  /** Writes a picture of a page. If the browser closed meanwhile, nothing is left behind and it says so. */
  private async keep(page: Page, file: string, picture: Buffer): Promise<boolean> {
    await writeFile(join(this.folder, file), picture);
    if (this.page === page) return true;
    this.drop(file);
    return false;
  }

  /** Resolves once no picture is being written or deleted: after the browser is gone, its pictures are too. */
  async cleared(): Promise<void> {
    while (this.busy.size) await Promise.all(this.busy);
  }

  private track<T>(work: Promise<T>): Promise<T> {
    const settled = work.catch(() => {});
    this.busy.add(settled);
    void settled.finally(() => this.busy.delete(settled));
    return work;
  }

  /** Deletes a picture. On Windows a file just written can be held open a moment: the delete is tried again. */
  private drop(file: string): void {
    void this.track(rm(join(this.folder, file), { force: true, recursive: true, maxRetries: 3 })).catch(() => {});
  }

  private offer(show = false): void {
    if (this.page) this.at = { url: this.page.url(), size: this.page.viewportSize() ?? SIZES.desktop };
    if (!this.at) return;
    const asleep = !this.page;
    const first = !this.asked;
    this.asked = true;
    this.view = this.ui.place("session.view", {
      key: "browser",
      title: "Browser",
      wide: true,
      component: new URL("./Browser.svelte", import.meta.url),
      files: this.folder,
      props: { ...this.at, frame: this.frame, steps: this.steps, asleep },
      calls: this.calls,
    });
    if (first || show) this.view.ask();
    const line = JSON.stringify({ url: this.at.url, asleep });
    if (line === this.line) return;
    this.line = line;
    this.lineShown = this.ui.place("session.input.above", {
      key: "browser",
      component: new URL("./Line.svelte", import.meta.url),
      props: { url: this.at.url, asleep },
    });
  }
}
