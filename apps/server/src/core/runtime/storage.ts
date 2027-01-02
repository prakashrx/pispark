import type { SessionManager } from "@earendil-works/pi-coding-agent";
import { THINKING_LEVELS, type ThinkingLevel } from "../../contract/agent-protocol.js";
import { UUID } from "../../contract/ids.js";
import type { Ask } from "../../contract/protocol.js";
import {
  closeSync,
  existsSync,
  fsyncSync,
  ftruncateSync,
  futimesSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  type Stats,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { RuntimeError } from "./errors.js";
import { writeAtomic } from "../files.js";
import { silentLogger, type SafeLogger } from "../logger.js";
import { validChoice } from "./provider-storage.js";
import type { ModelChoice } from "../../contract/provider-protocol.js";
import { validSessionTitle } from "../../contract/session-title.js";
import { validAgentId } from "../agents/format.js";

/**
 * Calls `each` with every non-blank line of a file, read a piece at a time: a transcript of any size
 * is checked without holding it whole. A newline byte never occurs inside a UTF-8 character.
 * `start` is the byte the line starts at; only the last line can be not `ended` by a newline.
 */
function forEachLine(path: string, each: (line: string, start: number, ended: boolean) => void): void {
  const fd = openSync(path, "r");
  try {
    const chunk = Buffer.alloc(1024 * 1024);
    let pending: Buffer[] = [];
    let lineStart = 0;
    const flush = (end: Buffer, ended: boolean) => {
      const bytes = Buffer.concat([...pending, end]);
      const line = bytes.toString("utf8");
      pending = [];
      if (line.trim()) each(line, lineStart, ended);
      lineStart += bytes.length + 1;
    };
    for (let read; (read = readSync(fd, chunk, 0, chunk.length, null)) > 0;) {
      let start = 0;
      for (let at = chunk.indexOf(10, 0); at !== -1 && at < read; at = chunk.indexOf(10, start)) {
        flush(chunk.subarray(start, at), true);
        start = at + 1;
      }
      if (start < read) pending.push(Buffer.from(chunk.subarray(start, read)));
    }
    flush(Buffer.alloc(0), false);
  } finally {
    closeSync(fd);
  }
}

/** `session.json`: what PiSpark knows about a session. Pi's JSONL beside it is the transcript. */
export interface SessionMetadata {
  version: 2;
  id: string;
  cwd: string;
  agent: string;
  model?: ModelChoice;
  createdAt: string;
  title?: string;
  /** A person named the session, or what started it for them gave it a title: the agent's title tool no longer changes it. */
  renamed?: true;
  /** The thinking level chosen for this session, over its agent's. */
  thinking?: ThinkingLevel;
  /** When a person last looked at it (any device); newer activity makes it unread. */
  seenAt?: string;
  /** A run was in progress; set before model or tool side effects. */
  active: boolean;
  interrupted: boolean;
  /** Setup fingerprint when the session last started. */
  setup?: string;
  /** A prompt waiting for a run slot, kept so a restart does not lose it. */
  queued?: string;
  /** Put away, by the person or (a child that was not kept) when it was done: not listed or opened until restored. */
  archived?: true;
  /** Uploads have been recorded from this session’s creation. */
  tracksUploads?: true;
  /** The session that started this one (a child session); its runs report back to it. */
  parent?: string;
  /** Source of a manual fork, for navigation only. */
  forkOf?: string;
  /**
   * An ask its parent made that it has not answered yet, and where in its transcript the ask
   * began. Its parent hears once per ask, when the child is at rest (see `Children`).
   */
  ask?: { from: number };
  /** How its last ask ended, until it is asked again. */
  ended?: Pick<Ask, "state" | "detail">;
  /** Its last note to whoever asked it, since it was last asked; for a session the person started, its last note to them. */
  note?: string;
  /** For a session the person started: how many notes it left since they last looked. */
  notes?: number;
  /** What it raised with whoever asked it, until that is answered: it is owed an answer. */
  raise?: string;
  /** Code in its parent takes its answers and raises itself: they wait to be taken, and wake nobody. */
  collect?: true;
  /** Its parent keeps it when it has answered, to tell it more later; without it, it is put away once it is done. */
  keep?: true;
  /** The agent (an app's id) whose session started it as a conversation of the person's own: it is theirs, and only says where it came from. */
  from?: string;
  /** The schedule or app routine this session is one run of, and when that run was due. */
  schedule?: { id: string; due: string };
  /** An extension keeps it loaded while no one watches (`pispark:hold`), and why. */
  held?: { extension: string; reason: string };
  /** Its app agent's own session: the app itself, the one its icon opens. An app has one. */
  app?: true;
}

/** A person looked at the session at `at`: it is read, and its notes are no longer new. */
export function looked(metadata: SessionMetadata, at: string): SessionMetadata {
  const { notes: _notes, ...rest } = metadata;
  return { ...rest, seenAt: at };
}

export function validateId(id: string): void {
  if (typeof id !== "string" || !UUID.test(id)) throw new RuntimeError("invalid-input");
}
/** An entry of a session's history, named as Pi named it. */
export function validateEntryId(entryId: string): void {
  if (typeof entryId !== "string" || !entryId || entryId.length > 64) throw new RuntimeError("invalid-input");
}

/** `<home>/sessions/<id>/`. The session ID is the folder name and is not repeated in session.json. */
export class SessionStorage {
  readonly root: string;
  private catalog = new Map<string, SessionMetadata>();
  private rescanAt = 0;
  /** When each session last did something (ms), from its transcript or its running session; cleared on rescan. */
  private readonly activity = new Map<string, number>();
  /**
   * Each session's transcript once it has one. Pi names it once and never renames it, so a path found
   * stays right until the session is removed; a session without one yet is looked for again.
   */
  private readonly transcripts = new Map<string, string>();
  /** Transcripts found whole, by path, with the size and time they had then: unchanged, they aren't read again. */
  private readonly validated = new Map<string, string>();
  unreadable = 0;
  constructor(
    root: string,
    private readonly logger: SafeLogger = silentLogger,
  ) {
    this.root = resolve(root);
    try {
      mkdirSync(this.root, { recursive: true, mode: 0o700 });
    } catch {
      throw new RuntimeError("storage");
    }
  }
  directory(id: string): string {
    validateId(id);
    return join(this.root, id);
  }
  prepare(id: string): string {
    const dir = this.directory(id);
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      if (lstatSync(dir).isSymbolicLink()) throw new Error();
      return dir;
    } catch {
      throw new RuntimeError("storage");
    }
  }
  read(id: string): SessionMetadata {
    try {
      const value = JSON.parse(readFileSync(join(this.directory(id), "session.json"), "utf8")) as Omit<SessionMetadata, "id">;
      if (
        value.version !== 2 ||
        typeof value.cwd !== "string" ||
        !validAgentId(value.agent) ||
        (value.model !== undefined && !validChoice(value.model)) ||
        typeof value.createdAt !== "string" ||
        (value.title !== undefined && !validSessionTitle(value.title)) ||
        (value.renamed !== undefined && value.renamed !== true) ||
        (value.thinking !== undefined && !THINKING_LEVELS.includes(value.thinking)) ||
        (value.seenAt !== undefined && (typeof value.seenAt !== "string" || Number.isNaN(Date.parse(value.seenAt)))) ||
        typeof value.active !== "boolean" ||
        typeof value.interrupted !== "boolean" ||
        (value.setup !== undefined && !/^[a-f0-9]{64}$/.test(value.setup)) ||
        (value.queued !== undefined && (typeof value.queued !== "string" || value.queued.length > 64 * 1024)) ||
        (value.archived !== undefined && value.archived !== true) ||
        (value.forkOf !== undefined && (typeof value.forkOf !== "string" || !UUID.test(value.forkOf) || value.forkOf === id)) ||
        (value.parent !== undefined && (typeof value.parent !== "string" || !UUID.test(value.parent))) ||
        (value.ended !== undefined && (!value.ended || typeof value.ended.state !== "string")) ||
        (value.note !== undefined && typeof value.note !== "string") ||
        (value.notes !== undefined && (!Number.isSafeInteger(value.notes) || value.notes < 1)) ||
        (value.raise !== undefined && typeof value.raise !== "string") ||
        (value.collect !== undefined && value.collect !== true) ||
        (value.keep !== undefined && value.keep !== true) ||
        (value.from !== undefined && !validAgentId(value.from)) ||
        (value.ask !== undefined && (!value.ask || !Number.isSafeInteger(value.ask.from) || value.ask.from < 0)) ||
        (value.schedule !== undefined &&
          (!value.schedule ||
            typeof value.schedule.id !== "string" ||
            !value.schedule.id ||
            value.schedule.id.length > 200 ||
            typeof value.schedule.due !== "string" ||
            Number.isNaN(new Date(value.schedule.due).getTime()))) ||
        (value.held !== undefined &&
          (!value.held ||
            typeof value.held.extension !== "string" ||
            typeof value.held.reason !== "string" ||
            value.held.reason.length > 200))
      )
        throw new Error();
      // What older versions kept: Agent Builder's hidden sessions (`edits`, `context`), how a child reported (`report`), and an app's own badge (`badge`).
      const {
        edits: _edits,
        context: _context,
        report: _report,
        badge: _badge,
        ...kept
      } = value as SessionMetadata & { edits?: unknown; context?: unknown; report?: unknown; badge?: unknown };
      return { ...kept, id };
    } catch (error) {
      if (error instanceof RuntimeError) throw error;
      if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new RuntimeError("not-found");
      throw new RuntimeError("storage");
    }
  }
  write(metadata: SessionMetadata): void {
    const dir = this.prepare(metadata.id);
    const { id: _id, ...stored } = metadata;
    try {
      writeAtomic(join(dir, "session.json"), JSON.stringify(stored, null, 2) + "\n");
      this.catalog.set(metadata.id, structuredClone(metadata));
    } catch {
      throw new RuntimeError("storage");
    }
  }
  list(): SessionMetadata[] {
    try {
      if (Date.now() >= this.rescanAt) {
        const entries = new Map<string, SessionMetadata>();
        let unreadable = 0;
        for (const id of readdirSync(this.root)) {
          if (!UUID.test(id)) continue;
          try {
            entries.set(id, this.read(id));
          } catch (error) {
            if (!(error instanceof RuntimeError && error.code === "not-found")) unreadable++;
          }
        }
        this.catalog = entries;
        this.activity.clear();
        this.unreadable = unreadable;
        // Local writes update the cache immediately; pick up outside edits every 30s.
        this.rescanAt = Date.now() + 30_000;
      }
      return Array.from(this.catalog.values(), (entry) => structuredClone(entry));
    } catch (error) {
      if (error instanceof RuntimeError) throw error;
      throw new RuntimeError("storage");
    }
  }
  /** The session folders there are, by name; nothing is read or cached. */
  ids(): string[] {
    try {
      return readdirSync(this.root).filter((id) => UUID.test(id));
    } catch {
      return [];
    }
  }
  /** Removes a session for good: its folder holds everything about it (session.json, Pi's transcript, its agent layer). */
  remove(id: string): void {
    const dir = this.directory(id);
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      throw new RuntimeError("storage");
    }
    this.catalog.delete(id);
    this.activity.delete(id);
    this.transcripts.delete(id);
  }
  /** Remove a session folder that never got a session.json (a failed first start). */
  discardUnpublished(id: string): void {
    const dir = this.directory(id);
    if (!existsSync(join(dir, "session.json"))) rmSync(dir, { recursive: true, force: true });
  }
  /** Materialize Pi's buffered entries when a host status must outlive an empty conversation. */
  persistStatusHistory(manager: SessionManager): void {
    const file = manager.getSessionFile();
    const header = manager.getHeader();
    if (!file || !header) throw new RuntimeError("storage");
    if (existsSync(file)) return;
    const entries = [header, ...manager.getEntries()];
    writeAtomic(file, entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n");
    manager.setSessionFile(file);
  }
  /** Pi names the transcript `<time>_<id>.jsonl`; it's the only such file in the folder. */
  transcript(id: string): string | undefined {
    const known = this.transcripts.get(id);
    if (known) return known;
    const dir = this.directory(id);
    if (!existsSync(dir)) return undefined;
    const file = readdirSync(dir).find((name) => name.endsWith(`_${id}.jsonl`));
    if (!file) return undefined;
    this.transcripts.set(id, join(dir, file));
    return join(dir, file);
  }
  /**
   * When the session last did something: Pi writes every entry to the transcript as it happens, so its
   * last write; when it started if it has no history. Read once, then kept until the next rescan.
   */
  lastActivity(metadata: SessionMetadata): string {
    let at = this.activity.get(metadata.id);
    if (at === undefined) {
      const path = this.transcript(metadata.id);
      try {
        at = path ? statSync(path).mtimeMs : 0;
      } catch {
        at = 0;
      }
      this.activity.set(metadata.id, at);
    }
    const created = Date.parse(metadata.createdAt);
    return at > created ? new Date(at).toISOString() : metadata.createdAt;
  }
  /** A running session added to its history just now. */
  active(id: string): void {
    this.activity.set(id, Date.now());
  }
  hasHistory(id: string): boolean {
    return this.transcript(id) !== undefined;
  }
  /**
   * The session's transcript, once it is known to be whole. Pi skips malformed lines; a damaged one is
   * refused rather than silently lost. A last line that was never finished is what a server stopped in
   * the middle of a save leaves: it is set aside, and every entry before it is kept.
   */
  validateHistory(metadata: SessionMetadata): string | undefined {
    const path = this.transcript(metadata.id);
    if (!path) return undefined;
    try {
      const stats = statSync(path);
      if (lstatSync(path).isSymbolicLink()) throw new Error();
      const seen = `${stats.size}:${stats.mtimeMs}`;
      if (this.validated.get(path) === seen) return path;
      let header: Record<string, unknown> | undefined;
      let unfinished: number | undefined;
      forEachLine(path, (line, start, ended) => {
        try {
          const entry = JSON.parse(line) as Record<string, unknown>;
          header ??= entry;
        } catch (error) {
          if (ended) throw error;
          unfinished = start;
        }
      });
      if (header?.type !== "session" || header.id !== metadata.id || header.version !== 3) throw new Error();
      if (unfinished === undefined) this.validated.set(path, seen);
      else {
        this.setAside(path, unfinished, stats);
        this.validated.set(path, `${unfinished}:${statSync(path).mtimeMs}`);
        this.logger.event("session.repair", { sessionId: metadata.id, outcome: "completed" });
      }
      return path;
    } catch {
      throw new RuntimeError("storage");
    }
  }
  /**
   * Moves a transcript's unfinished end, from byte `from`, to a file beside it. Cut off rather than
   * skipped: the next entry would land after it. The transcript keeps its time, as nothing happened in it.
   */
  private setAside(path: string, from: number, { size, atime, mtime }: Stats): void {
    const fd = openSync(path, "r+");
    try {
      const end = Buffer.alloc(size - from);
      if (readSync(fd, end, 0, end.length, from) !== end.length) throw new Error();
      writeFileSync(join(dirname(path), `unfinished-${Date.now()}.part`), end, { flag: "wx", mode: 0o600, flush: true });
      ftruncateSync(fd, from);
      futimesSync(fd, atime, mtime);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  }
}
