import type { Line, OpenLine } from "@pispark/extension";
import type { CDPSession, Page } from "playwright-core";
import type { Pane, Point } from "./pane.js";
import type { person } from "./person.js";
import { touch, type Visit } from "./visit.js";

/** How long a finger rests on a page made for a mouse before the button is held down. */
const HOLD_MS = 200;

/** What the view sends as it happens: fingers on a page that has touch, a mouse on one that does not, and the wheel. */
type Said =
  | { on: "touchStart" | "touchMove" | "touchEnd" | "touchCancel"; x: number; y: number; tap?: boolean; finger?: boolean }
  | { on: "wheel"; x: number; y: number; by: number };

/**
 * The view's open line to the page: pictures go down it as the browser makes them (`Pane.looking`),
 * and what the person's finger or mouse does goes up it as it happens, without waiting for the page.
 */
export function pageLine(visit: Visit, pane: Pane, calls: ReturnType<typeof person>): OpenLine {
  let held: { page: Page; session: Promise<CDPSession> } | undefined;
  const fingers = (page: Page) => {
    if (held?.page !== page) held = { page, session: page.context().newCDPSession(page) };
    return held.session;
  };
  async function does(said: Said): Promise<void> {
    const page = await visit.showing();
    const { x, y } = said;
    if (said.on === "wheel") {
      await page.mouse.move(x, y);
      return page.mouse.wheel(0, said.by);
    }
    if (touch(page.viewportSize()!)) {
      const points = said.on === "touchStart" || said.on === "touchMove" ? [{ x, y }] : [];
      await (await fingers(page)).send("Input.dispatchTouchEvent", { type: said.on, touchPoints: points });
      return;
    }
    if (said.finger) return finger(page, said);
    await page.mouse.move(x, y);
    if (said.on === "touchStart") await page.mouse.down();
    else if (said.on !== "touchMove") await page.mouse.up();
  }

  /** A finger on a page made for a mouse: moved at once it scrolls; kept still a moment it is the button held down, and drags. */
  let resting: { x: number; y: number; down?: boolean; moved?: boolean; timer: ReturnType<typeof setTimeout> } | undefined;
  async function finger(page: Page, { on, x, y }: Said): Promise<void> {
    if (on === "touchStart") {
      await page.mouse.move(x, y);
      const now = (resting = { x, y, timer: setTimeout(() => press(), HOLD_MS) } as NonNullable<typeof resting>);
      const press = () => {
        now.down = true;
        void page.mouse.down().catch(() => {});
      };
      return;
    }
    const was = resting;
    if (!was) return;
    if (on === "touchMove") {
      if (was.down) return page.mouse.move(x, y);
      clearTimeout(was.timer);
      const by = was.y - y;
      Object.assign(was, { x, y, moved: true });
      return page.mouse.wheel(0, by);
    }
    clearTimeout(was.timer);
    resting = undefined;
    if (was.down) return page.mouse.up();
    if (on === "touchEnd" && !was.moved) await page.mouse.click(x, y);
  }

  return (line: Line) => {
    const gone = pane.looking(line);
    // In the order they were done; a move that is overtaken by a newer one is left out.
    let last: Promise<unknown> = Promise.resolve();
    let moving: Said | undefined;
    let named: Promise<string | undefined> | undefined;
    const then = (work: () => Promise<unknown>) => (last = last.then(work).catch(() => {}));
    return {
      heard: (message) => {
        const said = message as Said;
        if (![said.x, said.y].every(Number.isFinite)) throw new Error("Give a point.");
        visit.touch();
        if (said.on === "touchMove") {
          const queued = !!moving;
          moving = said;
          if (!queued)
            void then(() => {
              const now = moving!;
              moving = undefined;
              return does(now);
            });
          return;
        }
        // What is under the finger is named before the press changes it.
        if (said.on === "touchStart") void then(async () => void (named = calls.under(said as Point)));
        void then(() => does(said));
        if (said.on === "touchEnd" && said.tap)
          void last
            .then(async () => line.send({ pressed: await calls.pressed({ x: said.x, y: said.y, name: await named }) }))
            .catch(() => {});
      },
      closed: gone,
    };
  };
}
