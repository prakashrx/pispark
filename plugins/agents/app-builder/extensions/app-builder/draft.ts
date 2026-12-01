import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/**
 * What App Builder does to a draft, as plain work on folders. PiSpark knows only the mark
 * (`"draft": "<app>"` in agent.json); making a draft's contents, publishing it, keeping versions
 * and going back to one are done here.
 *
 * - The draft is an agent's folder, `agents/<draft>`, and its data is `apps/<draft>`.
 * - The app is `agents/<app>`, and its data is `apps/<app>`.
 * - What App Builder keeps about an app is in `app-builder/<app>`: `state.json`, the published
 *   versions (`versions/<n>`) and the app's data from just before a publish (`data/<n>`).
 *
 * Nothing here talks to PiSpark: it watches the agents folder itself, so an app shows a new
 * version, and a draft a change, by reloading on their own.
 */

/** Never copied, in either direction: a draft's own history stays with the draft. */
const NOT_COPIED = new Set([".git"]);
/** Not read for a digest: what is installed follows from the lockfile, which is. */
const NOT_READ = new Set([".git", "node_modules"]);
export const VERSIONS_KEPT = 10;
export const DATA_KEPT = 3;
/** An app's data is kept at a publish only when it is this small. */
const DATA_BYTES = 200 * 1024 * 1024;
const DATA_FILES = 5000;
const ID = /^[a-z0-9][a-z0-9-]{0,47}$/;

export interface Places {
  /** PiSpark's data folder. */
  home: string;
  draftId: string;
  /** The app this is a draft of: its agent's id, now or once it is published. */
  app: string;
  draft: string;
  published: string;
  draftData: string;
  appData: string;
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
  draft?: string;
  home?: string;
  on?: string[];
  off?: string[];
  routines?: Routine[];
};
export interface Version {
  n: number;
  /** When it was published (ISO time). */
  at: string;
  /** What changed, in App Builder's words. */
  what: string[];
  digest: string;
}
interface State {
  /** Newest first. */
  versions: Version[];
  /** The version on Home. Not the newest after going back. */
  runs?: number;
  /** When the app's data was last copied for the draft (ISO time). */
  copied?: string;
  /** What the draft changes since the version it started from, said by App Builder for the person. */
  changes: string[];
}
/** Everything the preview shows about a draft. */
export interface Look {
  app: string;
  draft: string;
  name: string;
  /** The draft is an app: it names a home view. Until then there is nothing to show. */
  home: boolean;
  /** The app is on Home. */
  published: boolean;
  /** The draft differs from what is on Home. */
  changed: boolean;
  runs?: number;
  versions: (Version & { data: boolean })[];
  copied?: string;
  changes: string[];
  routines: { id: string; name: string; when: string; fresh: boolean }[];
}

/** A draft's places, from the folder its builder works in; nothing when that is not a draft's folder. */
export function places(cwd: string): Places | undefined {
  if (basename(dirname(cwd)) !== "agents") return undefined;
  const app = definition(cwd)?.draft;
  const draftId = basename(cwd);
  if (typeof app !== "string" || !ID.test(app) || !ID.test(draftId) || app === draftId) return undefined;
  const home = dirname(dirname(cwd));
  return {
    home,
    draftId,
    app,
    draft: cwd,
    published: join(home, "agents", app),
    draftData: join(home, "apps", draftId),
    appData: join(home, "apps", app),
    kept: join(home, "app-builder", app),
  };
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
const personal = (name: string) => name.startsWith("routine:") || name.startsWith("hold:");
/**
 * What a draft puts on Home: itself without the mark, with the person's switches as they are on
 * the app now. A routine the draft adds has no switch there yet, so it arrives switched off.
 */
function forHome(draft: Definition, app?: Definition): Definition {
  const { draft: _mark, on, off, ...rest } = draft;
  const list = (own: string[] | undefined, theirs: string[] | undefined) => [
    ...(Array.isArray(own) ? own : []).filter((name) => typeof name === "string" && !personal(name)),
    ...(Array.isArray(theirs) ? theirs : []).filter((name) => typeof name === "string" && personal(name)),
  ];
  const next: Definition = { ...rest };
  const turnedOn = list(on, app?.on);
  const turnedOff = list(off, app?.off);
  if (turnedOn.length) next.on = turnedOn;
  if (turnedOff.length) next.off = turnedOff;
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
/** What a folder would put on Home, as a digest: the same for a draft and the app made from it. */
export function digestOf(folder: string): string {
  const hash = createHash("sha256");
  for (const file of files(folder, NOT_READ)) {
    hash.update(`${file}\0`);
    const own = file === "agent.json" ? definition(folder) : undefined;
    hash.update(own ? JSON.stringify(forHome(own)) : readFileSync(join(folder, file)));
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
/** Whether a folder is small enough to keep a copy of. */
function small(folder: string): boolean {
  let bytes = 0;
  let count = 0;
  const folders = [folder];
  while (folders.length) {
    const at = folders.pop()!;
    for (const name of readdirSync(at)) {
      const found = statSync(join(at, name));
      if (found.isDirectory()) folders.push(join(at, name));
      else if ((bytes += found.size) > DATA_BYTES || ++count > DATA_FILES) return false;
    }
  }
  return true;
}
const filled = (folder: string) => existsSync(folder) && readdirSync(folder).length > 0;

function state(at: Places): State {
  try {
    const value = JSON.parse(readFileSync(join(at.kept, "state.json"), "utf8")) as Partial<State>;
    return {
      versions: Array.isArray(value.versions) ? value.versions : [],
      changes: Array.isArray(value.changes) ? value.changes.filter((line) => typeof line === "string") : [],
      ...(typeof value.runs === "number" ? { runs: value.runs } : {}),
      ...(typeof value.copied === "string" ? { copied: value.copied } : {}),
    };
  } catch {
    return { versions: [], changes: [] };
  }
}
const save = (at: Places, next: State) => writeJson(join(at.kept, "state.json"), next);
const versionFolder = (at: Places, n: number) => join(at.kept, "versions", String(n));
/** The app's data as it was just before version `n` was published. */
const dataFolder = (at: Places, n: number) => join(at.kept, "data", String(n));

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

/** The draft as the preview shows it. Reads the folders as they are now. */
export function look(at: Places): Look {
  const draft = definition(at.draft);
  const app = definition(at.published);
  const kept = state(at);
  const runs = kept.versions.find((version) => version.n === kept.runs);
  const known = new Set(routinesOf(app).map((routine) => routine.id));
  return {
    app: at.app,
    draft: at.draftId,
    name: typeof draft?.name === "string" ? draft.name : at.app,
    home: typeof draft?.home === "string" && !!draft.home,
    published: !!app,
    // Against the version on Home when one was kept; an app made by hand is read as it is.
    changed: !app || digestOf(at.draft) !== (runs?.digest ?? digestOf(at.published)),
    ...(kept.runs !== undefined ? { runs: kept.runs } : {}),
    versions: kept.versions.map((version) => ({
      ...version,
      // Going back to it can put the data back too: the data from when the next version replaced it.
      data: kept.runs !== undefined && version.n < kept.runs && existsSync(dataFolder(at, version.n + 1)),
    })),
    ...(kept.copied ? { copied: kept.copied } : {}),
    changes: kept.changes,
    routines: routinesOf(draft).map(({ id, name, cron }) => ({ id, name, when: when(cron), fresh: !known.has(id) })),
  };
}
/** A routine of the draft, by its id. */
export const routine = (at: Places, id: string): Routine | undefined => routinesOf(definition(at.draft)).find((each) => each.id === id);

/** The app's data is copied for the draft: what is tried in the draft stays in the draft. */
export function copyData(at: Places): void {
  if (existsSync(at.appData)) mirror(at.appData, at.draftData);
  else rmSync(at.draftData, { recursive: true, force: true });
  save(at, { ...state(at), copied: new Date().toISOString() });
}
/** The draft becomes what the app is, with the mark and the builder's own history kept. */
function fromApp(at: Places): void {
  const mark = definition(at.draft)?.draft ?? at.app;
  mirror(at.published, at.draft);
  writeJson(join(at.draft, "agent.json"), { ...definition(at.published), draft: mark });
  copyData(at);
}
/** A draft is empty until something was built in it: only the name and the mark PiSpark gave it. */
function empty(at: Places): boolean {
  const own = definition(at.draft);
  return files(at.draft, NOT_READ).every((file) => file === "agent.json") && !own?.home && !Object.keys(own?.resources ?? {}).length;
}
/**
 * A draft PiSpark made empty for an app that is on Home is filled from the app, and an app that
 * was never published from here gets its first version: what it is now, so there is a way back.
 * True when the draft was filled.
 */
export function begin(at: Places): boolean {
  if (!existsSync(join(at.published, "agent.json"))) return false;
  const kept = state(at);
  if (!kept.versions.length) {
    mirror(at.published, versionFolder(at, 1));
    save(at, {
      ...kept,
      versions: [{ n: 1, at: new Date().toISOString(), what: ["As it was before App Builder"], digest: digestOf(at.published) }],
      runs: 1,
    });
  }
  if (!empty(at)) return false;
  fromApp(at);
  return true;
}
/** What the draft changes for the person, in App Builder's words: shown when they publish. */
export function describe(at: Places, changes: string[]): void {
  save(at, {
    ...state(at),
    changes: changes
      .map((line) => line.trim().slice(0, 200))
      .filter(Boolean)
      .slice(0, 8),
  });
}

/** The app's files become those of a kept folder (the draft, or a version), with the person's switches as they are. */
function putOnHome(at: Places, from: string): void {
  const app = definition(at.published);
  const next = forHome(definition(from) ?? {}, app);
  mirror(from, at.published);
  writeJson(join(at.published, "agent.json"), next);
}
/**
 * The draft goes on Home as the app's next version. The app's data from just before is kept (when
 * it is small), so going back can put it back; a new app's data begins as the draft's.
 */
export function publish(at: Places): Version {
  const draft = definition(at.draft);
  if (!draft?.home) throw new Error("There is nothing to publish yet: the draft has no home view.");
  const kept = state(at);
  const n = Math.max(0, ...kept.versions.map((version) => version.n)) + 1;
  const first = !existsSync(join(at.published, "agent.json"));
  if (!first && filled(at.appData) && small(at.appData)) mirror(at.appData, dataFolder(at, n));
  putOnHome(at, at.draft);
  if (first && filled(at.draftData) && !filled(at.appData)) mirror(at.draftData, at.appData);
  mirror(at.published, versionFolder(at, n));
  const version: Version = {
    n,
    at: new Date().toISOString(),
    what: kept.changes.length ? kept.changes : [first ? "First version" : "An update"],
    digest: digestOf(at.published),
  };
  const versions = [version, ...kept.versions].slice(0, VERSIONS_KEPT);
  for (const old of kept.versions.slice(VERSIONS_KEPT - 1)) rmSync(versionFolder(at, old.n), { recursive: true, force: true });
  // Data is kept from before the last few publishes only.
  for (const each of existsSync(join(at.kept, "data")) ? readdirSync(join(at.kept, "data")) : [])
    if (Number(each) <= n - DATA_KEPT) rmSync(join(at.kept, "data", each), { recursive: true, force: true });
  save(at, { versions, runs: n, changes: [], copied: first ? new Date().toISOString() : kept.copied });
  return version;
}
/** An earlier version is what runs again. The draft is not touched. With `data`, the app's data goes back with it. */
export function rollBack(at: Places, n: number, data: boolean): void {
  const kept = state(at);
  if (!kept.versions.some((version) => version.n === n) || !existsSync(versionFolder(at, n))) throw new Error(`Version ${n} is not kept.`);
  if (data) {
    const before = dataFolder(at, n + 1);
    if (kept.runs === undefined || n >= kept.runs || !existsSync(before)) throw new Error(`The data from version ${n} is not kept.`);
    mirror(before, at.appData);
  }
  putOnHome(at, versionFolder(at, n));
  save(at, { ...kept, runs: n });
}
/** The draft is given up: it becomes what is on Home again, or, for an app never published, empty. */
export function discard(at: Places): void {
  if (existsSync(join(at.published, "agent.json"))) {
    fromApp(at);
    save(at, { ...state(at), changes: [] });
    return;
  }
  const own = definition(at.draft);
  for (const name of readdirSync(at.draft)) if (!NOT_COPIED.has(name)) rmSync(join(at.draft, name), { recursive: true, force: true });
  writeJson(join(at.draft, "agent.json"), { name: own?.name ?? at.app, resources: {}, draft: at.app });
  rmSync(at.draftData, { recursive: true, force: true });
  save(at, { ...state(at), changes: [] });
}
