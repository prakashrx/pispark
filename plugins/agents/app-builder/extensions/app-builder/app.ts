import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/**
 * What App Builder does to an app, as plain work on folders. App Builder works in the app's own
 * folder, so what it changes is the app: PiSpark loads a change once the builder's turn ends, or
 * when the builder asks how the app stands. Here are the checkpoints that make every change
 * undoable, and going back to one.
 *
 * - The app is `agents/<app>`, and its data is `apps/<app>`.
 * - What App Builder keeps about an app is in `app-builder/<app>`: `state.json` and the
 *   checkpoints (`versions/<n>`), the files as they were after each change that loaded.
 *
 * Nothing here talks to PiSpark.
 */

/** Never copied: the app's own history stays where it is. */
const NOT_COPIED = new Set([".git"]);
/** Not read for a digest: what is installed follows from the lockfile, which is. */
const NOT_READ = new Set([".git", "node_modules"]);
export const VERSIONS_KEPT = 20;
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
export interface Version {
  n: number;
  /** When it was kept (ISO time). */
  at: string;
  /** What changed, in App Builder's words. */
  what: string[];
  digest: string;
}
interface State {
  /** Newest first. */
  versions: Version[];
  /** The version the app's files are at, as last kept or gone back to. */
  runs?: number;
  /** What the change under way does for the person, said by App Builder: kept with its version. */
  changes: string[];
}
/** Everything the preview shows about the app. */
export interface Look {
  app: string;
  name: string;
  /** It is an app: it names a home view. Until then there is nothing to show. */
  home: boolean;
  /** Its files differ from the version they were last kept as: a change is under way. */
  changed: boolean;
  runs?: number;
  versions: Version[];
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

function definition(folder: string): Definition | undefined {
  try {
    const value: unknown = JSON.parse(readFileSync(join(folder, "agent.json"), "utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Definition) : undefined;
  } catch {
    return undefined;
  }
}
function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(value, null, 2) + "\n");
  renameSync(temporary, path);
}

/** The person's own switches on an app: which routines run, and what may keep it loaded. */
const personal = (name: unknown) => typeof name === "string" && (name.startsWith("routine:") || name.startsWith("hold:"));
/** The app as built, without the person's switches: what a version is, and what its digest reads. */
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
function withSwitches(own: Definition, theirs: Definition | undefined): Definition {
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
/** Makes `to` hold what `from` holds. Each side's own history (`.git`) is left where it is. */
function mirror(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  const wanted = readdirSync(from).filter((name) => !NOT_COPIED.has(name));
  for (const name of readdirSync(to))
    if (!NOT_COPIED.has(name) && !wanted.includes(name)) rmSync(join(to, name), { recursive: true, force: true });
  for (const name of wanted) {
    const source = join(from, name);
    const target = join(to, name);
    const folder = statSync(source).isDirectory();
    if (existsSync(target) && statSync(target).isDirectory() !== folder) rmSync(target, { recursive: true, force: true });
    if (folder) mirror(source, target);
    else copyFileSync(source, target);
  }
}

function state(at: Places): State {
  try {
    const value = JSON.parse(readFileSync(join(at.kept, "state.json"), "utf8")) as Partial<State>;
    return {
      versions: Array.isArray(value.versions) ? value.versions.map(({ n, at, what, digest }) => ({ n, at, what, digest })) : [],
      changes: Array.isArray(value.changes) ? value.changes.filter((line) => typeof line === "string") : [],
      ...(typeof value.runs === "number" ? { runs: value.runs } : {}),
    };
  } catch {
    return { versions: [], changes: [] };
  }
}
const save = (at: Places, next: State) => writeJson(join(at.kept, "state.json"), next);
const versionFolder = (at: Places, n: number) => join(at.kept, "versions", String(n));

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
  const kept = state(at);
  const runs = kept.versions.find((version) => version.n === kept.runs);
  const switchedOn = new Set(Array.isArray(own?.on) ? own.on : []);
  return {
    app: at.app,
    name: typeof own?.name === "string" ? own.name : at.app,
    home: typeof own?.home === "string" && !!own.home,
    changed: !runs || digestOf(at.folder) !== runs.digest,
    ...(kept.runs !== undefined ? { runs: kept.runs } : {}),
    versions: kept.versions,
    routines: routinesOf(own).map(({ id, name, cron }) => ({ id, name, when: when(cron), on: switchedOn.has(`routine:${id}`) })),
  };
}
/** A routine of the app, by its id. */
export const routine = (at: Places, id: string): Routine | undefined => routinesOf(definition(at.folder)).find((each) => each.id === id);

/** An app that has something in it but no version yet gets one: what it is now, so there is a way back. */
export function begin(at: Places): void {
  const kept = state(at);
  if (kept.versions.length || !definition(at.folder)?.home) return;
  keep(at, ["As it was before App Builder"]);
}
/** What the change under way does for the person, in App Builder's words: kept with its version. */
export function describe(at: Places, changes: string[]): void {
  save(at, {
    ...state(at),
    changes: changes
      .map((line) => line.trim().slice(0, 200))
      .filter(Boolean)
      .slice(0, 8),
  });
}
/**
 * The app's files as they are now become its next version, when they differ from the last one:
 * a change that loaded. Returns the version kept, or nothing when nothing changed.
 */
export function keep(at: Places, what?: string[]): Version | undefined {
  const kept = state(at);
  const digest = digestOf(at.folder);
  // The same as the version it is at, or as the newest: nothing changed.
  const same =
    kept.versions.find((version) => version.n === kept.runs && version.digest === digest) ??
    (kept.versions[0]?.digest === digest ? kept.versions[0] : undefined);
  if (same) {
    if (kept.runs !== same.n) save(at, { ...kept, runs: same.n });
    return undefined;
  }
  const n = Math.max(0, ...kept.versions.map((version) => version.n)) + 1;
  mirror(at.folder, versionFolder(at, n));
  const own = definition(versionFolder(at, n));
  if (own) writeJson(join(versionFolder(at, n), "agent.json"), built(own));
  const version: Version = {
    n,
    at: new Date().toISOString(),
    what: what?.length ? what : kept.changes.length ? kept.changes : [kept.versions.length ? "A change" : "First version"],
    digest,
  };
  const versions = [version, ...kept.versions].slice(0, VERSIONS_KEPT);
  for (const old of kept.versions.slice(VERSIONS_KEPT - 1)) rmSync(versionFolder(at, old.n), { recursive: true, force: true });
  save(at, { versions, runs: n, changes: [] });
  return version;
}
/**
 * An earlier version's files become the app's again, with the person's switches as they are. What
 * the app is now is kept first when it was not, so going back can be undone. The data is not touched.
 */
export function rollBack(at: Places, n: number): void {
  if (!state(at).versions.some((version) => version.n === n) || !existsSync(versionFolder(at, n)))
    throw new Error(`Version ${n} is not kept.`);
  keep(at, ["Before going back to version " + n]);
  const now = definition(at.folder);
  const from = versionFolder(at, n);
  mirror(from, at.folder);
  writeJson(join(at.folder, "agent.json"), withSwitches(definition(from) ?? {}, now));
  save(at, { ...state(at), runs: n, changes: [] });
}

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
