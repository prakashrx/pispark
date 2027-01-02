import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Locator, Page } from "playwright-core";
import { controls, find, fit, hidden, near } from "./outline.js";
import { sizeName } from "./visit.js";

const OUTLINE_BYTES = 6 * 1024;
const TEXT_BYTES = 12 * 1024;
const SMALL_TARGET = 24;

/** The ways a page is read: its outline, only what can be acted on, or its text. */
export const READS = ["outline", "controls", "text"] as const;

export interface Asked {
  /** How to read the page. Its outline, unless said otherwise. */
  read?: (typeof READS)[number];
  /** Show only the parts that hold these words. */
  find?: string;
  /** How many levels of the outline to read. */
  depth?: number;
  /** The part of the page to read, as it was asked for; the whole page without it. */
  in?: string;
}

/**
 * The dialog, list or menu open over the page, when most of what could be used behind it cannot be: it is then
 * all a person could act on. What is behind is tried, not taken from what the page says of itself,
 * since pages also call a small panel beside everything else a dialog. A list inside a dialog is part of it.
 */
export async function overlay(page: Page): Promise<Locator | undefined> {
  const open = page.locator("dialog:modal, [role=dialog], [role=alertdialog], [role=listbox], [role=menu]").filter({ visible: true });
  const at = await open.evaluateAll((all) => {
    const inTheWay = all.filter((each) => {
      const behind = [...document.querySelectorAll("a[href], button, input")].flatMap((other) => {
        const { x, y, width, height } = other.getBoundingClientRect();
        const at = { x: x + width / 2, y: y + height / 2 };
        const shown = width > 1 && height > 1 && at.x > 0 && at.y > 0 && at.x < innerWidth && at.y < innerHeight;
        return shown && !each.contains(other) ? [{ other, hit: document.elementFromPoint(at.x, at.y) }] : [];
      });
      const blocked = behind.filter(({ other, hit }) => !other.contains(hit) || other.closest("[aria-hidden=true], [inert]"));
      return behind.length ? blocked.length > behind.length / 2 : each.matches("dialog:modal, [aria-modal=true]");
    });
    const top = inTheWay.at(-1);
    return top ? all.indexOf(inTheWay.find((each) => each.contains(top))!) : -1;
  });
  return at < 0 ? undefined : open.nth(at);
}

/** The page, or a part of it, as an outline. What is typed in its password fields stays out of it. */
export async function outlined(page: Page, part?: Locator, depth?: number): Promise<string> {
  const outline = await (part ?? page).ariaSnapshot({ mode: "ai", ...(depth ? { depth } : {}) });
  const typed = page.frames().map((frame) => frame.evaluate<string[]>(PASSWORDS).catch(() => []));
  return hidden(outline, (await Promise.all(typed)).flat());
}
const PASSWORDS = `[...document.querySelectorAll("input[type=password]")].map((field) => field.value.replace(/\\s+/g, " ").trim()).filter(Boolean)`;

/** What is known about the page besides what it shows. */
export interface Known {
  /** Someone is building the page: its layout is checked, and its problems are all told. */
  checks: boolean;
  /** What the page complained of since it was last read. */
  problems: string[];
  /** The page was still loading or changing when it was read. */
  busy: boolean;
  /** The layout checks as they were last told, so the same ones are not told again. */
  told?: string;
  /** Where a reading too large to send is saved whole. */
  folder: string;
}

interface Layout {
  /** How wide the page is laid out, when that is wider than the screen it is shown on. */
  wide: number;
  sideways: boolean;
  small: string[];
  clipped: string[];
}

/**
 * What code can tell about a page's layout without a model. It runs in the page, so it is kept as
 * text: a loader that rewrites functions would send the page helpers it does not have. An element
 * hidden from sight (a label kept for screen readers) is not checked, and a link inside a line of
 * text is not a small target: it is as tall as its line. A phone shows a page small when the page is
 * wider than its screen: 980 px when the page does not say it fits the device, or as wide as
 * whatever sticks out.
 */
const LAYOUT = `(small) => {
  const named = (element) =>
    (element.getAttribute("aria-label") || element.labels?.[0]?.innerText || element.innerText || element.placeholder || element.tagName).trim().replace(/\\s+/g, " ").slice(0, 40);
  const seen = (element) => {
    const box = element.getBoundingClientRect();
    return box.width > 1 && box.height > 1 ? box : undefined;
  };
  const targets = [...document.querySelectorAll("a[href], button, input, select, textarea, [role=button], [role=link], [role=tab]")];
  const texts = [...document.querySelectorAll("h1, h2, h3, p, a, button, label, td, th, li, span, div")];
  return {
    wide: window.innerWidth > screen.width + 1 ? window.innerWidth : 0,
    sideways: document.documentElement.scrollWidth > window.innerWidth + 1,
    small: targets
      .filter((element) => {
        const box = seen(element);
        return !!box && (box.width < small || box.height < small) && getComputedStyle(element).display !== "inline";
      })
      .slice(0, 8)
      .map(named),
    clipped: texts
      .filter((element) => {
        if (!seen(element) || element.scrollWidth <= element.clientWidth + 1) return false;
        const style = getComputedStyle(element);
        const own = [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
        return own && (style.overflowX === "hidden" || style.overflowX === "clip") && style.textOverflow !== "ellipsis";
      })
      .slice(0, 5)
      .map(named),
  };
}`;

/** What heads the problems of a page someone is building, and, on any other, the answers its site turned away. */
export const PROBLEMS = "Problems the page reported:";
export const REFUSED = "The site refused, so what shows may be wrong or missing:";
const NOTHING = "nothing found";
const SAME = "same as before";
const quoted = (names: string[]) => names.map((name) => `"${name}"`).join(", ");

function checks(found: Layout): string {
  const lines = [
    found.wide
      ? `the page is laid out ${found.wide} px wide, wider than the screen, so it is shown small: something is too wide, or it has no viewport meta tag`
      : "",
    found.sideways ? "the page scrolls sideways" : "",
    found.small.length ? `tap targets under ${SMALL_TARGET} px: ${quoted(found.small)}` : "",
    found.clipped.length ? `text cut off: ${quoted(found.clipped)}` : "",
  ].filter(Boolean);
  return lines.length ? lines.join("; ") : NOTHING;
}

/** Text as a person reads it: no trailing spaces, no more than one empty line in a row. */
const tidy = (text: string) =>
  text
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** Where a page's own words are: its one article, else its main part, else all of it. */
async function written(page: Page): Promise<Locator> {
  const article = page.locator("article");
  if ((await article.count()) === 1) return article;
  const main = page.locator("main, [role=main]");
  return (await main.count()) ? main.first() : page.locator("body");
}

/** What was read, within a budget. What does not fit is saved whole, and the reading says where. */
async function within(reading: string, budget: number, folder: string, file: string, less: string): Promise<string[]> {
  const shown = fit(reading, budget);
  if (!shown.left) return [shown.text];
  const saved = join(folder, file);
  await mkdir(folder, { recursive: true });
  await writeFile(saved, reading);
  return [shown.text, `(${shown.left} more lines did not fit. The whole of it is in ${saved}. Read less with ${less}.)`];
}

/**
 * The page as text for a model: where it is, then its words (`read: "text"`), or what code found
 * wrong with its layout, what it complained of, and its outline. `part` narrows the reading to one
 * element. `checked` is the layout checks as found, for the next reading to compare with.
 */
export async function look(page: Page, part: Locator | undefined, asked: Asked, known: Known): Promise<{ text: string; checked?: string }> {
  const lines = [`Page: ${(await page.title()) || "(no title)"}`, `Address: ${page.url()}`];
  const busy = known.busy ? ["The page was still loading or changing when it was read."] : [];
  const of = part ? ` of ${asked.in}` : "";
  const holding = (matches: number, what: string) => `the ${matches} ${what}${matches === 1 ? "" : "s"} holding "${asked.find}"`;

  const problems = known.problems.length ? [known.checks ? PROBLEMS : REFUSED, ...known.problems.map((problem) => `- ${problem}`)] : [];
  if (asked.read === "text") {
    const text = tidy(await (part ?? (await written(page))).innerText());
    lines.push(...busy, ...problems);
    if (asked.find) {
      const found = near(text, asked.find);
      lines.push(found.matches ? `Text${of}, ${holding(found.matches, "line")}:` : `No text${of} holds "${asked.find}".`);
      if (found.matches) lines.push(fit(found.text, TEXT_BYTES).text);
    } else lines.push(`Text${of}:`, ...(await within(text, TEXT_BYTES, known.folder, "page.txt", "find or in")));
    return { text: lines.join("\n") };
  }

  const size = page.viewportSize();
  const checked = known.checks ? checks(await page.evaluate<Layout>(`(${LAYOUT})(${SMALL_TARGET})`)) : undefined;
  lines.push(
    ...(size ? [`Size: ${sizeName(size)}`] : []),
    ...(checked ? [`Layout checks: ${checked === known.told && checked !== NOTHING ? SAME : checked}`] : []),
    ...busy,
    ...problems,
  );
  const over = part ? undefined : await overlay(page);
  if (over) lines.push('This is open over the page. Read what is behind it with in: "body".');
  const whole = await outlined(page, part ?? over, asked.depth);
  const [outline, name] = asked.read === "controls" ? [controls(whole), "Controls"] : [whole, "Outline"];
  if (asked.find) {
    const found = find(outline, asked.find);
    lines.push(
      found.matches
        ? `${name}${of}, ${holding(found.matches, "place")}:`
        : `Nothing in the ${name.toLowerCase()}${of} holds "${asked.find}".`,
    );
    if (found.matches) lines.push(fit(found.text, OUTLINE_BYTES).text);
  } else lines.push(`${name}${of}:`, ...(await within(outline, OUTLINE_BYTES, known.folder, "outline.yml", "find, in, depth or read")));
  return { text: lines.join("\n"), checked };
}

/**
 * A picture in CSS pixels: of the window, of the whole page with `full`, or of one element. A JPEG
 * small enough to send, or with `png` every pixel as it is, for keeping.
 */
export const picture = (of: Page | Locator, full = false, png = false) =>
  of.screenshot({ ...(png ? { type: "png" } : { type: "jpeg", quality: 70 }), scale: "css", ...(full ? { fullPage: true } : {}) });
