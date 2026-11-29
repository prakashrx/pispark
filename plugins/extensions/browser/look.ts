import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { find, fit } from "./outline.js";
import { sizeName } from "./visit.js";

const OUTLINE_BYTES = 6 * 1024;
const SMALL_TARGET = 24;

export interface Asked {
  /** Show only the parts of the outline that hold these words. */
  find?: string;
  /** How many levels of the outline to read. */
  depth?: number;
}

interface Layout {
  sideways: boolean;
  small: string[];
  clipped: string[];
}

/**
 * What code can tell about a page's layout without a model. It runs in the page, so it is kept as
 * text: a loader that rewrites functions would send the page helpers it does not have.
 */
const LAYOUT = `(small) => {
  const named = (element) =>
    (element.getAttribute("aria-label") || element.textContent || element.tagName).trim().replace(/\\s+/g, " ").slice(0, 40);
  const seen = (element) => {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0 ? box : undefined;
  };
  const targets = [...document.querySelectorAll("a[href], button, input, select, textarea, [role=button], [role=link], [role=tab]")];
  const texts = [...document.querySelectorAll("h1, h2, h3, p, a, button, label, td, th, li, span, div")];
  return {
    sideways: document.documentElement.scrollWidth > window.innerWidth + 1,
    small: targets
      .filter((element) => {
        const box = seen(element);
        return !!box && (box.width < small || box.height < small);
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

const NOTHING = "nothing found";
const quoted = (names: string[]) => names.map((name) => `"${name}"`).join(", ");

function checks(found: Layout): string {
  const lines = [
    found.sideways ? "the page scrolls sideways" : "",
    found.small.length ? `tap targets under ${SMALL_TARGET} px: ${quoted(found.small)}` : "",
    found.clipped.length ? `text cut off: ${quoted(found.clipped)}` : "",
  ].filter(Boolean);
  return lines.length ? lines.join("; ") : NOTHING;
}

/** How many layout faults a reading of the page names. */
export function faults(reading: string): number {
  const found = /^Layout checks: (.*)$/m.exec(reading)?.[1];
  return !found || found === NOTHING ? 0 : found.split("; ").length;
}

/**
 * The page as text: where it is, what code found wrong with its layout, what it complained of, and
 * its outline within a budget. An outline too large for the budget is saved whole in `folder`, and
 * the text says where and how to read the rest.
 */
export async function look(page: Page, problems: string[], asked: Asked, folder: string): Promise<string> {
  const outline = await page.ariaSnapshot({ mode: "ai", ...(asked.depth ? { depth: asked.depth } : {}) });
  const size = page.viewportSize();
  const lines = [
    `Page: ${(await page.title()) || "(no title)"}`,
    `Address: ${page.url()}`,
    ...(size ? [`Size: ${sizeName(size)}`] : []),
    `Layout checks: ${checks(await page.evaluate<Layout>(`(${LAYOUT})(${SMALL_TARGET})`))}`,
    ...(problems.length ? ["Problems the page reported:", ...problems.map((problem) => `- ${problem}`)] : []),
  ];
  if (asked.find) {
    const found = find(outline, asked.find);
    lines.push(
      found.matches
        ? `Outline, the ${found.matches} place${found.matches === 1 ? "" : "s"} holding "${asked.find}":`
        : `Nothing in the outline holds "${asked.find}".`,
    );
    if (found.matches) lines.push(fit(found.text, OUTLINE_BYTES).text);
    return lines.join("\n");
  }
  const shown = fit(outline, OUTLINE_BYTES);
  lines.push("Outline:", shown.text);
  if (shown.left) {
    const file = join(folder, "outline.yml");
    await mkdir(folder, { recursive: true });
    await writeFile(file, outline);
    lines.push(`(${shown.left} more lines did not fit. The whole outline is in ${file}. Read less with find or depth.)`);
  }
  return lines.join("\n");
}

/** The page as a picture, small enough to send: what the window shows, in CSS pixels. */
export const picture = (page: Page) => page.screenshot({ type: "jpeg", quality: 70, scale: "css" });
