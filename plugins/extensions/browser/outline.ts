/**
 * A page's outline is Playwright's aria snapshot: one line per element, indented by depth, such as
 * `- button "Save" [ref=e5]`. These keep it small for a model: cut to a budget, searched, or reduced
 * to what an action changed. Text in, text out.
 */

const indent = (line: string) => line.length - line.trimStart().length;

/** The outline from its top, in whole lines, within a byte budget. `left` is how many lines did not fit. */
export function fit(outline: string, budget: number): { text: string; left: number } {
  if (Buffer.byteLength(outline) <= budget) return { text: outline, left: 0 };
  const lines = outline.split("\n");
  let used = 0;
  let kept = 0;
  for (const line of lines) {
    used += Buffer.byteLength(line) + 1;
    if (used > budget) break;
    kept += 1;
  }
  return { text: lines.slice(0, kept).join("\n"), left: lines.length - kept };
}

/** The lines that hold some words, whatever their case, each under the lines it is nested in. At most `max` matches are shown. */
export function find(outline: string, words: string, max = 20): { text: string; matches: number } {
  const wanted = words.trim().toLowerCase();
  const lines = outline.split("\n");
  const shown = new Set<number>();
  let matches = 0;
  lines.forEach((line, at) => {
    if (!wanted || !line.toLowerCase().includes(wanted)) return;
    matches += 1;
    if (matches > max) return;
    shown.add(at);
    for (let depth = indent(line), above = at - 1; depth > 0 && above >= 0; above--) {
      const parent = indent(lines[above]!);
      if (parent >= depth) continue;
      shown.add(above);
      depth = parent;
    }
  });
  return {
    text: [...shown]
      .sort((a, b) => a - b)
      .map((at) => lines[at])
      .join("\n"),
    matches,
  };
}

/** What a person can act on: an outline line that names one of these, or that the page marks as clickable. */
const CONTROL =
  /^- '?(button|link|textbox|searchbox|combobox|checkbox|radio|switch|slider|spinbutton|tab|menuitem|menuitemcheckbox|menuitemradio|option|treeitem)\b/;

/** Only what can be acted on, one line each, without the nesting. */
export function controls(outline: string): string {
  return outline
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => CONTROL.test(line) || line.includes("[cursor=pointer]"))
    .map((line) => line.replace(/:$/, ""))
    .join("\n");
}

/** The lines of a text that hold some words, whatever their case, each with the line before and after it. At most `max` matches are shown. */
export function near(text: string, words: string, max = 20): { text: string; matches: number } {
  const wanted = words.trim().toLowerCase();
  const lines = text.split("\n").filter((line) => line.trim());
  const shown = new Set<number>();
  let matches = 0;
  lines.forEach((line, at) => {
    if (!wanted || !line.toLowerCase().includes(wanted)) return;
    matches += 1;
    if (matches <= max) for (const each of [at - 1, at, at + 1]) if (lines[each] !== undefined) shown.add(each);
  });
  return {
    text: [...shown]
      .sort((a, b) => a - b)
      .map((at) => lines[at])
      .join("\n"),
    matches,
  };
}

/** What an outline calls the element with a reference: `button "Save"`. */
export function named(outline: string, ref: string): string | undefined {
  const line = outline.split("\n").find((each) => each.includes(`[ref=${ref}]`));
  return line ? /^\s*- '?([a-z]+(?: "[^"]*")?)/.exec(line)?.[1] : undefined;
}

/**
 * What is in one outline and not the other: `+` for what appeared, `-` for what went, and where the
 * focus is when it moved. Empty when nothing changed. Focus is said once, not as two changed lines.
 */
export function changed(before: string, after: string): string {
  const was = counted(before);
  const now = counted(after);
  const lines: string[] = [];
  for (const [line, times] of now.lines) if (times > (was.lines.get(line) ?? 0)) lines.push(`+ ${line}`);
  for (const [line, times] of was.lines) if (times > (now.lines.get(line) ?? 0)) lines.push(`- ${line}`);
  if (now.focus && now.focus !== was.focus) lines.push(`Focus is on: ${now.focus}`);
  return lines.join("\n");
}

/** An outline's lines without their nesting, and the one that has the focus. */
function counted(outline: string): { lines: Map<string, number>; focus?: string } {
  const lines = new Map<string, number>();
  let focus: string | undefined;
  for (const raw of outline.split("\n")) {
    const whole = raw.trim().replace(/^- /, "");
    if (!whole) continue;
    const line = whole.replace(" [active]", "");
    if (line !== whole) focus = line;
    lines.set(line, (lines.get(line) ?? 0) + 1);
  }
  return { lines, focus };
}
