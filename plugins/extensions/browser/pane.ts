import { readdirSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as rest } from "node:timers/promises";
import type { Call, Line, OpenLine, PiSpark, Placed } from "@pispark/extension";
import type { Page } from "playwright-core";
import type { Turn } from "./turns.js";
import { SIZES, type Size } from "./visit.js";

/** How often the page shows live: in the view, where it can be used, and as the small picture in the conversation. */
const VIEW_FRAME_MS = 250;
const CHAT_FRAME_MS = 1_000;
/** How long the agent's pointer rests where it is about to act, for someone watching. */
const POINT_MS = 300;
/** Steps the view goes back through. */
const MAX_STEPS = 30;
/** Pictures of steps kept in the session's folder, for the conversation to show later. */
const KEPT = 200;
/** Problems a step shows in the view; the agent is told of more (`visit.ts`). */
const PROBLEMS_SHOWN = 5;
/** What shows the page says it is on screen every 15 seconds; after this long without word it is taken to be gone. */
const WATCHED_MS = 40_000;

export interface Point {
  x: number;
  y: number;
}

/** One thing done to the page, as the person sees it: what, where on the page, and what the page said. */
export interface Step {
  /** Counts on for the session's whole life, so its picture's name is never used again. */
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
 * taken on it), there from the first page until the session ends, and shown when they ask for it.
 * The conversation's small picture (`InChat.svelte`) reads what shows from the view's props. While
 * the browser sleeps the view keeps its last picture and its steps. Pictures travel as files in
 * the extension's folder for the session, because a view's props are small; the props say which
 * file is the newest. The steps' pictures stay when the session ends: the conversation shows them.
 */
export class Pane {
  /** What the view's controls may ask of the extension. */
  calls: Record<string, Call> = {};
  lines: Record<string, OpenLine> = {};
  /** The views open now: each gets every live picture as it comes, except one still busy with the last. */
  private readonly lookers = new Set<Line>();
  /** Where the pictures are kept: the extension's folder for the session (`keepIn`). */
  folder = "";
  /** Told when that folder is made, with the first page. */
  onFolder?: () => void;
  /** What the agent is doing on the page, in its own words, and the page's title. */
  private doing = "";
  private title = "";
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
  /** When the view, and the small picture in the conversation, last said they are on screen. */
  private seen = 0;
  private glanced = 0;
  /** Pictures being written or deleted, so the session's end can wait for them. */
  private readonly busy = new Set<Promise<unknown>>();

  /** The person does what the agent can't, such as signing in: what they do is not kept. */
  handed = false;
  /** Whose turn it is, and where the agent last pointed: the view says so. */
  private turn: Turn = "agent";
  private pointer?: Point;
  /** What the person did in one go, until the agent is told. */
  private own?: Step;

  /** The view, once placed. */
  private view?: Placed;

  constructor(private readonly ui: PiSpark["ui"]) {}

  /** The folder the pictures go to. Steps count on from those an earlier run of the session left there. */
  keepIn(folder: string): void {
    this.folder = folder;
    try {
      this.taken = Math.max(0, ...readdirSync(folder).map((file) => Number(/^step-(\d+)\.jpg$/.exec(file)?.[1] ?? 0)));
    } catch {
      /* No page was opened yet. */
    }
  }

  /** Whether the person has the view on screen. */
  get watched(): boolean {
    return Date.now() - this.seen < WATCHED_MS;
  }

  /** The view, or the small picture in the conversation, says it is on screen: live pictures come until it stops saying so. */
  async watching(by: "view" | "chat"): Promise<void> {
    if (by === "view") this.seen = Date.now();
    else this.glanced = Date.now();
    clearTimeout(this.unwatched);
    this.unwatched = setTimeout(() => void this.sized(), WATCHED_MS);
    await this.sized();
  }

  /** A view opened its line: it has the page as it is now, and each picture after. Gives what to do when it closes. */
  looking(line: Line): () => void {
    this.lookers.add(line);
    if (this.latest) line.send(this.latest);
    void this.watching("view");
    return () => void this.lookers.delete(line);
  }

  /** What the agent is about to do, in its words: it shows until the next. */
  now(doing: string): void {
    this.doing = doing;
    this.offer();
  }

  turnOf(turn: Turn): void {
    this.turn = turn;
    this.offer();
  }

  /** The agent's pointer goes where it is about to act, and someone watching has a moment to see it there. */
  async point(at: Point | undefined): Promise<void> {
    if (!at) return;
    this.pointer = at;
    this.offer();
    if (this.watched) await rest(POINT_MS);
  }

  /** The person used the page. All they do in one go is one step, with the page as they left it. */
  async yours(): Promise<void> {
    const before = this.own && this.steps.at(-1) === this.own ? this.own : undefined;
    const step = await this.step("You used the page", []);
    if (!step) return;
    this.own = step;
    if (!before) return;
    this.steps = this.steps.filter((each) => each !== before);
    if (before.picture === before.n && step.picture !== before.n) this.drop(`step-${before.n}.jpg`);
    this.offer();
  }
  /** What the person did since the agent was last told. */
  told(): Step | undefined {
    const own = this.own;
    this.own = undefined;
    return own;
  }

  /** Shows this page, and follows it as it changes. A tab the page opened, or the page a sleeping browser woke on, carries on the same steps. */
  async follow(page: Page): Promise<void> {
    if (this.page !== page) {
      await this.page?.screencast.stop().catch(() => {});
      this.page = page;
      this.cast = undefined;
      if (await mkdir(this.folder, { recursive: true })) this.onFolder?.();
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
    const shown = this.watched || Date.now() - this.glanced < WATCHED_MS;
    const size = shown ? (page.viewportSize() ?? SIZES.desktop) : undefined;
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
  async step(what: string, problems: string[], at?: Point, always = true): Promise<Step | undefined> {
    const page = this.page;
    if (!page) return undefined;
    const picture = await page.screenshot({ type: "jpeg", quality: 60, scale: "css" }).catch(() => undefined);
    if (!picture) return undefined;
    const last = this.steps.at(-1);
    const same = !!last && !!this.shown?.equals(picture);
    if (same && !always) return undefined;
    const n = ++this.taken;
    if (!same && !(await this.keep(page, `step-${n}.jpg`, picture))) return undefined;
    if (n > KEPT) this.drop(`step-${n - KEPT}.jpg`);
    this.shown = picture;
    this.title = await page.title().catch(() => "");
    const step: Step = {
      n,
      picture: same ? last.picture : n,
      what,
      url: page.url(),
      size: page.viewportSize() ?? SIZES.desktop,
      ...(at ? { at } : {}),
      problems: problems.slice(0, PROBLEMS_SHOWN),
    };
    this.steps = [...this.steps, step].slice(-MAX_STEPS);
    this.offer();
    return step;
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

  /** The browser is closed for good: the view goes, with its live picture. */
  gone(): void {
    this.asleep();
    if (!this.at) return;
    this.drop(`page-${this.frame}.jpg`);
    this.steps = [];
    this.shown = undefined;
    this.at = undefined;
    this.doing = this.title = "";
    this.view?.remove();
    this.view = undefined;
  }

  /** A live picture from the browser. The newest one is written every so often, each under its own name. */
  private live(data: Buffer): void {
    this.latest = data;
    for (const line of this.lookers) if (!line.waiting) line.send(data);
    this.writing ??= setTimeout(
      () => {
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
      },
      this.watched && !this.lookers.size ? VIEW_FRAME_MS : CHAT_FRAME_MS,
    );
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
    this.view = this.ui.place("session.view", {
      key: "browser",
      title: "Browser",
      wide: true,
      sheet: true,
      component: new URL("./Browser.svelte", import.meta.url),
      files: this.folder,
      props: {
        ...this.at,
        title: this.title,
        doing: this.doing,
        turn: this.turn,
        ...(this.pointer ? { pointer: this.pointer } : {}),
        frame: this.frame,
        steps: this.steps,
        asleep,
      },
      calls: this.calls,
      lines: this.lines,
    });
    if (show) this.view.ask();
  }
}
