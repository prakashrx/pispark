import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

/**
 * Where memory lives and what shape it keeps: one folder in PiSpark's data folder, outside every
 * project, with one file per scope. The person's profile follows them everywhere, an agent's
 * lessons follow that agent, and a place's notes and tasks stay with that place.
 *
 *   memory/you.md                      about the person
 *   memory/agents/<agent>.md           what this agent learned about doing its work
 *   memory/places/<place>/notes.md     how this place is now
 *   memory/places/<place>/tasks.md     one line per open item, and what was done lately
 *   memory/places/<place>/tasks/*.md   a task's detail, read when needed
 *   memory/places/<place>/notes/*.md   a topic's detail, read when needed
 *   memory/.history/                   every earlier version, to put a change back
 */

/** The most each always-loaded file may hold: every character of it is paid for in every session. */
export const CAPS = { you: 1500, agent: 1500, notes: 2000, tasks: 1500 } as const;
/** A detail file is read only when needed, but still kept short enough to read whole. */
export const DETAIL_CAP = 8000;
/** A line in the task list: one item, said in a line. */
export const TASK_LINE = 240;
/** "Done lately" keeps this many lines; older ones are in the history and the sessions. */
export const DONE_LINES = 10;

export const TASK_SECTIONS = ["Open", "Done lately"] as const;
export const EMPTY_TASKS = "## Open\n\n## Done lately\n";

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

/**
 * The place a folder belongs to: the repository it is in, with every worktree of it counting as
 * the same place, or the folder itself outside a repository (as PiSpark's session search says).
 */
export function placeOf(folder: string): string {
  const start = real(resolve(folder));
  for (let dir = start; ; dir = dirname(dir)) {
    const git = join(dir, ".git");
    if (existsSync(git)) return real(repositoryOf(dir, git) ?? dir);
    if (dirname(dir) === dir) return start;
  }
}
function repositoryOf(dir: string, git: string): string | undefined {
  try {
    if (statSync(git).isDirectory()) return dir;
    const gitdir = /^gitdir:\s*(.+)$/m.exec(readFileSync(git, "utf8"))?.[1]?.trim();
    if (!gitdir) return undefined;
    const own = isAbsolute(gitdir) ? gitdir : resolve(dir, gitdir);
    const common = existsSync(join(own, "commondir")) ? resolve(own, readFileSync(join(own, "commondir"), "utf8").trim()) : own;
    return dirname(common);
  } catch {
    return undefined;
  }
}

/** A place's folder name: readable, and unique for its path ("pispark-3f2a9c1e"). */
export function placeName(place: string): string {
  const key = process.platform === "win32" ? place.toLowerCase() : place;
  const name =
    basename(place)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "place";
  return `${name}-${createHash("sha256").update(key).digest("hex").slice(0, 8)}`;
}

export interface Scope {
  /** `<PiSpark data folder>/memory`. */
  root: string;
  agent: string;
  /** The place's path, and its folder under `places/`. */
  place: string;
  placeDir: string;
}

export function scopeOf(home: string, agent: string, cwd: string): Scope {
  const root = realish(join(home, "memory"));
  const place = placeOf(cwd);
  return { root, agent, place, placeDir: join(root, "places", placeName(place)) };
}

/** The always-loaded files of a scope, each with its cap and what it is for. */
export function files(scope: Scope) {
  return [
    {
      key: "you",
      path: join(scope.root, "you.md"),
      cap: CAPS.you,
      what: "The person's rules and preferences: follow them in everything you do, in every place",
    },
    {
      key: "agent",
      path: join(scope.root, "agents", `${scope.agent}.md`),
      cap: CAPS.agent,
      what: `What you, the ${scope.agent} agent, learned about doing your work, in every place`,
    },
    { key: "notes", path: join(scope.placeDir, "notes.md"), cap: CAPS.notes, what: `How this place (${scope.place}) is now` },
    {
      key: "tasks",
      path: join(scope.placeDir, "tasks.md"),
      cap: CAPS.tasks,
      what: "This place's open items, one line each, and what was done lately",
    },
  ] as const;
}

/** What a file is to memory, or why it may not be written: only this scope's own files. */
export function kindOf(
  scope: Scope,
  file: string,
): { kind: "you" | "agent" | "notes" | "tasks" | "detail"; cap: number } | { refused: string } | undefined {
  const rel = relative(scope.root, realish(file));
  if (rel.startsWith("..") || isAbsolute(rel)) return undefined;
  const parts = rel.split(sep);
  const own = relative(scope.root, scope.placeDir).split(sep);
  if (parts.length === 1 && parts[0] === "you.md") return { kind: "you", cap: CAPS.you };
  if (parts[0] === "agents") {
    return parts.length === 2 && parts[1] === `${scope.agent}.md`
      ? { kind: "agent", cap: CAPS.agent }
      : { refused: `Only your own agent's file, agents/${scope.agent}.md, is yours to write.` };
  }
  if (parts[0] === "places") {
    if (parts[1] !== own[1]) return { refused: "That is another place's memory: write only this place's." };
    if (parts.length === 3 && parts[2] === "notes.md") return { kind: "notes", cap: CAPS.notes };
    if (parts.length === 3 && parts[2] === "tasks.md") return { kind: "tasks", cap: CAPS.tasks };
    if (parts.length === 4 && (parts[2] === "tasks" || parts[2] === "notes") && /^[a-z0-9][a-z0-9-]{0,60}\.md$/.test(parts[3]!))
      return { kind: "detail", cap: DETAIL_CAP };
    return { refused: "A place keeps notes.md, tasks.md, and detail files tasks/<name>.md and notes/<name>.md (lowercase, dashes)." };
  }
  if (parts[0] === ".history") return { refused: "The history is kept by memory itself." };
  return { refused: "Memory keeps you.md, agents/<agent>.md and places/<place>/…; nothing else." };
}

/** Why `text` can't be saved as a file of this kind, or undefined when it can. */
export function check(kind: "you" | "agent" | "notes" | "tasks" | "detail", cap: number, text: string): string | undefined {
  if (text.length > cap)
    return `It would hold ${text.length} characters, over its ${cap}. Make room first: merge or shorten entries, move detail into a detail file (tasks/<name>.md, notes/<name>.md), or drop what no longer matters (earlier versions are kept).`;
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
  if (before === undefined) return;
  const rel = relative(scope.root, file).split(sep).join("__");
  const dir = join(scope.root, ".history");
  await mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const temp = join(dir, `${stamp}_${rel}`);
  await mkdir(dirname(temp), { recursive: true });
  // The file still holds `before` when a write is checked; copy it as it is.
  if (existsSync(file)) await copyFile(file, temp);
}

/** The detail files a place has, by name, for the index under the brief. */
export async function details(scope: Scope): Promise<string[]> {
  const out: string[] = [];
  for (const kind of ["tasks", "notes"]) {
    const names = await readdir(join(scope.placeDir, kind)).catch(() => [] as string[]);
    for (const name of names.filter((n) => n.endsWith(".md")).sort()) out.push(`${kind}/${name}`);
  }
  return out;
}
