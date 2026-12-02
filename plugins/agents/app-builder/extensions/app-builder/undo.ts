import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { definition, withSwitches, writeJson, type Places } from "./app.js";

/**
 * One Undo: App Builder's newest change to an app, taken back. When a turn starts, the app's
 * files are copied aside (`app-builder/<app>/next`); a turn that changed the app makes that copy
 * what Undo goes back to (`before`), and a turn that did not leaves the last one as it was.
 * Undo puts the copy back with the person's switches and the data as they are now.
 *
 * Never copied, never touched: the app's own `.git` and its installed packages.
 * Nothing here talks to PiSpark.
 */

const LEFT_ALONE = new Set([".git", "node_modules"]);
const before = (at: Places) => join(at.kept, "before");
const next = (at: Places) => join(at.kept, "next");

/** Makes `to` hold what `from` holds, leaving each side's `.git` and installed packages alone. */
function mirror(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  const wanted = readdirSync(from).filter((name) => !LEFT_ALONE.has(name));
  for (const name of readdirSync(to))
    if (!LEFT_ALONE.has(name) && !wanted.includes(name)) rmSync(join(to, name), { recursive: true, force: true });
  for (const name of wanted) {
    const source = join(from, name);
    const target = join(to, name);
    const folder = statSync(source).isDirectory();
    if (existsSync(target) && statSync(target).isDirectory() !== folder) rmSync(target, { recursive: true, force: true });
    if (folder) mirror(source, target);
    else copyFileSync(source, target);
  }
}

/** The app's files as they are now, copied aside: called when a turn starts. */
export function remember(at: Places): void {
  rmSync(next(at), { recursive: true, force: true });
  mirror(at.folder, next(at));
}

/** A turn is over: when it changed the app, what was copied before it becomes what Undo goes back to. */
export function settle(at: Places, changed: boolean): void {
  if (!existsSync(next(at))) return;
  if (!changed) return void rmSync(next(at), { recursive: true, force: true });
  rmSync(before(at), { recursive: true, force: true });
  renameSync(next(at), before(at));
}

/** Whether there is a change to undo. */
export const undoable = (at: Places): boolean => existsSync(before(at));

/** The app's files go back to what they were before the newest change. Its data is not touched. */
export function undo(at: Places): void {
  if (!undoable(at)) throw new Error("There is no change to undo.");
  const now = definition(at.folder);
  mirror(before(at), at.folder);
  writeJson(join(at.folder, "agent.json"), withSwitches(definition(before(at)) ?? {}, now));
  rmSync(before(at), { recursive: true, force: true });
}
