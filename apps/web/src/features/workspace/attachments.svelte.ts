import { formatBytes } from "../../lib/bytes";
import type { RichPiece, RichToken } from "../../lib/ui/RichInput.svelte";
import type { HostFile } from "../../lib/markdown";
import { sessionFile } from "../files/file-kinds";

/** The most one attachment may weigh, and how many one message may carry (the server's limits). */
export const ATTACHMENT_MAX_BYTES = 100 * 1024 * 1024;
export const ATTACHMENTS_PER_MESSAGE = 20;

/** A file a person added to a message, from the moment it is pasted until the message is sent. */
export interface Attachment {
  id: string;
  file: File;
  /** The name the server stored it under, once uploaded. */
  name?: string;
  state: "waiting" | "uploading" | "done" | "failed";
  progress: number;
  /** Why it failed: too big to send, or why the upload did not work. */
  problem?: Problem;
  /** The server's answer when it failed with an error of its own. */
  status?: number;
  /** An image's picture, for the chip. */
  thumbnail?: string;
}

/** Why an attachment failed. */
export type Problem = "too-big" | "offline" | "busy" | "signed-out" | "gone" | "failed";
const PROBLEM: Record<Problem, string> = {
  "too-big": "over 100 MB",
  offline: "no connection",
  busy: "server busy, try again",
  "signed-out": "signed out",
  gone: "session not found",
  failed: "server error",
};
/** Why an attachment failed, in words: "server error (500)" names the server's answer. */
export function problemWords(item: Pick<Attachment, "problem" | "status">): string {
  const words = PROBLEM[item.problem ?? "failed"];
  return item.problem === "failed" && item.status ? `${words} (${item.status})` : words;
}
/** What a failed upload's answer means; 0 is no answer at all. */
export function problemOf(status: number): Problem {
  if (status === 0) return "offline";
  if (status === 413) return "too-big";
  if (status === 429 || status === 503) return "busy";
  if (status === 401 || status === 403) return "signed-out";
  if (status === 404) return "gone";
  return "failed";
}
/** Why a message cannot go yet: an attachment failed, or is still uploading. */
export type AttachmentsBlock = "failed" | "uploading";
export const BLOCKED: Record<AttachmentsBlock, string> = {
  failed: "Remove the attachment that could not be added.",
  uploading: "Waiting for attachments to upload…",
};

const TAG = /<file name="([^"]+)"><\/file>/g;
const tag = (name: string) => `<file name="${name}"></file>`;
let next = 0;

/**
 * The attachments of one draft. A chip is kept in the draft text as `<file name="<id>"></file>` where it
 * sits, so a draft stays a string. A session's draft uploads each file at once; Ask's draft has no session
 * yet, so it uploads when it is sent.
 */
export class Attachments {
  items = $state<Record<string, Attachment>>({});
  private uploads = new Map<string, XMLHttpRequest>();

  /** Adds files; uploads them now when `sessionId` is given. Answers the ids to place in the text. */
  add(files: File[], sessionId?: string): string[] {
    const room = ATTACHMENTS_PER_MESSAGE - Object.keys(this.items).length;
    return files.slice(0, Math.max(0, room)).map((file) => {
      const id = `a${++next}${Math.random().toString(36).slice(2, 6)}`;
      const tooBig = file.size > ATTACHMENT_MAX_BYTES;
      this.items[id] = {
        id,
        file,
        state: tooBig ? "failed" : "waiting",
        progress: 0,
        ...(tooBig ? { problem: "too-big" as const } : {}),
        ...(file.type.startsWith("image/") ? { thumbnail: URL.createObjectURL(file) } : {}),
      };
      if (sessionId && !tooBig) void this.upload(id, sessionId);
      return id;
    });
  }
  /** A chip left the text: its upload stops and it is forgotten (an uploaded file stays with the session). */
  remove(id: string) {
    this.uploads.get(id)?.abort();
    this.uploads.delete(id);
    const item = this.items[id];
    if (item?.thumbnail) URL.revokeObjectURL(item.thumbnail);
    delete this.items[id];
  }
  /** Uploads what has not been uploaded yet; whether all of `ids` are now on the server. */
  async uploadAll(ids: string[], sessionId: string): Promise<boolean> {
    await Promise.all(
      ids.map((id) => {
        const item = this.items[id];
        return item && item.state !== "done" && item.state !== "uploading" && item.problem !== "too-big"
          ? this.upload(id, sessionId)
          : undefined;
      }),
    );
    while (ids.some((id) => this.items[id]?.state === "uploading")) await new Promise((r) => setTimeout(r, 50));
    return ids.every((id) => this.items[id]?.state === "done");
  }
  private upload(id: string, sessionId: string): Promise<void> {
    const item = this.items[id];
    if (!item) return Promise.resolve();
    item.state = "uploading";
    item.progress = 0;
    item.problem = undefined;
    item.status = undefined;
    return new Promise((done) => {
      const xhr = new XMLHttpRequest();
      this.uploads.set(id, xhr);
      xhr.open("POST", `/api/sessions/${sessionId}/attachments`);
      xhr.setRequestHeader("Content-Type", "application/octet-stream");
      xhr.setRequestHeader("X-File-Name", encodeURIComponent(item.file.name.replace(/[\\/:*?"<>|]/g, "_") || "file"));
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && this.items[id]) this.items[id].progress = event.loaded / event.total;
      };
      const finish = (problem?: Problem, name?: string) => {
        this.uploads.delete(id);
        const current = this.items[id];
        if (current) {
          current.state = problem ? "failed" : "done";
          current.problem = problem;
          current.status = problem === "failed" && xhr.status >= 400 ? xhr.status : undefined;
          current.name = name;
          current.progress = problem ? 0 : 1;
        }
        done();
      };
      xhr.onload = () => {
        if (xhr.status === 201) {
          try {
            return finish(undefined, (JSON.parse(xhr.responseText) as { name: string }).name);
          } catch {
            return finish("failed");
          }
        }
        finish(problemOf(xhr.status));
      };
      xhr.onerror = () => finish("offline");
      xhr.onabort = () => done();
      xhr.send(item.file);
    });
  }

  /** How each chip looks. */
  get tokens(): Record<string, RichToken> {
    const out: Record<string, RichToken> = {};
    for (const item of Object.values(this.items)) {
      const words = `${item.file.name}, ${formatBytes(item.file.size)}`;
      out[item.id] = {
        label: item.file.name,
        detail: item.problem ? problemWords(item) : formatBytes(item.file.size),
        ...(item.thumbnail && !item.problem ? { thumbnail: item.thumbnail } : {}),
        ...(item.state === "uploading" ? { state: "working" as const, progress: item.progress } : {}),
        ...(item.state === "failed" ? { state: "failed" as const } : {}),
        description:
          item.state === "failed" ? `${words}: ${problemWords(item)}` : item.state === "uploading" ? `${words}, uploading` : words,
      };
    }
    return out;
  }
  /** Why the first of `ids` that failed did, in words. */
  why(ids: string[]): string | undefined {
    const failed = ids.map((id) => this.items[id]).find((item) => item?.state === "failed");
    return failed && problemWords(failed);
  }
  /** Some chip failed, or is still uploading: the message cannot go yet (`BLOCKED` says it in words). */
  get blocked(): AttachmentsBlock | undefined {
    const items = Object.values(this.items);
    if (items.some((item) => item.state === "failed")) return "failed";
    if (items.some((item) => item.state === "uploading")) return "uploading";
    return undefined;
  }

  /** The draft as the rich input's pieces: each tag of a known attachment becomes its chip. */
  pieces(draft: string): RichPiece[] {
    const pieces: RichPiece[] = [];
    let at = 0;
    for (const match of draft.matchAll(TAG)) {
      if (!this.items[match[1]!]) continue;
      pieces.push(draft.slice(at, match.index), { token: match[1]! });
      at = match.index! + match[0].length;
    }
    pieces.push(draft.slice(at));
    return pieces.filter((piece) => piece !== "");
  }
  /** The rich input's pieces as the draft. */
  static draft(pieces: RichPiece[]): string {
    return pieces.map((piece) => (typeof piece === "string" ? piece : tag(piece.token))).join("");
  }
  /** The attachments a draft places, in order. */
  placed(draft: string): string[] {
    return [...draft.matchAll(TAG)].map((match) => match[1]!).filter((id) => this.items[id]);
  }
  /** What a send carries: the text with each chip named by its stored name, and those names in order. */
  outgoing(draft: string): { text: string; attachments: string[] } {
    const attachments: string[] = [];
    const text = draft.replace(TAG, (whole, id: string) => {
      const name = this.items[id]?.name;
      if (!name) return whole;
      attachments.push(name);
      return tag(name);
    });
    return { text, attachments };
  }
  /** After a send: the chips that went are forgotten. */
  sent(ids: string[]) {
    for (const id of ids) {
      const item = this.items[id];
      if (item?.thumbnail) URL.revokeObjectURL(item.thumbnail);
      delete this.items[id];
    }
  }
}

/** A file a sent message names: shown as a chip, or a thumbnail for an image; `file` when it is this session's. */
export interface NamedFile {
  name: string;
  file?: HostFile;
}
/**
 * A sent message's text with its `<file>` tags as files, in place. A tag pointing into this session's own
 * `files/` folder is that file; any other tag shows only its file name.
 */
export function namedFiles(text: string, sessionId: string | undefined): (string | NamedFile)[] {
  const out: (string | NamedFile)[] = [];
  let at = 0;
  for (const match of text.matchAll(TAG)) {
    const path = match[1]!;
    const name = path.split(/[\\/]/).at(-1) || path;
    const file = sessionId !== undefined && /^(?:[A-Za-z]:)?[\\/]/.test(path) ? sessionFile(sessionId, path) : undefined;
    out.push(text.slice(at, match.index), { name, ...(file ? { file } : {}) });
    at = match.index! + match[0].length;
  }
  out.push(text.slice(at));
  return out.filter((piece) => piece !== "");
}
