import { readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve, sep } from "node:path";
import type { FolderListing } from "../../contract/protocol.js";

/** The most entries one listing returns; a folder with more says so. */
const MOST = 1000;

/** `~` is the host's home; a path is the host's own (on Windows `/` reads as `\`). */
export function expandPath(path: string): string {
  const typed = path.trim();
  if (typed === "~" || /^~[\\/]/.test(typed)) return join(homedir(), typed.slice(1));
  return typed;
}

/**
 * What is in one folder on the host, for completing a path as it is typed: its folders and, when
 * asked, its files, by name. Nothing is read beyond the names. A path that isn't a folder says so.
 */
export async function listFolder(path: string, files = false): Promise<FolderListing> {
  const base = { separator: sep, home: homedir() };
  const expanded = expandPath(path);
  if (!expanded || !isAbsolute(expanded) || expanded.length > 4096) return { ...base, path: expanded, exists: false, folders: [] };
  const full = resolve(expanded);
  try {
    if (!(await stat(full)).isDirectory()) return { ...base, path: full, exists: false, folders: [] };
    const entries = await readdir(full, { withFileTypes: true });
    const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });
    const folders = entries
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort(byName);
    const found = files
      ? entries
          .filter((e) => e.isFile())
          .map((e) => e.name)
          .sort(byName)
      : [];
    return {
      ...base,
      path: full,
      exists: true,
      folders: folders.slice(0, MOST),
      ...(files ? { files: found.slice(0, MOST) } : {}),
      ...(folders.length > MOST || found.length > MOST ? { more: true as const } : {}),
    };
  } catch {
    return { ...base, path: full, exists: false, folders: [] };
  }
}
