/**
 * Completing a path as it is typed, in the host's own style: the folder before the last separator
 * is listed, and its entries that start with what follows are offered.
 */

/** A path typed for the host: on Windows `/` reads as `\`. */
export function hostPath(typed: string, separator: string): string {
  return separator === "\\" ? typed.replaceAll("/", "\\") : typed;
}

/** The folder to list and the start of the name in it; no folder when nothing names one yet. */
export function splitPath(typed: string, separator: string): { dir?: string; rest: string } {
  const path = hostPath(typed.trimStart(), separator);
  const at = path.lastIndexOf(separator);
  if (at < 0) return path === "~" ? { dir: `~${separator}`, rest: "" } : { rest: path };
  return { dir: path.slice(0, at + 1), rest: path.slice(at + 1) };
}

/** A name in a folder, the way the host joins them. */
export const joinPath = (dir: string, name: string) => dir + name;

/** Whether the host compares names without case (Windows). */
export const foldsCase = (separator: string) => separator === "\\";

/** What a system keeps for itself in a folder: offered only when typed for. */
const SYSTEM = /^(?:\$|System Volume Information$)/;

/** The entries of a folder that complete `rest`; dot-entries and system ones only when typed for. */
export function completions(names: string[], rest: string, separator: string): string[] {
  const fold = foldsCase(separator) ? (s: string) => s.toLowerCase() : (s: string) => s;
  const start = fold(rest);
  return names.filter(
    (name) => fold(name).startsWith(start) && (rest.startsWith(".") || !name.startsWith(".")) && (rest.length > 0 || !SYSTEM.test(name)),
  );
}

/** A path without a separator at its end, unless it is a root ("/", "C:\"). */
export function trimSeparator(path: string, separator: string): string {
  const root = separator === "\\" ? /^[a-z]:\\$/i.test(path) : path === "/";
  return !root && path.length > 1 && path.endsWith(separator) ? path.slice(0, -1) : path;
}

/** A path that names its own place: a drive or root, or ~ for home. Anything else is relative to a folder. */
export function isAbsolutePath(typed: string, separator: string): boolean {
  if (/^~(?:$|[\\/])/.test(typed)) return true;
  return separator === "\\" ? /^(?:[a-z]:[\\/]|[\\/]{2})/i.test(typed) : typed.startsWith("/");
}

/** Where the last folder ends in what is typed: after its last separator (on Windows `/` or `\`). */
export function folderPart(typed: string, separator: string): string {
  const at = separator === "\\" ? Math.max(typed.lastIndexOf("/"), typed.lastIndexOf("\\")) : typed.lastIndexOf("/");
  return typed.slice(0, at + 1);
}
