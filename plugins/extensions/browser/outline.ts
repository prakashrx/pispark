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
 * focus is when it moved. Empty when nothing changed. Focus is said once, not as two changed lines,
 * and a line that only has a new reference has not changed: a page drawn again gets new ones.
 */
export function changed(before: string, after: string): string {
  const was = known(before);
  const now = known(after);
  const more = (here: Map<string, string[]>, there: Map<string, string[]>, sign: string) =>
    [...here].flatMap(([line, all]) => all.slice(there.get(line)?.length ?? 0).map((each) => `${sign} ${each}`));
  const lines = [...more(now.lines, was.lines, "+"), ...more(was.lines, now.lines, "-")];
  if (now.focus && bare(now.focus) !== bare(was.focus ?? "")) lines.push(`Focus is on: ${now.focus}`);
  return lines.join("\n");
}

/** A line without its reference. */
const bare = (line: string) => line.replace(/ \[ref=\w+\]/, "");

/** An outline's lines without their nesting, by what they say, and the one that has the focus. */
function known(outline: string): { lines: Map<string, string[]>; focus?: string } {
  const lines = new Map<string, string[]>();
  let focus: string | undefined;
  for (const raw of outline.split("\n")) {
    const whole = raw.trim().replace(/^- /, "");
    if (!whole) continue;
    const line = whole.replace(" [active]", "");
    if (line !== whole) focus = line;
    const alike = lines.get(bare(line));
    if (alike) alike.push(line);
    else lines.set(bare(line), [line]);
  }
  return { lines, focus };
}

/** An outline without the passwords typed on the page: a field that holds one says that it does, not what. */
export function hidden(outline: string, passwords: string[]): string {
  if (!passwords.length) return outline;
  const ends = passwords.flatMap((each) => [`: ${each}`, `: ${JSON.stringify(each)}`]);
  return outline
    .split("\n")
    .map((line) => {
      const end = /^\s*- text(box\b|:)/.test(line) && ends.find((each) => line.endsWith(each));
      return end ? `${line.slice(0, -end.length)}: ••••••••` : line;
    })
    .join("\n");
}
