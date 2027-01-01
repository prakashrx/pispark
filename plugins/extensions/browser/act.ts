import { resolve } from "node:path";
import type { Locator, Page } from "playwright-core";
import { named } from "./outline.js";
import { NAVIGATION_MS } from "./visit.js";

export const ACTIONS = ["click", "fill", "type", "press", "select", "hover", "scroll", "drag", "upload", "back", "wait", "run"] as const;
export type Action = (typeof ACTIONS)[number];

export interface Request {
  action: Action;
  /** A reference from the outline (`e12`), a role and name as the outline writes them (`button "Save"`), a selector, or for `click` and `drag` a point of the window (`120,300`). */
  target?: string;
  /** What the action takes: the text to fill or type, the key, the option, where to drag to, the files, the words to wait for, where to scroll, or the script. */
  value?: string;
  /** For `wait`: wait for the words (or the target) to go instead of to appear. */
  gone?: boolean;
  /** For `wait`: how long to wait for the words or the target, or with neither how long to pause. */
  seconds?: number;
}

const ACTION_MS = 5_000;
const WAIT_SECONDS = 15;
const RESULT_BYTES = 4 * 1024;
/** A reference as the outline writes it: `e12`, or `f1e2` inside a frame. */
const REF = /^(f\d+)?e\d+$/;
/** A point of the window, in its own pixels: `120,300`. */
export const POINT = /^(\d+)\s*,\s*(\d+)$/;
const DRAG_STEPS = 12;

/** A function kept as text (see `LAYOUT` in look.ts), to run in the page on an element. */
export const inPage = <Result, Argument = void>(text: string) =>
  new Function("element", "argument", `return (${text})(element, argument)`) as (element: unknown, argument: Argument) => Result;

/** The element a target names. */
export function locate(page: Page, target: string): Locator {
  const named = target.trim();
  if (REF.test(named)) return page.getByRef(named);
  const role = /^([a-z]+) "(.+)"$/.exec(named);
  if (role) return page.getByRole(role[1] as Parameters<Page["getByRole"]>[0], { name: role[2]!, exact: true });
  return page.locator(named);
}

function need(value: string | undefined, what: string): string {
  if (value === undefined || value === "") throw new Error(`Give ${what}.`);
  return value;
}

/**
 * The element a target names, which must be on the page now. The page is read once it has settled,
 * so what is not there will not come by waiting.
 */
export async function present(page: Page, target: string | undefined): Promise<Locator> {
  const element = locate(page, need(target, "a target: a reference from the outline, such as e12"));
  const count = await element.count();
  if (!count) throw new Error(NOT_FOUND);
  // A selector that matches parts inside each other, such as an app's main inside the page's: the innermost.
  // Parts side by side stay several, and say so where one is needed.
  if (count > 1 && (await element.evaluateAll((all) => all.every((each, i) => i === 0 || all[i - 1]!.contains(each)))))
    return element.last();
  return element;
}

/**
 * Runs a script in the page: an expression, a function (which is called), or several statements.
 * The page's own rules against `eval` do not apply, because the browser runs it, not the page.
 */
async function run(page: Page, script: string): Promise<unknown> {
  const called = `(async () => { const value = (${script}\n); return typeof value === "function" ? value() : value; })()`;
  return page.evaluate(called).catch((error: unknown) => {
    // Statements are not an expression: nothing ran, so they are run as they are.
    if (!/SyntaxError/.test(String(error))) throw error;
    return page.evaluate(script);
  });
}

/**
 * Goes to the page before. A browser's history starts on an empty page, which is not one to go back
 * to, and going back inside an app loads nothing: so what tells is whether the address changed.
 */
export async function back(page: Page): Promise<void> {
  const from = page.url();
  await page.goBack({ waitUntil: "load", timeout: NAVIGATION_MS });
  if (page.url() === "about:blank") await page.goForward({ waitUntil: "load", timeout: NAVIGATION_MS });
  if (page.url() === from) throw new Error("There is no page to go back to.");
}

/**
 * Does one thing to the page. Resolves with what the action itself has to say, which only a script
 * does. Files to upload are named from `folder`.
 */
export async function act(page: Page, request: Request, folder: string): Promise<string> {
  const timeout = ACTION_MS;
  const element = () => present(page, request.target);
  switch (request.action) {
    case "click": {
      const at = POINT.test(request.target?.trim() ?? "") && (await middle(page, request.target));
      if (at) await page.mouse.click(at.x, at.y);
      else await (await element()).click({ timeout });
      break;
    }
    case "drag": {
      const from = await spot(page, request.target, "what to drag");
      const to = await spot(page, request.value, "where to drag it to: a target, or a point such as 120,300");
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: DRAG_STEPS }).finally(() => page.mouse.up());
      break;
    }
    case "fill":
      await (await element()).fill(request.value ?? "", { timeout });
      break;
    case "type":
      if (request.target) await (await element()).pressSequentially(need(request.value, "the text to type"), { timeout });
      else await page.keyboard.type(need(request.value, "the text to type"));
      break;
    case "select":
      await (await element()).selectOption(need(request.value, "the option to select"), { timeout });
      break;
    case "hover":
      await (await element()).hover({ timeout });
      break;
    case "press":
      if (request.target) await (await element()).press(need(request.value, "the key to press, such as Enter"), { timeout });
      else await page.keyboard.press(need(request.value, "the key to press, such as Enter"));
      break;
    case "scroll":
      if (request.target) await (await element()).scrollIntoViewIfNeeded({ timeout });
      else await page.evaluate(`(${SCROLL})(${JSON.stringify(request.value ?? "down")})`);
      break;
    case "upload": {
      const files = need(request.value, "the file to upload, or several on separate lines").split("\n");
      await (
        await element()
      ).setInputFiles(
        files.filter((file) => file.trim()).map((file) => resolve(folder, file.trim())),
        { timeout },
      );
      break;
    }
    case "back":
      await back(page);
      break;
    case "wait": {
      // An element (a target) is what to wait for when words could also be in what was already there.
      const what = request.target ?? request.value;
      const seconds = request.seconds ?? (what ? WAIT_SECONDS : 1);
      if (!what) await page.waitForTimeout(seconds * 1000);
      else
        await (request.target ? locate(page, request.target) : page.getByText(what))
          .first()
          .waitFor({ state: request.gone ? "hidden" : "visible", timeout: seconds * 1000 })
          .catch(() => {
            throw new Error(`"${what}" ${request.gone ? "was still there" : "did not show"} after ${seconds} seconds.`);
          });
      break;
    }
    case "run": {
      const value = await run(page, need(request.value, "the JavaScript to run in the page"));
      const result = typeof value === "string" ? value : (JSON.stringify(value, null, 1) ?? "undefined");
      const cut = `… (cut. Read a page's words with browser_look and read: "text".)`;
      return `The script returned:\n${result.length > RESULT_BYTES ? `${result.slice(0, RESULT_BYTES)}${cut}` : result}`;
    }
  }
  return "";
}

/** What a person would see as something done, whether or not the page changed. A wait or a script is a step only when it did. */
export const isStep = (action: Action) => action !== "wait" && action !== "run";

/** Scrolls the window. Runs in the page, so it is text (see `LAYOUT` in look.ts). */
const SCROLL = `(where) => {
  if (where === "top") window.scrollTo(0, 0);
  else if (where === "bottom") window.scrollTo(0, document.documentElement.scrollHeight);
  else window.scrollBy(0, (where === "up" ? -0.8 : 0.8) * window.innerHeight);
}`;

/**
 * The middle of the element a target names, in the window. The element is brought into the window
 * first, as acting on it would, so the point holds for the picture taken afterwards. Nothing when
 * the element is not there to point at.
 */
export async function middle(page: Page, target: string | undefined): Promise<{ x: number; y: number } | undefined> {
  if (!target) return undefined;
  const point = POINT.exec(target.trim());
  if (point) return { x: Number(point[1]), y: Number(point[2]) };
  const element = locate(page, target);
  const box = await element
    .count()
    .then((found) => (found ? element.scrollIntoViewIfNeeded({ timeout: 500 }) : Promise.reject(new Error("not there"))))
    .then(() => element.boundingBox({ timeout: 500 }))
    .catch(() => null);
  return box ? { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) } : undefined;
}

/** Where a drag starts or ends. */
async function spot(page: Page, target: string | undefined, what: string): Promise<{ x: number; y: number }> {
  const at = await middle(page, need(target, what));
  if (!at) throw new Error(NOT_FOUND);
  return at;
}

/** What an action was, for the person watching: `Clicked button "Save"`. */
export function told(request: Request, outline: string): string {
  const target = request.target?.trim() ?? "";
  const called = (target: string) => (REF.test(target) && named(outline, target)) || target;
  const element = called(target);
  switch (request.action) {
    case "click":
      return `Clicked ${element}`;
    case "fill":
      return `Filled ${element}`;
    case "type":
      return element ? `Typed in ${element}` : "Typed";
    case "drag":
      return `Dragged ${element} to ${called(request.value?.trim() ?? "")}`;
    case "upload":
      return `Chose a file for ${element}`;
    case "back":
      return "Went back";
    case "select":
      return `Selected "${request.value}" in ${element}`;
    case "hover":
      return `Hovered over ${element}`;
    case "press":
      return `Pressed ${request.value}${element ? ` in ${element}` : ""}`;
    case "scroll":
      return element ? `Scrolled to ${element}` : `Scrolled ${request.value ?? "down"}`;
    case "wait":
      return (request.target ?? request.value)
        ? `Waited for "${request.target ?? request.value}"${request.gone ? " to go" : ""}`
        : "Paused";
    case "run":
      return "Ran a script";
  }
}

/** What the driver's account of a failed action shows, and what to try then. */
const HINTS: [RegExp, string][] = [
  [/intercepts pointer events/, "Something covers it. Close or move that first, then look again."],
  [/strict mode violation/, "More than one element matches. Use a reference from the outline."],
  [/element is not (visible|enabled|stable)/, "It cannot be used as it is: hidden, disabled or still moving."],
];
const NOT_FOUND = "Nothing on the page matches that target. References change when the page does: look again and use a fresh one.";

/** Why an action could not be done, in a line or two, with what to try next. */
export function reason(error: unknown): string {
  const [head = "It could not be done.", ...log] = (error instanceof Error ? error.message : String(error))
    .replace(/\u001b\[[0-9;]*m/g, "")
    .split("\n")
    .map((line) => line.trim().replace(/^- /, ""))
    .filter(Boolean);
  const first = head.replace(/^[\w.]+: /, "").replace(/^Error: /, "");
  for (const [sign, hint] of HINTS) {
    const line = [first, ...log].find((each) => sign.test(each));
    if (line) return [first, line === first ? "" : line, hint].filter(Boolean).join(" ");
  }
  const waited = log.some((line) => line.startsWith("waiting for "));
  return waited && !log.some((line) => line.startsWith("locator resolved to")) ? `${first} ${NOT_FOUND}` : first;
}
