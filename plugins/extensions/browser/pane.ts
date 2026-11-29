import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { Page } from "playwright-core";
import { SIZES, type Size } from "./visit.js";

const FRAME_MS = 250;
const MAX_STEPS = 30;
const MAX_PROBLEMS = 5;

export interface Point {
  x: number;
  y: number;
}

/** One thing the agent did, as the person sees it: what, where on the page, and what the page said. */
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

type Call = (data: unknown) => Promise<unknown>;

/**
 * The session's "Browser" view: the page its agent has open, live, and the steps the agent took.
 * It is offered while a page is open and withdrawn when the browser closes. A page needs room, so
 * the view asks for half the screen, and it asks to be shown the first time a page opens. Pictures travel as
 * files in the extension's folder for the session, because a view's props are small; the props say
 * which file is the newest. Terminal Pi has no listener for the offer, so there this does nothing.
 */
export class Pane {
  private page?: Page;
  private folder = "";
  private steps: Step[] = [];
  private taken = 0;
  private frame = 0;
  private latest?: Buffer;
  /** The newest step's picture, to tell whether the next one looks any different. */
  private shown?: Buffer;
  private writing?: NodeJS.Timeout;
  /** The size the live pictures are taken at. */
  private cast?: Size;
  /** The view asked to be shown once; after that the person opens it when they want it. */
  private asked = false;

  constructor(
    private readonly pi: ExtensionAPI,
    private readonly calls: Record<string, Call>,
  ) {}

  /** Shows this page, and follows it as it changes. A tab the page opened carries on the same steps. */
  async follow(page: Page, folder: string): Promise<void> {
    if (this.page !== page) {
      await this.page?.screencast.stop().catch(() => {});
      this.page = page;
      this.folder = folder;
      this.cast = undefined;
      await mkdir(folder, { recursive: true });
    }
    await this.sized();
  }

  /** The window may have changed size: live pictures are taken at the size it has now. */
  async sized(): Promise<void> {
    const page = this.page;
    if (!page) return;
    const size = page.viewportSize() ?? SIZES.desktop;
    if (this.cast?.width !== size.width || this.cast.height !== size.height) {
      if (this.cast) await page.screencast.stop().catch(() => {});
      this.cast = size;
      await page.screencast.start({ onFrame: ({ data }) => this.live(data), quality: 60, size });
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
      problems: problems.slice(0, MAX_PROBLEMS),
    });
    for (const old of this.steps.splice(0, Math.max(0, this.steps.length - MAX_STEPS)))
      if (!this.steps.some((step) => step.picture === old.picture)) this.drop(`step-${old.picture}.jpg`);
    this.offer();
  }

  /** The browser closed: the view goes, with its pictures. */
  gone(): void {
    if (!this.page) return;
    this.page = undefined;
    this.cast = undefined;
    clearTimeout(this.writing);
    this.writing = undefined;
    for (const step of this.steps) this.drop(`step-${step.picture}.jpg`);
    this.drop(`page-${this.frame}.jpg`);
    this.steps = [];
    this.shown = undefined;
    this.pi.events.emit("pispark:view", { point: "session.view", key: "browser" });
  }

  /** A live picture from the browser. The newest one is written at most four times a second, each under its own name. */
  private live(data: Buffer): void {
    this.latest = data;
    this.writing ??= setTimeout(() => {
      this.writing = undefined;
      const page = this.page;
      const picture = this.latest;
      if (!picture || !page) return;
      const frame = this.frame + 1;
      void this.keep(page, `page-${frame}.jpg`, picture).then(
        (kept) => {
          if (!kept) return;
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

  private drop(file: string): void {
    void rm(join(this.folder, file), { force: true }).catch(() => {});
  }

  private offer(): void {
    const page = this.page;
    if (!page) return;
    const first = !this.asked;
    this.asked = true;
    this.pi.events.emit("pispark:view", {
      point: "session.view",
      key: "browser",
      title: "Browser",
      wide: true,
      ...(first ? { attention: true } : {}),
      component: new URL("./Browser.svelte", import.meta.url),
      files: this.folder,
      props: { url: page.url(), size: page.viewportSize() ?? SIZES.desktop, frame: this.frame, steps: this.steps },
      calls: this.calls,
    });
  }
}
