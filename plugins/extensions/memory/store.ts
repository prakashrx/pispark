import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

/**
 * Where memory lives and what shape it keeps: one folder in PiSpark's data folder, outside every
 * project, with two scopes. What is about the person follows them everywhere; what is about a place
 * stays with that place. What belongs to one agent's role lives in that agent itself (its
 * instructions and skills), not here.
 *
 *   memory/you.md                                  about the person
 *   memory/skills/<name>/SKILL.md                  a procedure for every place
 *   memory/places/<place>/place.json               which folder (and git remote) the place is
 *   memory/places/<place>/notes.md                 how this place is now
 *   memory/places/<place>/tasks.md                 one line per open item, and what was done lately
 *   memory/places/<place>/tasks/*.md, notes/*.md   detail, read when needed
 *   memory/places/<place>/skills/<name>/SKILL.md   a procedure for this place
 *   memory/.history/                               every earlier version, to put a change back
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

/** The place's git remote, so a repository that moved is still known: `origin`'s address, or the first one. */
export function remoteOf(place: string): string | undefined {
  try {
    const config = readFileSync(join(place, ".git", "config"), "utf8");
    const url = /\[remote "origin"\][^[]*?url\s*=\s*(\S+)/.exec(config)?.[1] ?? /\[remote "[^"]+"\][^[]*?url\s*=\s*(\S+)/.exec(config)?.[1];
    return url
      ?.toLowerCase()
      .replace(/\.git$/, "")
      .replace(/^[a-z+]+:\/\/(?:[^@/]+@)?/, "")
      .replace(/^[^@/]+@/, "")
      .replace(":", "/");
  } catch {
    return undefined;
  }
}

const samePath = (a: string, b: string) => (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b);

/**
 * The folder a place's memory is in, under `places/`: the one whose `place.json` names this path,
 * else one with the same git remote whose own folder is gone (the repository moved), else a new
 * readable name from the folder's own name ("pispark", then "pispark-2" when another place has it).
 */
export function placeDirOf(root: string, place: string): { dir: string; known: boolean } {
  const places = join(root, "places");
  const remote = remoteOf(place);
  let moved: string | undefined;
  const taken = new Set<string>();
  for (const name of existsSync(places) ? readdirSync(places) : []) {
    taken.add(name);
    let info: { path?: unknown; remote?: unknown } | undefined;
    try {
      info = JSON.parse(readFileSync(join(places, name, "place.json"), "utf8")) as { path?: unknown; remote?: unknown };
    } catch {
      continue;
    }
    if (typeof info.path === "string" && samePath(info.path, place)) return { dir: join(places, name), known: true };
    if (remote && info.remote === remote && typeof info.path === "string" && !existsSync(info.path)) moved ??= join(places, name);
  }
  if (moved) return { dir: moved, known: false };
  const base =
    basename(place)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "place";
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base}-${n}`;
  return { dir: join(places, name), known: false };
}

export interface Scope {
  /** `<PiSpark data folder>/memory`. */
  root: string;
  /** The session's agent, and its own folder: where a skill that belongs to its role can move. */
  agent: string;
  agentDir: string;
  /** The place's path, and its folder under `places/`. */
  place: string;
  placeDir: string;
  /** Whether the place's folder already says which place it is (`place.json`). */
  known: boolean;
}

export function scopeOf(home: string, agent: string, cwd: string): Scope {
  const root = realish(join(home, "memory"));
  const place = placeOf(cwd);
  const { dir, known } = placeDirOf(root, place);
  return { root, agent, agentDir: join(home, "agents", agent), place, placeDir: dir, known };
}

/** Writes the place's `place.json` before anything else is kept there: which folder, and its remote. */
export async function claimPlace(scope: Scope): Promise<void> {
  if (scope.known) return;
  await mkdir(scope.placeDir, { recursive: true });
  const remote = remoteOf(scope.place);
  await writeFile(join(scope.placeDir, "place.json"), JSON.stringify({ path: scope.place, ...(remote ? { remote } : {}) }, null, 2) + "\n");
  scope.known = true;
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
export function kindOf(scope: Scope, file: string): { kind: Kind; cap: number; skill?: string } | { refused: string } | undefined {
  const rel = relative(scope.root, realish(file));
  if (rel.startsWith("..") || isAbsolute(rel)) return undefined;
  const parts = rel.split(sep);
  const own = relative(scope.root, scope.placeDir).split(sep);
  const skill = (rest: string[]): { kind: Kind; cap: number; skill: string } | { refused: string } => {
    if (rest.length < 2 || !NAME.test(rest[0]!))
      return { refused: "A skill is a folder of its own, skills/<name>/SKILL.md (lowercase, dashes), with any files it uses beside it." };
    return rest.length === 2 && rest[1] === "SKILL.md"
      ? { kind: "skill", cap: DETAIL_CAP, skill: rest[0]! }
      : { kind: "skill-file", cap: SKILL_FILE_CAP, skill: rest[0]! };
  };
  if (parts.length === 1 && parts[0] === "you.md") return { kind: "you", cap: CAPS.you };
  if (parts[0] === "skills") return skill(parts.slice(1));
  if (parts[0] === "places") {
    if (parts[1] !== own[1]) return { refused: "That is another place's memory: write only this place's." };
    if (parts.length === 3 && parts[2] === "notes.md") return { kind: "notes", cap: CAPS.notes };
    if (parts.length === 3 && parts[2] === "tasks.md") return { kind: "tasks", cap: CAPS.tasks };
    if (parts.length === 3 && parts[2] === "place.json") return { refused: "place.json is kept by memory itself." };
    if (parts[2] === "skills") return skill(parts.slice(3));
    if (parts.length === 4 && (parts[2] === "tasks" || parts[2] === "notes") && /^[a-z0-9][a-z0-9-]{0,60}\.md$/.test(parts[3]!))
      return { kind: "detail", cap: DETAIL_CAP };
    return {
      refused:
        "A place keeps notes.md, tasks.md, detail files tasks/<name>.md and notes/<name>.md, and skills/<name>/SKILL.md (lowercase, dashes).",
    };
  }
  if (parts[0] === ".history") return { refused: "The history is kept by memory itself." };
  return {
    refused: "Memory keeps you.md, skills/<name>/ and places/<place>/…; nothing else. What belongs to one agent's role goes in that agent.",
  };
}

/** Why `text` can't be saved as a file of this kind, or undefined when it can. */
export function check(kind: Kind, cap: number, text: string, skill?: string): string | undefined {
  if (text.length > cap)
    return kind === "skill" || kind === "skill-file"
      ? `It would hold ${text.length} characters, over its ${cap}. Keep a skill to its steps; put long reference in a file beside SKILL.md.`
      : `It would hold ${text.length} characters, over its ${cap}. Make room first: merge or shorten entries, move detail into a detail file (tasks/<name>.md, notes/<name>.md), or drop what no longer matters (earlier versions are kept).`;
  if (kind === "skill") {
    const head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
    if (!head) return "A skill starts with its frontmatter: ---, then name: and description:, then ---.";
    const name = /^name:\s*(.+)$/m.exec(head)?.[1]?.trim();
    const description = /^description:\s*(.+)$/m.exec(head)?.[1]?.trim();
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

/** The skill folders memory keeps, for every place and for this one: where Pi loads them from. */
export const skillDirs = (scope: Scope) => [join(scope.root, "skills"), join(scope.placeDir, "skills")];

/** The detail files a place has, by name, for the index under the brief. */
export async function details(scope: Scope): Promise<string[]> {
  const out: string[] = [];
  for (const kind of ["tasks", "notes"]) {
    const names = await readdir(join(scope.placeDir, kind)).catch(() => [] as string[]);
    for (const name of names.filter((n) => n.endsWith(".md")).sort()) out.push(`${kind}/${name}`);
  }
  return out;
}
