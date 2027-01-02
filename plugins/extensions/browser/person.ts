import type { ElementHandle, Frame, Page } from "playwright-core";
import { back, inPage } from "./act.js";
import { named } from "./outline.js";
import type { Pane, Point } from "./pane.js";
import { TYPING_MS, type Turns } from "./turns.js";
import type { Field } from "./shown.svelte.js";
import { SIZES, address, sizeOf, touch, type Size, type Visit } from "./visit.js";

/** The keys a person's typing sends besides letters. Tab and Escape stay with PiSpark, so the keyboard is never trapped in the page. */
const KEYS = ["Enter", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"];
/** How long the keys rest before what was typed is a step. */
const TYPED_MS = 1_000;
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
    text: (element.getAttribute("aria-label") || element.innerText || (element.type === "password" ? "" : element.value) || "").trim().replace(/\\s+/g, " ").slice(0, 60),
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

/** What the view needs to know of a field to type into it. A password's own text stays in the page. */
const FIELD = `(element) => {
  const lines = element.matches("textarea") || element.isContentEditable;
  if (!lines && !(element.matches("input") && !/^(button|submit|reset|image|checkbox|radio|file|range|color)$/.test(element.type))) return null;
  if (element.readOnly || element.disabled) return null;
  const secret = element.type === "password";
  return {
    type: lines ? "text" : element.type,
    value: secret ? "" : (element.value ?? element.innerText ?? ""),
    caret: secret ? 0 : (element.selectionStart ?? undefined),
    lines,
    letters: element.maxLength === 1,
  };
}`;
/**
 * Selects what has to change for the field to say `text`, and gives what to type over it. Only the
 * difference is typed, so the page sees a person typing. A field that can't select a part (an
 * email's, a number's) has letters added at its end, or else is typed afresh.
 */
const CHANGE = `(element, text) => {
  const was = element.value ?? element.innerText ?? "";
  let from = 0;
  while (from < was.length && from < text.length && was[from] === text[from]) from++;
  let same = 0;
  while (same < Math.min(was.length, text.length) - from && was.at(-1 - same) === text.at(-1 - same)) same++;
  if (was === text) return null;
  if (typeof element.selectionStart === "number") {
    element.setSelectionRange(from, was.length - same);
    return { type: text.slice(from, text.length - same), over: was.length - same > from };
  }
  if (from === was.length) return { type: text.slice(from), over: false };
  if (element.select) element.select();
  else getSelection().selectAllChildren(element);
  return { type: text, over: true };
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
 * point at something to talk about. It makes it their turn (`turns.ts`). What they do in one go is one
 * step in the view, and `did` keeps each thing for the agent, who is told at its next look.
 */
export function person(visit: Visit, pane: Pane, turns: Turns, did: (what: string) => void) {
  /** The page, awake and followed. */
  const page = async () => {
    const page = await visit.showing();
    await pane.follow(page);
    return page;
  };
  /** A step of theirs: the view shows it, and the agent will be told. */
  const step = async (what: string) => {
    // What they do on a page handed to them, such as signing in, is theirs: no picture is kept and the agent isn't told.
    if (pane.handed) return;
    await pane.yours();
    did(what);
  };
  /** Letters go to the page as they are typed; the typing is one step, once it rests or something else is done. */
  let resting: ReturnType<typeof setTimeout> | undefined;
  /** Steps are kept in the order they were done, however long the page takes to settle after one. */
  let kept: Promise<unknown> = Promise.resolve();
  const keep = (work: () => Promise<void>) => {
    const now = kept.then(work);
    kept = now.catch(() => {});
    return now;
  };
  const rested = () => {
    if (!resting) return;
    clearTimeout(resting);
    resting = undefined;
    void keep(() => step("typed")).catch(() => {});
  };
  const typed = () => {
    turns.used(TYPING_MS);
    clearTimeout(resting);
    resting = setTimeout(rested, TYPED_MS);
  };
  /** Something the person did, once the page has settled. */
  const done = (what: string) => {
    rested();
    return keep(async () => {
      await visit.settle();
      await pane.follow(await visit.showing());
      await step(what);
    });
  };

  /** What the view asks for by name. */
  const calls = {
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
    /** Keeps the agent off the page until the person lets it carry on. */
    pause: async (on) => turns.pause(on === true),
    go: async (url) => {
      if (typeof url !== "string") throw new Error("Give a web address.");
      turns.used();
      await pane.follow(await visit.open(address(url)));
      await done(`opened ${address(url)}`);
    },
    back: async () => {
      turns.used();
      await back(await page());
      await done("went back");
    },
    reload: async () => {
      turns.used();
      await (await page()).reload({ waitUntil: "load" });
      await done("reloaded the page");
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

  /** What it sends down its open line as it happens (`line.ts`). */
  const live = {
    /** The same click again, with yes to what the page asked of it. */
    accept: async (data: unknown) => {
      const at = point(data);
      const here = await visit.showing();
      visit.answer = "accept";
      await here.mouse.click(at.x, at.y).finally(() => (visit.answer = undefined));
      visit.asked();
      await done("said yes to what the page asked");
    },
    /** What is under a point, in words, for a press that is about to change it. */
    under: async (data: unknown) => (await place(await visit.showing(), point(data)).catch(() => undefined))?.name,
    /** After a press the page already had (`line.ts`): a step of it, a question the page asked, and the field now chosen. */
    pressed: async (data: unknown) => {
      const chosen = await field(await visit.showing());
      if (chosen) turns.used(TYPING_MS);
      void done(`clicked ${(data as { name?: string }).name ?? "the page"}`).catch(() => {});
      return {
        at: point(data),
        asked: visit.asked().filter((dialog) => dialog.endsWith(": declined")),
        ...(chosen ? { field: chosen } : {}),
      };
    },
    /** What the field the keyboard is in should say now: the page gets the difference, as typed. */
    write: async (text: string) => {
      const here = await visit.showing();
      const into = await focused(here);
      const change = await into?.evaluate(inPage<{ type: string; over: boolean } | null, string>(CHANGE), text);
      if (!change) return;
      if (change.type) await here.keyboard.type(change.type);
      else if (change.over) await here.keyboard.press("Backspace");
      typed();
    },
    type: async (text: string) => {
      await (await visit.showing()).keyboard.type(text);
      typed();
    },
    press: async (key: string) => {
      if (!KEYS.includes(key)) throw new Error("That key stays with PiSpark.");
      await (await visit.showing()).keyboard.press(key);
      if (key !== "Enter") return typed();
      turns.used();
      void done("pressed Enter").catch(() => {});
    },
  };
  /** Resolves once all they did so far is known. */
  const known = async () => {
    rested();
    await kept;
  };
  return { calls, live, known };
}

export type Live = ReturnType<typeof person>["live"];
