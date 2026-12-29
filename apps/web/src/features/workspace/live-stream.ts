import type { LiveEvent, LiveReady, WorkspaceChange } from "../../../../server/src/contract/protocol";

const FRAME_LIMIT = 1024 * 1024;
const HEADS = [
  "event: ready\ndata: ",
  "event: changed\ndata: ",
  "event: snapshot\ndata: ",
  "event: ops\ndata: ",
  "event: unloaded\ndata: ",
];
/**
 * The server pings a stream that has been quiet for 15 s. One that says nothing at all for this long is
 * gone (a sleeping laptop, a dropped Wi-Fi, a server that stopped without closing): it is given up and
 * opened again, rather than shown as Live while nothing can arrive.
 */
const SILENCE_MS = 35_000;
/**
 * How long the server may take to answer when it was just asked something: to open the line, to hear the
 * set, or to start a session newly in it. A line that died while nobody looked (a phone that slept or
 * changed networks) is found out this soon after a session is opened, not after `SILENCE_MS`.
 */
const ANSWER_MS = 8000;
/** The most sessions one page follows at once; the server allows no more. Sessions on screen come first. */
export const MAX_FOLLOWED = 16;
/** Events waiting for one reader that is slow to take them; past this it has fallen behind and starts afresh. */
const BACKLOG = 256;

export type WorkspaceEvent = { type: "ready" } | WorkspaceChange;
type PageEvent = LiveReady | WorkspaceChange | LiveEvent;

/** Ends a line that says nothing for as long as it may be quiet. */
class Watchdog {
  private readonly silent = new AbortController();
  private timer?: ReturnType<typeof setTimeout>;
  readonly signal = this.silent.signal;
  /** Something must be heard within `ms` from now. */
  expect(ms: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.silent.abort(new Error("Observation silent")), ms);
  }
  stop() {
    clearTimeout(this.timer);
  }
}

/** One reader of the line: what it was sent and has not taken yet, and how it ends. */
class Reader<T> {
  private readonly queue: T[] = [];
  private wake?: () => void;
  private ended = false;
  /** A session's reader starts at its snapshot (or `unloaded`): operations meant for an earlier reader are not its. */
  private started = false;
  private error?: Error;
  constructor(
    readonly session?: string,
    readonly first = false,
  ) {}
  /** A session's reader that has not had its snapshot yet. */
  get waiting() {
    return !!this.session && !this.started && !this.ended;
  }
  push(event: T) {
    if (this.ended) return;
    if (this.session && !this.started) {
      if ((event as { type: string }).type === "ops") return;
      this.started = true;
    }
    if (this.queue.length >= BACKLOG) return this.end(new Error("Observation behind"));
    this.queue.push(event);
    this.wake?.();
  }
  end(error?: Error) {
    if (this.ended) return;
    this.ended = true;
    this.error = error;
    this.wake?.();
  }
  async *events(signal: AbortSignal): AsyncGenerator<T> {
    const aborted = () => this.wake?.();
    signal.addEventListener("abort", aborted);
    try {
      for (;;) {
        if (signal.aborted) return;
        const event = this.queue.shift();
        if (event !== undefined) {
          yield event;
          continue;
        }
        if (this.ended) {
          if (this.error) throw this.error;
          return;
        }
        await new Promise<void>((resolve) => (this.wake = resolve));
        this.wake = undefined;
      }
    } finally {
      signal.removeEventListener("abort", aborted);
    }
  }
}

/**
 * A page's one live connection (`GET /api/live`), shared by everything on the page that listens: the
 * workspace, and each session it follows. A browser gives one address only six connections, for every
 * tab, so a page holds one, whatever it shows. After each `ready`, and whenever the sessions read
 * change, it tells the server the whole set (`POST /api/live/<stream>`). When the line ends or fails,
 * every reader ends the same way, and the first to try again opens it for all.
 */
export class LiveLine {
  private readonly readers = new Set<Reader<PageEvent>>();
  private connection?: AbortController;
  private watchdog?: Watchdog;
  private stream?: string;
  private rev = 0;
  /** The sessions the server is sending, as last stated. */
  private sent = new Set<string>();
  /** Sessions read afresh that the server is already sending: they need a new snapshot. */
  private renew = new Set<string>();
  private stating?: Promise<void>;
  private pending = false;

  constructor(
    private readonly silenceMs = SILENCE_MS,
    private readonly maximum = MAX_FOLLOWED,
    private readonly answerMs = ANSWER_MS,
  ) {}

  /** The workspace: `ready` (read everything), then which areas changed. */
  workspace(signal: AbortSignal): AsyncGenerator<WorkspaceEvent> {
    const reader = new Reader<PageEvent>();
    if (this.stream) reader.push({ type: "ready", stream: this.stream });
    return this.read(reader, signal) as AsyncGenerator<WorkspaceEvent>;
  }

  /** A session: its snapshot (or `unloaded`), then its changes. `first`: it is on screen, and never waits for room. */
  session(id: string, signal: AbortSignal, first = false): AsyncGenerator<LiveEvent> {
    if (this.sent.has(id)) this.renew.add(id);
    return this.read(new Reader<PageEvent>(id, first), signal) as AsyncGenerator<LiveEvent>;
  }

  private async *read(reader: Reader<PageEvent>, signal: AbortSignal) {
    this.readers.add(reader);
    this.open();
    if (reader.session) this.state();
    try {
      yield* reader.events(signal);
    } finally {
      this.readers.delete(reader);
      if (!this.readers.size) this.close();
      else if (reader.session) this.state();
    }
  }

  /**
   * Lets the line go at once, as when nobody reads any more: a reader that comes right after (the next
   * session shown) opens a fresh one instead of joining one that is closing and ending with it.
   */
  private close() {
    const connection = this.connection;
    this.connection = undefined;
    this.stream = undefined;
    this.sent.clear();
    this.renew.clear();
    connection?.abort();
  }

  /** The sessions to follow: those on screen first, then in the order they were read, up to the maximum. */
  private wanted(): string[] {
    const sessions = [...this.readers].filter((reader) => reader.session).sort((a, b) => Number(b.first) - Number(a.first));
    return [...new Set(sessions.map((reader) => reader.session!))].slice(0, this.maximum);
  }

  private open() {
    if (this.connection) return;
    const connection = new AbortController();
    const watchdog = new Watchdog();
    this.connection = connection;
    this.watchdog = watchdog;
    watchdog.expect(this.answerMs);
    void (async () => {
      let failure: Error | undefined;
      try {
        for await (const event of frames<PageEvent>("/api/live", connection.signal, watchdog, this.silenceMs)) this.deliver(event);
      } catch (error) {
        failure = connection.signal.aborted ? undefined : (error as Error);
      }
      // A line let go on purpose has no readers left; readers since belong to the next one.
      if (this.connection !== connection) return;
      this.end(failure);
    })();
  }

  /** The line is over: every reader ends with it, and those that follow on, even at once, join the next one. */
  private end(error?: Error) {
    this.close();
    for (const reader of this.readers) reader.end(error);
    this.readers.clear();
  }

  private deliver(event: PageEvent) {
    if (event.type === "ready") {
      this.stream = event.stream;
      this.sent.clear();
      this.renew.clear();
      for (const reader of this.readers) if (!reader.session) reader.push(event);
      return this.state();
    }
    if (event.type === "changed") {
      for (const reader of this.readers) if (!reader.session) reader.push(event);
      return;
    }
    // The server took an unloaded session out of the set; a reader that opens it again reads it afresh.
    if (event.type === "unloaded") this.sent.delete(event.sessionId);
    for (const reader of this.readers) if (reader.session === event.sessionId) reader.push(event);
  }

  /** Tells the server the set again, once for a burst of changes, and in order. */
  private state() {
    if (this.pending) return;
    this.pending = true;
    const previous = this.stating ?? Promise.resolve();
    this.stating = previous.then(async () => {
      await Promise.resolve();
      this.pending = false;
      const stream = this.stream;
      const connection = this.connection;
      if (!stream || !connection) return;
      const wanted = this.wanted();
      const renew = wanted.filter((id) => this.renew.has(id));
      this.renew.clear();
      try {
        // Leaving a session out once and stating it again makes the server start it afresh.
        if (renew.length)
          await this.post(
            stream,
            connection,
            wanted.filter((id) => !renew.includes(id)),
          );
        if (renew.length || wanted.length !== this.sent.size || wanted.some((id) => !this.sent.has(id)))
          await this.post(stream, connection, wanted);
        if (this.connection !== connection) return;
        this.sent = new Set(wanted);
        // A session new to the set starts with its snapshot: the line has something to say now.
        if ([...this.readers].some((reader) => reader.waiting && this.sent.has(reader.session!))) this.watchdog?.expect(this.answerMs);
      } catch (error) {
        if (this.connection !== connection) return;
        if (error instanceof StreamGone || (error as Error).name === "TimeoutError") {
          // The server no longer knows the stream, or can't be reached: every reader follows on with a new one.
          this.end(error as Error);
        } else {
          // Not heard (offline, a refusal): the sessions still waiting for their snapshot try again after a while.
          for (const reader of this.readers) if (reader.waiting) reader.end(error as Error);
        }
      }
    });
  }

  private async post(stream: string, connection: AbortController, sessions: string[]) {
    const response = await fetch(`/api/live/${stream}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rev: ++this.rev, sessions }),
      signal: AbortSignal.any([connection.signal, AbortSignal.timeout(this.answerMs)]),
    });
    if (response.status === 404) throw new StreamGone();
    if (!response.ok) throw new Error("Observation refused");
  }
}

class StreamGone extends Error {
  constructor() {
    super("Observation gone");
  }
}

/** The page's line. */
const line = new LiveLine();

/** A session's live events on the page's line: its snapshot, then its changes. */
export function liveEvents(id: string, signal: AbortSignal, first = false): AsyncGenerator<LiveEvent> {
  return line.session(id, signal, first);
}
/** The workspace's events on the page's line: `ready`, then which areas changed. */
export function workspaceEvents(signal: AbortSignal): AsyncGenerator<WorkspaceEvent> {
  return line.workspace(signal);
}

/**
 * How long to wait before opening a stream again after `failures` failed tries in a row: 1–3 s at first,
 * growing to at most 15 s, and never the same for every page, so a restarted server isn't met by every
 * open tab and phone at once.
 */
export function retryDelay(failures: number, random = Math.random): number {
  return Math.min(15_000, (1000 + random() * 2000) * 2 ** Math.min(Math.max(failures - 1, 0), 3));
}

/** A stream heard from for this long has held: when it breaks, it may be tried again at once. */
const HELD_MS = 5000;

/**
 * When to open a stream again: at once when one that worked breaks, then after `retryDelay`, longer for
 * each failure in a row. Only a stream that held starts this over, so one that keeps breaking soon
 * after it opens is not opened again and again without a pause.
 */
export class Retry {
  private failures = 0;
  /** The one try without a wait is still to be had. */
  private free = true;
  /** When the stream open now was first heard from. */
  private since?: number;
  /** The stream said something: it works. */
  heard() {
    this.since ??= performance.now();
  }
  /** The stream ended: how long to wait before the next try, 0 for none. */
  next(): number {
    const { since } = this;
    this.since = undefined;
    if (since !== undefined && performance.now() - since >= HELD_MS) {
      this.failures = 0;
      this.free = true;
    }
    if (since !== undefined && this.free) {
      this.free = false;
      return 0;
    }
    return retryDelay(++this.failures);
  }
}

/**
 * Pull-based SSE reader: one bounded incomplete frame, no accumulating browser event queue. Comment
 * lines (the server's pings) are skipped; anything else it doesn't know fails the stream. Once
 * connected, `silenceMs` without a byte ends it with an error, unless `watchdog` is told to expect one sooner.
 */
async function* frames<T>(url: string, signal: AbortSignal, watchdog: Watchdog, silenceMs: number): AsyncGenerator<T> {
  try {
    const response = await fetch(url, { signal: AbortSignal.any([signal, watchdog.signal]) });
    if (!response.ok || !response.headers.get("content-type")?.startsWith("text/event-stream") || !response.body)
      throw new Error("Observation unavailable");
    watchdog.expect(silenceMs);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        watchdog.expect(silenceMs);
        if (value.byteLength > FRAME_LIMIT) throw new Error("Observation chunk limit");
        pending += decoder.decode(value, { stream: true });
        let end: number;
        while ((end = pending.indexOf("\n\n")) >= 0) {
          if (end > FRAME_LIMIT) throw new Error("Observation frame limit");
          const frame = pending.slice(0, end);
          pending = pending.slice(end + 2);
          if (frame.startsWith(":")) continue;
          const head = HEADS.find((prefix) => frame.startsWith(prefix));
          if (!head) throw new Error("Unexpected observation");
          yield JSON.parse(frame.slice(head.length)) as T;
        }
        if (pending.length > FRAME_LIMIT) throw new Error("Observation frame limit");
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
  } finally {
    watchdog.stop();
  }
}
