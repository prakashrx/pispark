import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/**
 * An app as App Builder reads it, as plain work on folders. App Builder works in the app's own
 * folder, so what it changes is the app: PiSpark loads a change once the builder's turn ends, or
 * when the builder asks how the app stands.
 *
 * - The app is `agents/<app>`, and its data is `apps/<app>`.
 * - What App Builder keeps about an app is in `app-builder/<app>` (its one Undo, `undo.ts`).
 *
 * Nothing here talks to PiSpark.
 */

/** Not read for a digest: what is installed follows from the lockfile, which is. */
const NOT_READ = new Set([".git", "node_modules"]);
const ID = /^[a-z0-9][a-z0-9-]{0,47}$/;

export interface Places {
  /** PiSpark's data folder. */
  home: string;
  /** The app's agent id. */
  app: string;
  /** The app's files: the folder App Builder works in. */
  folder: string;
  /** The app's data. */
  data: string;
  /** What App Builder keeps about the app. */
  kept: string;
}
export interface Routine {
  id: string;
  name: string;
  cron: string;
  prompt: string;
}
type Definition = Record<string, unknown> & {
  name?: string;
  home?: string;
  on?: string[];
  off?: string[];
  routines?: Routine[];
};
/** Everything the preview shows about the app. */
export interface Look {
  app: string;
  name: string;
  /** It is an app: it names a home view. Until then there is nothing to show. */
  home: boolean;
  routines: { id: string; name: string; when: string; on: boolean }[];
}

/** An app's places, from the folder its builder works in: an agent's folder in a data folder. */
export function places(cwd: string): Places | undefined {
  if (basename(dirname(cwd)) !== "agents") return undefined;
  const app = basename(cwd);
  if (!ID.test(app) || !definition(cwd)) return undefined;
  const home = dirname(dirname(cwd));
  return { home, app, folder: cwd, data: join(home, "apps", app), kept: join(home, "app-builder", app) };
}

export function definition(folder: string): Definition | undefined {
  try {
    const value: unknown = JSON.parse(readFileSync(join(folder, "agent.json"), "utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Definition) : undefined;
  } catch {
    return undefined;
  }
}
export function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(value, null, 2) + "\n");
  renameSync(temporary, path);
}

/** The person's own switches on an app: which routines run, and what may keep it loaded. */
const personal = (name: unknown) => typeof name === "string" && (name.startsWith("routine:") || name.startsWith("hold:"));
/** The app as built, without the person's switches: what its digest reads. */
function built(own: Definition): Definition {
  const { on, off, ...rest } = own;
  const next: Definition = { ...rest };
  // The mark of a draft from before apps changed in place is no part of what an app is.
  delete next.draft;
  const turnedOn = (Array.isArray(on) ? on : []).filter((name) => typeof name === "string" && !personal(name));
  const turnedOff = (Array.isArray(off) ? off : []).filter((name) => typeof name === "string" && !personal(name));
  if (turnedOn.length) next.on = turnedOn;
  if (turnedOff.length) next.off = turnedOff;
  return next;
}
/** `own` with the person's switches as `theirs` has them. */
export function withSwitches(own: Definition, theirs: Definition | undefined): Definition {
  const next = built(own);
  for (const key of ["on", "off"] as const) {
    const list = [...(next[key] ?? []), ...(Array.isArray(theirs?.[key]) ? theirs[key] : []).filter(personal)];
    if (list.length) next[key] = list;
    else delete next[key];
  }
  return next;
}

/** Every file under a folder, as paths with `/`, sorted. */
function files(folder: string, skip: Set<string>, under = ""): string[] {
  const found: string[] = [];
  let names: string[];
  try {
    names = readdirSync(join(folder, under)).sort();
  } catch {
    return found;
  }
  for (const name of names) {
    if (skip.has(name)) continue;
    const path = under ? `${under}/${name}` : name;
    if (statSync(join(folder, path)).isDirectory()) found.push(...files(folder, skip, path));
    else found.push(path);
  }
  return found;
}
/** What a folder holds as an app, as a digest: the person's switches are not part of it. */
export function digestOf(folder: string): string {
  const hash = createHash("sha256");
  for (const file of files(folder, NOT_READ)) {
    hash.update(`${file}\0`);
    const own = file === "agent.json" ? definition(folder) : undefined;
    hash.update(own ? JSON.stringify(built(own)) : readFileSync(join(folder, file)));
    hash.update("\0");
  }
  return hash.digest("hex");
}
/** A cron line in everyday words, for the common shapes; the line itself otherwise. */
export function when(cron: string): string {
  const [minute, hour, day, month, weekday, ...more] = cron.trim().split(/\s+/);
  if (more.length || weekday === undefined || day !== "*" || month !== "*") return cron;
  const every = /^\*\/(\d+)$/.exec(minute ?? "");
  if (every && hour === "*" && weekday === "*") return `every ${every[1]} minutes`;
  if (!/^\d+$/.test(minute ?? "")) return cron;
  const mm = minute!.padStart(2, "0");
  if (hour === "*" && weekday === "*") return `every hour at :${mm}`;
  if (!/^\d+$/.test(hour ?? "")) return cron;
  const time = `${Number(hour)}:${mm}`;
  if (weekday === "*") return `every day at ${time}`;
  if (weekday === "1-5") return `weekdays at ${time}`;
  const days = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"];
  return /^[0-7]$/.test(weekday) ? `${days[Number(weekday)]} at ${time}` : cron;
}
const routinesOf = (own: Definition | undefined): Routine[] =>
  (Array.isArray(own?.routines) ? own.routines : []).filter(
    (routine) => routine && typeof routine.id === "string" && typeof routine.name === "string" && typeof routine.cron === "string",
  );

/** The app as the preview shows it. Reads the folders as they are now. */
export function look(at: Places): Look {
  const own = definition(at.folder);
  const switchedOn = new Set(Array.isArray(own?.on) ? own.on : []);
  return {
    app: at.app,
    name: typeof own?.name === "string" ? own.name : at.app,
    home: typeof own?.home === "string" && !!own.home,
    routines: routinesOf(own).map(({ id, name, cron }) => ({ id, name, when: when(cron), on: switchedOn.has(`routine:${id}`) })),
  };
}
/**
 * Switches on what the person allowed when asked (`routine:<id>`, `hold:<extension>`): the same
 * switches App info writes. Only ever called with the person's own answer.
 */
export function allow(at: Places, switches: string[]): void {
  const own = definition(at.folder);
  if (!own) throw new Error("The app's agent.json cannot be read.");
  const wanted = switches.filter(personal);
  const on = [...new Set([...(Array.isArray(own.on) ? own.on : []), ...wanted])];
  const off = (Array.isArray(own.off) ? own.off : []).filter((name) => !wanted.includes(name));
  const next: Definition = { ...own, on };
  if (off.length) next.off = off;
  else delete next.off;
  writeJson(join(at.folder, "agent.json"), next);
}

/** A routine of the app, by its id. */
export const routine = (at: Places, id: string): Routine | undefined => routinesOf(definition(at.folder)).find((each) => each.id === id);

/**
 * Drafts from before apps changed in place, put away when they were folded into this app with
 * changes that were never published (`backups/drafts/<draft>-<time>/agent`). Newest first.
 */
export function unpublished(at: Places): string[] {
  const root = join(at.home, "backups", "drafts");
  let names: string[];
  try {
    names = readdirSync(root).sort().reverse();
  } catch {
    return [];
  }
  return names
    .map((name) => join(root, name, "agent"))
    .filter((folder) => definition(folder)?.draft === at.app && digestOf(folder) !== digestOf(at.folder));
}
