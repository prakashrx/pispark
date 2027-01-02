import type { ElementHandle, Frame, Page } from "playwright-core";
import { back, inPage } from "./act.js";
import { named } from "./outline.js";
import type { Pane, Point } from "./pane.js";
import type { Field } from "./shown.svelte.js";
import { SIZES, address, sizeOf, touch, type Size, type Visit } from "./visit.js";

/** The keys a person's typing sends besides letters. Tab and Escape stay with PiSpark, so the keyboard is never trapped in the page. */
const KEYS = ["Enter", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"];
const MAX_TEXT = 2_000;
/** What a phone's screen keeps above an open page: the sheet's top and its bar. */
const AROUND_PAGE = 144;

interface Place {
  selector: string;
  tag: string;
  text: string;
  box: { x: number; y: number; width: number; height: number };
  /** Where the element was written, when the page was built in a way that records it. */
  source?: string;
}

/**
 * What is at a point of the window: the control there, or else the element itself, with a selector
 * that finds it again. Runs in the page, so it is text (see `LAYOUT` in look.ts). Svelte's
 * development builds record each element's file and line.
 */
const PLACE = `([x, y]) => {
  const under = document.elementFromPoint(x, y);
  if (!under) return null;
  const element = under.closest("a, button, input, select, textarea, summary, label, [role]") ?? under;
  const parts = [];
  for (let each = element; each && each !== document.documentElement; each = each.parentElement) {
    if (each.id && document.querySelectorAll("#" + CSS.escape(each.id)).length === 1) {
      parts.unshift("#" + CSS.escape(each.id));
      break;
    }
    const twins = [...(each.parentElement?.children ?? [])].filter((other) => other.tagName === each.tagName);
    parts.unshift(each.tagName.toLowerCase() + (twins.length > 1 ? ":nth-of-type(" + (twins.indexOf(each) + 1) + ")" : ""));
  }
  const box = element.getBoundingClientRect();
  const written = element.__svelte_meta?.loc;
  return {
    selector: parts.join(" > "),
    tag: element.tagName.toLowerCase(),
    text: (element.getAttribute("aria-label") || element.innerText || element.value || "").trim().replace(/\\s+/g, " ").slice(0, 60),
    box: { x: box.x, y: box.y, width: box.width, height: box.height },
    source: written ? written.file + ":" + written.line : undefined,
  };
}`;

const point = (data: unknown): Point => {
  const { x, y } = (data ?? {}) as Partial<Point>;
  if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) throw new Error("Give a point.");
  return { x: Math.round(x), y: Math.round(y) };
};

/** What is at a point, and what the outline calls it: `button "Save"`. What has no name of its own is told by its words: `paragraph "3 items"`. */
async function place(page: Page, at: Point): Promise<(Place & { name: string }) | undefined> {
  const found = await page.evaluate<Place | null>(`(${PLACE})(${JSON.stringify([at.x, at.y])})`);
  if (!found) return undefined;
  const line = await page
    .locator(found.selector)
    .ariaSnapshot({ mode: "ai", depth: 1, timeout: 1000 })
    .catch(() => "");
  const ref = /\[ref=(\w+)\]/.exec(line)?.[1];
  const called = (ref && named(line, ref)) || found.tag;
  return { ...found, name: called.includes('"') || !found.text ? called : `${called} "${found.text}"` };
}

/** The element that has the keyboard, inside a frame when it is in one. */
async function focused(page: Page): Promise<ElementHandle<HTMLElement> | undefined> {
  const inside = async (frame: Frame): Promise<ElementHandle<HTMLElement> | undefined> => {
    const found = (await frame.evaluateHandle<HTMLElement | null>("document.activeElement")).asElement();
    const deeper = await found?.contentFrame();
    return deeper ? inside(deeper) : (found ?? undefined);
  };
  return inside(page.mainFrame());
}

/** A field as the view shows it beside the keyboard. A password's own text stays in the page. */
const FIELD = `(element) => {
  const text = element.matches("textarea, [contenteditable=true]");
  if (!text && !(element.matches("input") && !/^(button|submit|reset|image|checkbox|radio|file|range|color)$/.test(element.type))) return null;
  if (element.readOnly || element.disabled) return null;
  const label = element.getAttribute("aria-label") || element.labels?.[0]?.innerText || element.placeholder || element.name || "Text";
  return {
    label: label.trim().replace(/\\s+/g, " ").slice(0, 60),
    type: text ? "text" : element.type,
    value: element.type === "password" ? "" : (element.value ?? element.innerText ?? ""),
    letters: element.maxLength === 1,
  };
}`;
/** The field the keyboard is in, for the view to type into: none when it is in something else. */
async function field(page: Page): Promise<Field | undefined> {
  try {
    const element = await focused(page);
    const found = await element?.evaluate(inPage<Omit<Field, "box"> | null>(FIELD));
    const box = found && (await element!.boundingBox());
    return found && box ? { ...found, box } : undefined;
  } catch {
    // The click led to another page.
    return undefined;
  }
}

/**
 * What the person does to the page from the Browser view: go somewhere, click, type, scroll, and
 * point at something to talk about. Each thing done is a step in the view, and `did` keeps it for
 * the agent, who is told at its next look. Nobody holds the page: the person and the agent take
 * turns as they come.
 */
export function person(visit: Visit, pane: Pane, did: (what: string) => void) {
  /** The page, awake and followed. */
  const page = async () => {
    const page = await visit.showing();
    await pane.follow(page);
    return page;
  };
  /** Something the person did: the page settles, the view shows it, and the agent will be told. */
  const done = async (what: string, at?: Point) => {
    await visit.settle();
    await pane.follow(await visit.showing());
    // What they do on a page handed to them, such as signing in, is theirs: no picture is kept and the agent isn't told.
    if (pane.theirs) return;
    await pane.step(what, [], at);
    did(what.replace(/^You /, ""));
  };

  return {
    /** The view is on screen: the browser stays awake, and the page shows live. */
    watching: async () => {
      visit.touch();
      await pane.watching("view");
    },
    /** The small picture in the conversation is on screen: the page shows live in it. */
    glance: () => pane.watching("chat"),
    /** How large the person's screen is, on the device they are at: a first page opens to fit it. */
    screen: async (data) => {
      const { width, height } = (data ?? {}) as Partial<Size>;
      if (!Number.isInteger(width) || !Number.isInteger(height)) throw new Error("Give the screen's width and height.");
      const screen = { width: Math.max(320, width!), height: Math.max(480, height! - AROUND_PAGE) };
      visit.usual = touch(screen) ? screen : SIZES.desktop;
    },
    wake: async () => void (await page()),
    /** Puts the view on screen, on the page the browser has or last had; without one, on the address given. */
    show: async (url) => {
      await page().catch((error: unknown) => {
        if (typeof url !== "string") throw error;
        return visit.open(address(url)).then((opened) => pane.follow(opened));
      });
      pane.show();
    },
    sleep: () => visit.sleep(),
    size: async (name) => {
      await pane.follow(await visit.showing(sizeOf(typeof name === "string" ? name : undefined)));
    },
    go: async (url) => {
      if (typeof url !== "string") throw new Error("Give a web address.");
      await pane.follow(await visit.open(address(url)));
      await done(`You opened ${address(url)}`);
    },
    back: async () => {
      await back(await page());
      await done("You went back");
    },
    reload: async () => {
      await (await page()).reload({ waitUntil: "load" });
      await done("You reloaded the page");
    },
    /**
     * A click where the person clicked. A question the page asks of it (a confirm) is declined and
     * handed back, so the view can ask the person and click again with `accept`.
     */
    click: async (data) => {
      const at = point(data);
      const here = await page();
      const what = await place(here, at);
      visit.answer = (data as { accept?: unknown }).accept === true ? "accept" : undefined;
      await here.mouse.click(at.x, at.y).finally(() => (visit.answer = undefined));
      await done(`You clicked ${what?.name ?? "the page"}`, at);
      return { asked: visit.asked().filter((dialog) => dialog.endsWith(": declined")), field: await field(await visit.showing()) };
    },
    /** What is under a point, in words, for a press that is about to change it. */
    under: async (data: unknown) => (await place(await visit.showing(), point(data)).catch(() => undefined))?.name,
    /** After a press the page already had (`line.ts`): a step of it, a question the page asked, and the field now chosen. */
    pressed: async (data: unknown) => {
      const here = await visit.showing();
      const chosen = await field(here);
      void done(`You clicked ${(data as { name?: string }).name ?? "the page"}`, point(data)).catch(() => {});
      return {
        at: point(data),
        asked: visit.asked().filter((dialog) => dialog.endsWith(": declined")),
        ...(chosen ? { field: chosen } : {}),
      };
    },
    /** What the field the keyboard is in should say. A one-letter field, as codes have, passes the rest on to those after it. */
    write: async (text) => {
      if (typeof text !== "string" || text.length > MAX_TEXT) throw new Error("Give the text to type.");
      const here = await page();
      const into = await focused(here);
      if (!into) throw new Error("No field is chosen on the page.");
      if ((await into.evaluate(inPage<number>("(element) => element.maxLength"))) === 1) await here.keyboard.type(text);
      else await into.fill(text, { timeout: 2000 });
      await done("You typed");
    },
    /** On to the next field, as Tab goes. */
    next: async () => {
      const here = await page();
      await here.keyboard.press("Tab");
      return { field: await field(here) };
    },
    type: async (text) => {
      if (typeof text !== "string" || !text || text.length > MAX_TEXT) throw new Error("Give the text to type.");
      await (await page()).keyboard.type(text);
      await done("You typed");
    },
    press: async (key) => {
      if (typeof key !== "string" || !KEYS.includes(key)) throw new Error("That key stays with PiSpark.");
      await (await page()).keyboard.press(key);
      await done(`You pressed ${key}`);
    },
    /** Scrolling is not a step: the page looks different at every notch. */
    scroll: async (data) => {
      const at = point(data);
      const by = (data as { by?: unknown }).by;
      if (typeof by !== "number" || !Number.isFinite(by)) throw new Error("Give how far to scroll.");
      const here = await page();
      await here.mouse.move(at.x, at.y);
      await here.mouse.wheel(0, Math.max(-5_000, Math.min(5_000, by)));
    },
    /**
     * What the person points at, to talk about: where it is on the page, and words for their
     * message that tell the agent which element they mean and how to find it.
     */
    point: async (data) => {
      const here = await page();
      const what = await place(here, point(data));
      if (!what) throw new Error("Nothing is there.");
      const where = here.url().replace(/^https?:\/\//, "");
      return { name: what.name, box: what.box, words: `[${[what.name, what.selector, where, what.source].filter(Boolean).join(" · ")}]` };
    },
  } satisfies Record<string, (data: unknown) => Promise<unknown>>;
}
