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

/** The entries of a folder that complete `rest`, dot-entries only when asked for with a dot. */
export function completions(names: string[], rest: string, separator: string): string[] {
  const fold = foldsCase(separator) ? (s: string) => s.toLowerCase() : (s: string) => s;
  const start = fold(rest);
  return names.filter((name) => fold(name).startsWith(start) && (rest.startsWith(".") || !name.startsWith(".")));
}

/** A path without a separator at its end, unless it is a root ("/", "C:\"). */
export function trimSeparator(path: string, separator: string): string {
  const root = separator === "\\" ? /^[a-z]:\\$/i.test(path) : path === "/";
  return !root && path.length > 1 && path.endsWith(separator) ? path.slice(0, -1) : path;
}
