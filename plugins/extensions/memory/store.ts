import { existsSync, realpathSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { parseFrontmatter } from "@earendil-works/pi-coding-agent";

/**
 * Where memory lives and what shape it keeps. What is about the person is kept once, for every agent;
 * everything else belongs to one agent and sits inside that agent's own folder, beside its
 * instructions and skills. An agent built on another inherits its setup, never its memory, and the
 * folder a session works in plays no part.
 *
 *   <data folder>/memory/you.md                       about the person, read by every agent
 *   <data folder>/memory/.history/                    every earlier version, to put a change back
 *   <data folder>/agents/<agent>/memory/notes.md      what this agent knows
 *   <data folder>/agents/<agent>/memory/tasks.md      its open items, and what was done lately
 *   <data folder>/agents/<agent>/memory/tasks/*.md, notes/*.md   detail, read when needed
 *   <data folder>/agents/<agent>/memory/skills/<name>/SKILL.md   procedures it learned
 */

/** The most each always-loaded file may hold: every character of it is paid for in every session. */
export const CAPS = { you: 1500, notes: 2000, tasks: 1500 } as const;
/** A detail file or a skill is read only when needed, but still kept short enough to read whole. */
export const DETAIL_CAP = 8000;
/** A file a skill keeps beside its SKILL.md (a script, a template). */
export const SKILL_FILE_CAP = 32000;
/** A line in the task list: one item, said in a line. */
export const TASK_LINE = 240;
/** "Done lately" keeps this many lines; older ones are in the history and the sessions. */
export const DONE_LINES = 10;

export const TASK_SECTIONS = ["Open", "Done lately"] as const;
export const EMPTY_TASKS = "## Open\n\n## Done lately\n";
const NAME = /^[a-z0-9][a-z0-9-]{0,60}$/;

export type Kind = "you" | "notes" | "tasks" | "detail" | "skill" | "skill-file";

/** The folder's real path: one spelling for one folder (Windows short names, links). */
function real(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}
/** The real path of a path that may not exist yet: its nearest existing folder's, plus the rest. */
export function realish(path: string): string {
  const parts: string[] = [];
  let dir = resolve(path);
  while (!existsSync(dir) && dirname(dir) !== dir) {
    parts.unshift(basename(dir));
    dir = dirname(dir);
  }
  return join(real(dir), ...parts);
}

export interface Scope {
  /** PiSpark's data folder. */
  home: string;
  /** `<home>/memory`: what is about the person, and the history. */
  root: string;
  /** The session's agent, and its own memory inside its folder. */
  agent: string;
  own: string;
}

export function scopeOf(home: string, agent: string): Scope {
  const h = realish(home);
  return { home: h, root: join(h, "memory"), agent, own: join(h, "agents", agent, "memory") };
}

/** The always-loaded files of a scope, each with its cap and what it is for. */
export function files(scope: Scope) {
  return [
    {
      key: "you",
      path: join(scope.root, "you.md"),
      cap: CAPS.you,
      what: "The person's rules and preferences: follow them in everything you do",
    },
    { key: "notes", path: join(scope.own, "notes.md"), cap: CAPS.notes, what: `What you, the ${scope.agent} agent, know` },
    {
      key: "tasks",
      path: join(scope.own, "tasks.md"),
      cap: CAPS.tasks,
      what: "Your open items, one line each, and what was done lately",
    },
  ] as const;
}

/** What a file is to memory, or why it may not be written: only `you.md` and this agent's own memory. */
export function kindOf(scope: Scope, file: string): { kind: Kind; cap: number; skill?: string } | { refused: string } | undefined {
  const path = realish(file);
  const inRoot = relative(scope.root, path);
  if (!inRoot.startsWith("..") && !isAbsolute(inRoot)) {
    if (inRoot === "you.md") return { kind: "you", cap: CAPS.you };
    if (inRoot.split(sep)[0] === ".history") return { refused: "The history is kept by memory itself." };
    return { refused: "This folder keeps only you.md; everything else an agent remembers is in its own folder." };
  }
  const inAgents = relative(join(scope.home, "agents"), path).split(sep);
  if (inAgents.length > 2 && inAgents[1] === "memory" && !inAgents[0]!.startsWith("..")) {
    if (inAgents[0] !== scope.agent) return { refused: "That is another agent's memory: write only your own." };
  }
  const rel = relative(scope.own, path);
  if (rel.startsWith("..") || isAbsolute(rel)) return undefined;
  const parts = rel.split(sep);
  if (parts.length === 1 && parts[0] === "notes.md") return { kind: "notes", cap: CAPS.notes };
  if (parts.length === 1 && parts[0] === "tasks.md") return { kind: "tasks", cap: CAPS.tasks };
  if (parts[0] === "skills") {
    const rest = parts.slice(1);
    if (rest.length < 2 || !NAME.test(rest[0]!))
      return { refused: "A skill is a folder of its own, skills/<name>/SKILL.md (lowercase, dashes), with any files it uses beside it." };
    return rest.length === 2 && rest[1] === "SKILL.md"
      ? { kind: "skill", cap: DETAIL_CAP, skill: rest[0]! }
      : { kind: "skill-file", cap: SKILL_FILE_CAP, skill: rest[0]! };
  }
  if (parts.length === 2 && (parts[0] === "tasks" || parts[0] === "notes") && /^[a-z0-9][a-z0-9-]{0,60}\.md$/.test(parts[1]!))
    return { kind: "detail", cap: DETAIL_CAP };
  return {
    refused:
      "Memory keeps notes.md, tasks.md, detail files tasks/<name>.md and notes/<name>.md, and skills/<name>/SKILL.md (lowercase, dashes).",
  };
}

/** Why `text` can't be saved as a file of this kind, or undefined when it can. */
export function check(kind: Kind, cap: number, text: string, skill?: string): string | undefined {
  if (text.length > cap)
    return kind === "skill" || kind === "skill-file"
      ? `It would hold ${text.length} characters, over its ${cap}. Keep a skill to its steps; put long reference in a file beside SKILL.md.`
      : `It would hold ${text.length} characters, over its ${cap}. Make room first: merge or shorten entries, move detail into a detail file (tasks/<name>.md, notes/<name>.md), or drop what no longer matters (earlier versions are kept).`;
  if (kind === "skill") {
    if (!/^---\r?\n[\s\S]*?\r?\n---/.test(text)) return "A skill starts with its frontmatter: ---, then name: and description:, then ---.";
    // Read as Pi reads it, so a skill that is saved is one that loads.
    let head: Record<string, unknown>;
    try {
      head = parseFrontmatter(text).frontmatter as Record<string, unknown>;
    } catch {
      return 'Its frontmatter is not valid YAML, so it would not load: put the description in quotes (description: "…") when it holds a colon.';
    }
    const name = typeof head.name === "string" ? head.name.trim() : undefined;
    const description = typeof head.description === "string" ? head.description.trim() : undefined;
    if (name !== skill) return `Its name must be its folder's name, "${skill}".`;
    if (!description || description.length < 30)
      return "Its description says what it does and when to use it, in a sentence or two: that is how it is found.";
    return undefined;
  }
  if (kind !== "tasks") return undefined;
  let section: string | undefined;
  let done = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const heading = /^## (.+)$/.exec(line)?.[1]?.trim();
    if (heading !== undefined) {
      if (!(TASK_SECTIONS as readonly string[]).includes(heading))
        return `The task list has two sections, "## Open" and "## Done lately"; not "## ${heading}".`;
      section = heading;
      continue;
    }
    if (!section) return 'The task list starts with "## Open".';
    if (!line.startsWith("- ")) return 'Each item in the task list is one line starting with "- ".';
    if (line.length > TASK_LINE)
      return `A task line holds at most ${TASK_LINE} characters; put the rest in tasks/<name>.md and link it from the line.`;
    if (section === "Done lately" && ++done > DONE_LINES) return `"Done lately" keeps the ${DONE_LINES} newest lines; drop the oldest.`;
  }
  return undefined;
}

export const readText = (file: string) => readFile(file, "utf8").catch(() => undefined);

/** Keeps the version a write is about to replace, so a change can be put back. */
export async function keep(scope: Scope, file: string, before: string | undefined): Promise<void> {
  if (before === undefined || !existsSync(file)) return;
  const rel = relative(scope.home, realish(file)).split(sep).join("__");
  const dir = join(scope.root, ".history");
  await mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  // The file still holds `before` when a write is checked; copy it as it is.
  await copyFile(file, join(dir, `${stamp}_${rel}`));
}

/** Where this agent's skills are kept: Pi loads them from here for this agent only. */
export const skillDir = (scope: Scope) => join(scope.own, "skills");

/** The detail files the agent keeps, by name, for the index under the brief. */
export async function details(scope: Scope): Promise<string[]> {
  const out: string[] = [];
  for (const kind of ["tasks", "notes"]) {
    const names = await readdir(join(scope.own, kind)).catch(() => [] as string[]);
    for (const name of names.filter((n) => n.endsWith(".md")).sort()) out.push(`${kind}/${name}`);
  }
  return out;
}
