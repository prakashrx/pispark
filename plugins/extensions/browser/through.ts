import { setTimeout } from "node:timers/promises";
import type { Page } from "playwright-core";
import type { Visit } from "./visit.js";

const LOOK_MS = 1_000;
/** An address where a site signs people in or checks them. */
const ASKING = /log-?in|sign-?in|\bauth|\bsso\b|oauth|challenge|captcha|verif|two-?factor|\b2fa\b|\botp\b|checkpoint|\/sorry\//i;
/** Where the checks that someone is not a robot come from. */
const ROBOT = /recaptcha|hcaptcha|challenges\.cloudflare|captcha|arkoselabs/i;
/** A password or a code to give. Runs in the page, so it is text (see `LAYOUT` in look.ts). */
const SECRET = `[...document.querySelectorAll("input[type=password], input[autocomplete=one-time-code]")].some((field) => field.checkVisibility())`;

/** Whether a page still asks for what only the person can give: a password, a code, a robot check. */
export async function asks(page: Page): Promise<boolean> {
  const { hostname, pathname } = new URL(page.url());
  if (ASKING.test(`${hostname}${pathname}`)) return true;
  const each = page.frames().map(async (frame) => {
    if (await frame.evaluate<boolean>(SECRET)) return true;
    if (!ROBOT.test(frame.url())) return false;
    // A check sites keep out of sight, or as a badge in the corner, asks nothing.
    const box = await (await frame.frameElement()).boundingBox();
    return !!box && box.height > 64 && box.y < (page.viewportSize()?.height ?? 0) && box.y + box.height > 0;
  });
  return (await Promise.all(each.map((found) => found.catch(() => false)))).includes(true);
}

/**
 * Resolves once the person is through what they were handed: the page asked for something and no
 * longer does, or it never said so and is another page now. Seen twice, so a page on its way
 * somewhere is not taken for the end. What it can't tell, the person says with Done.
 */
export async function through(visit: Visit, signal: AbortSignal): Promise<void> {
  const path = (page: Page) => page.url().replace(/[?#].*$/, "");
  const start = path(await visit.showing());
  let asked = false;
  for (let clear = 0; clear < 2;) {
    await setTimeout(LOOK_MS, undefined, { signal });
    const page = await visit.showing();
    const still = await asks(page);
    asked ||= still;
    clear = !still && (asked || path(page) !== start) ? clear + 1 : 0;
  }
}
