import type { Locator, Page } from "playwright-core";
import { named } from "./outline.js";

export const ACTIONS = ["click", "fill", "press", "select", "hover", "scroll", "wait", "run"] as const;
export type Action = (typeof ACTIONS)[number];

export interface Request {
  action: Action;
  /** A reference from the outline (`e12`), a role and name as the outline writes them (`button "Save"`), or a selector. */
  target?: string;
  /** What the action takes: the text to fill, the key, the option, the words to wait for, where to scroll, or the script. */
  value?: string;
  /** For `wait`: wait for the words to go instead of to appear. */
  gone?: boolean;
}

const ACTION_MS = 5_000;
const WAIT_MS = 15_000;
const SETTLE_MS = 500;
const RESULT_BYTES = 4 * 1024;
/** A script written as a function is called; one written as an expression is evaluated. */
const IS_FUNCTION = /^\s*(async\s+)?(function\b|\([^)]*\)\s*=>|[\w$]+\s*=>)/;

/** The element a target names. */
export function locate(page: Page, target: string): Locator {
  const named = target.trim();
  if (/^e\d+$/.test(named)) return page.getByRef(named);
  const role = /^([a-z]+) "(.+)"$/.exec(named);
  if (role) return page.getByRole(role[1] as Parameters<Page["getByRole"]>[0], { name: role[2]!, exact: true });
  return page.locator(named);
}

function need(value: string | undefined, what: string): string {
  if (value === undefined || value === "") throw new Error(`Give ${what}.`);
  return value;
}

/** Does one thing to the page and lets it settle. Resolves with what the action itself has to say, which only a script does. */
export async function act(page: Page, request: Request): Promise<string> {
  const timeout = ACTION_MS;
  const element = () => locate(page, need(request.target, "a target: a reference from the outline, such as e12"));
  let said = "";
  switch (request.action) {
    case "click":
      await element().click({ timeout });
      break;
    case "fill":
      await element().fill(request.value ?? "", { timeout });
      break;
    case "select":
      await element().selectOption(need(request.value, "the option to select"), { timeout });
      break;
    case "hover":
      await element().hover({ timeout });
      break;
    case "press":
      if (request.target) await element().press(need(request.value, "the key to press, such as Enter"), { timeout });
      else await page.keyboard.press(need(request.value, "the key to press, such as Enter"));
      break;
    case "scroll":
      if (request.target) await element().scrollIntoViewIfNeeded({ timeout });
      else await page.evaluate(`(${SCROLL})(${JSON.stringify(request.value ?? "down")})`);
      break;
    case "wait":
      await page
        .getByText(need(request.value, "the words to wait for"))
        .first()
        .waitFor({ state: request.gone ? "hidden" : "visible", timeout: WAIT_MS });
      break;
    case "run": {
      const script = need(request.value, "the JavaScript to run in the page");
      const result = JSON.stringify(await page.evaluate(IS_FUNCTION.test(script) ? `(${script})()` : script), null, 1) ?? "undefined";
      said = `The script returned:\n${result.length > RESULT_BYTES ? `${result.slice(0, RESULT_BYTES)}… (cut)` : result}`;
      break;
    }
  }
  await page.waitForTimeout(SETTLE_MS);
  return said;
}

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
  const element = locate(page, target);
  const box = await element
    .scrollIntoViewIfNeeded({ timeout: 500 })
    .then(() => element.boundingBox({ timeout: 500 }))
    .catch(() => null);
  return box ? { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) } : undefined;
}

/** What an action was, for the person watching: `Clicked button "Save"`. */
export function told(request: Request, outline: string): string {
  const target = request.target?.trim() ?? "";
  const element = (/^e\d+$/.test(target) && named(outline, target)) || target;
  switch (request.action) {
    case "click":
      return `Clicked ${element}`;
    case "fill":
      return `Filled ${element}`;
    case "select":
      return `Selected "${request.value}" in ${element}`;
    case "hover":
      return `Hovered over ${element}`;
    case "press":
      return `Pressed ${request.value}${element ? ` in ${element}` : ""}`;
    case "scroll":
      return element ? `Scrolled to ${element}` : `Scrolled ${request.value ?? "down"}`;
    case "wait":
      return `Waited for "${request.value}"${request.gone ? " to go" : ""}`;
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
