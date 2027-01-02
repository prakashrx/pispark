import type { HostFile } from "../../lib/markdown";

/** How a file in a session's files folder can be shown, from its name. */
export type FileKind = "image" | "pdf" | "markdown" | "text" | "audio" | "video" | "other";

const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i;
const MARKDOWN = /\.(md|markdown)$/i;
const AUDIO = /\.(mp3|wav|ogg|m4a)$/i;
const VIDEO = /\.(mp4|webm|mov)$/i;
/** Text that is plainly text, not code: shown as it is, without colours. */
const PLAIN = /\.(txt|csv|tsv|log|env\.example)$/i;
/** Where a file's extension isn't the highlighter's name for its language. */
const LANGUAGES: Record<string, string> = { mjs: "javascript", jsonl: "json", htm: "html", ps1: "powershell" };
const TEXT =
  /\.(txt|csv|tsv|json|jsonl|log|ya?ml|toml|ini|xml|html?|css|js|mjs|ts|tsx|jsx|py|rb|go|rs|java|kt|c|h|cpp|cs|sh|ps1|sql|env\.example)$/i;

export function fileKind(name: string): FileKind {
  if (IMAGE.test(name)) return "image";
  if (/\.pdf$/i.test(name)) return "pdf";
  if (MARKDOWN.test(name)) return "markdown";
  if (TEXT.test(name)) return "text";
  if (AUDIO.test(name)) return "audio";
  if (VIDEO.test(name)) return "video";
  return "other";
}

/** The language a text file is written in, for colouring it as code; none for plain text. */
export function codeLanguage(name: string): string | undefined {
  if (fileKind(name) !== "text" || PLAIN.test(name)) return undefined;
  const extension = name.split(".").at(-1)!.toLowerCase();
  return LANGUAGES[extension] ?? extension;
}

/** Where a session's file is read from, by its path in the files folder (`notes.txt`, `takes/voice 1.mp3`); inert data, as the server serves them. */
export const fileUrl = (sessionId: string, path: string) =>
  `/api/sessions/${sessionId}/attachments/${path.split("/").map(encodeURIComponent).join("/")}`;

/** The deepest a file may sit in the files folder, as the server allows. */
const FOLDER_DEPTH = 8;
/** One part of a file's path, as the server allows it: a plain name, not hidden, nothing that could reach elsewhere. */
const plainName = (name: string) =>
  name.length > 0 && name.length <= 200 && !name.startsWith(".") && !/[\\/:*?"<>|\u0000-\u001f\u007f]/.test(name);

/** A path's parts after `.` and `..`, or undefined when it climbs out of where it started. */
function settled(parts: string[]): string[] | undefined {
  const out: string[] = [];
  for (const part of parts) {
    if (part === "." || part === "") continue;
    if (part !== "..") out.push(part);
    else if (!out.pop()) return undefined;
  }
  return out;
}

/**
 * Where a picture is saved from, under a name worth keeping: one in the history has only a number for
 * an address, so the server is told what to call it. A file already has its name in its address.
 */
export function savedFrom(src: string, name: string): string {
  const url = new URL(src, location.href);
  if (!/\/items\/[^/]+\/parts\/\d+$/.test(url.pathname)) return src;
  const plain = name
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  url.searchParams.set("download", [...plain].slice(0, 80).join("").trim() || "image");
  return url.href;
}

/**
 * One of a session's files that a text names, in any of the ways an agent writes one: `files/<path>`,
 * the file's absolute path on the server, or its address; in one of the session's files, also relative
 * to the folder that file sits in (`beside`). Undefined for anything else, which PiSpark doesn't serve.
 */
export function sessionFile(session: string, href: string, beside?: string): HostFile | undefined {
  let path = href.replaceAll("\\", "/");
  try {
    path = decodeURIComponent(path);
  } catch {
    // A name with a bare `%` in it, written as it is.
  }
  const route = `/api/sessions/${session}/attachments/`;
  const own = `/sessions/${session}/files/`;
  let parts: string[] | undefined;
  if (path.startsWith(route)) parts = path.slice(route.length).split("/");
  else if (/^(?:[A-Za-z]:)?\/(?!\/)/.test(path))
    parts = path.includes(own) ? path.slice(path.indexOf(own) + own.length).split("/") : undefined;
  else if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(path) || path.startsWith("#")) parts = undefined;
  else if (/^(?:\.\/)?files\//.test(path)) parts = path.replace(/^(?:\.\/)?files\//, "").split("/");
  else if (beside !== undefined) parts = settled([...beside.split("/"), ...path.split("/")]);
  if (!parts || !parts.length || parts.length > FOLDER_DEPTH || !parts.every(plainName)) return undefined;
  const file = parts.join("/");
  const kind = fileKind(file);
  return { path: file, url: fileUrl(session, file), kind: kind === "image" || kind === "audio" || kind === "video" ? kind : "other" };
}
