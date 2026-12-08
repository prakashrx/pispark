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

/**
 * An image a Markdown file names relative to itself (`pic.png`, `./pic.png`), read from beside it:
 * the same place, same kind of address. Nothing outside that place, and only images.
 */
export function besideFile(fileUrl: string, href: string): string | undefined {
  if (/^[a-z][a-z0-9+.-]*:|^\/|^\\/i.test(href)) return undefined;
  const base = new URL(fileUrl, "http://here");
  let found: URL;
  try {
    found = new URL(href, base);
  } catch {
    return undefined;
  }
  const folder = base.pathname.slice(0, base.pathname.lastIndexOf("/") + 1);
  if (found.origin !== base.origin || !found.pathname.startsWith(folder) || fileKind(decodeURIComponent(found.pathname)) !== "image")
    return undefined;
  return found.pathname;
}

/** Where a session's file is read from (inert data, as the server serves attachments). */
export const fileUrl = (sessionId: string, name: string) => `/api/sessions/${sessionId}/attachments/${encodeURIComponent(name)}`;

/** Markdown can name an image in the current session by file path or by its attachment URL. */
export function sessionImageUrl(session: string, href: string): string | undefined {
  let path: string;
  try {
    path = decodeURIComponent(href).replaceAll("\\", "/");
  } catch {
    return undefined;
  }
  const route = fileUrl(session, "");
  const file = path.startsWith(route)
    ? path.slice(route.length)
    : /^(?:\.\/)?files\//.test(path)
      ? path.replace(/^(?:\.\/)?files\//, "")
      : /^(?:[A-Za-z]:)?\/(?!\/)/.test(path)
        ? path
            .split("/sessions/" + session + "/files/")
            .slice(1)
            .at(0)
        : undefined;
  if (!file || file.length > 200 || file.startsWith(".") || /[/:*?"<>|\u0000-\u001f\u007f]/.test(file) || fileKind(file) !== "image")
    return undefined;
  return fileUrl(session, file);
}
