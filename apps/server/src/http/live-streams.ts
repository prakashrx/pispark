import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import type { LiveEvent, LiveFollow, LiveReady, WorkspaceArea, WorkspaceChange } from "../contract/protocol.js";
import { RuntimeError } from "../core/runtime/errors.js";
import { silentLogger, type SafeLogger } from "../core/logger.js";
import type { SessionRuntime } from "../core/runtime/session-runtime.js";
import { STREAM_TIMING, eventStream, type EventStream, type StreamTiming } from "./event-stream.js";
import type { WorkspaceLive } from "./workspace-live.js";

/** A live frame is a snapshot or one tick's operations. */
const MAX_LIVE_FRAME = 1024 * 1024;
/** How long a batch waits so a burst of Pi events leaves as one frame. */
const FLUSH_MS = 50;
/**
 * At most this many pages' streams at once, across every device. A stream holds one of the server's
 * 32 requests in flight for as long as it is open, so half stay free for everything else.
 */
const MAX_PAGES = 16;
/** At most this many sessions followed on one page's stream. */
export const MAX_FOLLOWED = 16;

/** A session a page follows: its live view once it has one, and whether it has news to send. */
interface Followed {
  observation?: ReturnType<SessionRuntime["observeLive"]>;
  /** It has changed since its last batch. */
  dirty: boolean;
}

/** One page's stream: the workspace, and the sessions the page said it follows. */
interface Page {
  stream: EventStream;
  /** The paired device it is for; none: this computer. */
  device?: string;
  sessions: Map<string, Followed>;
  /** The latest set the page stated; an older one arriving late is ignored. */
  rev: number;
  areas: WorkspaceArea[];
  wake(): void;
}

/**
 * The live stream of each page (`GET /api/live`): which areas of the workspace changed, and the live
 * document of every session the page follows (`POST /api/live/<stream>` states that set). One stream
 * per page, so a browser's few connections to one address go a long way. Each knows the paired device
 * it is for, so a removed device's streams end. Written through `eventStream`: a ping while quiet, a
 * slow reader dropped, a lifetime cap. The log says how long each lasted and why it ended.
 */
export class LiveStreams {
  private readonly pages = new Map<string, Page>();

  constructor(
    private readonly runtime: SessionRuntime,
    private readonly workspace: WorkspaceLive,
    private readonly logger: SafeLogger = silentLogger,
    private readonly timing: StreamTiming = STREAM_TIMING,
  ) {}

  /** Ends the streams of one paired device, or (no device) of every remote device. */
  endRemote(device?: string) {
    for (const page of this.pages.values()) if (page.device && (device === undefined || page.device === device)) page.stream.close();
  }

  /** Ends every stream, when the server stops. */
  endAll() {
    for (const page of this.pages.values()) page.stream.close();
  }

  /**
   * States the whole set of sessions a page follows now. Sessions new to it start with a snapshot (or
   * `unloaded`); sessions gone from it stop. Only the caller the stream is for may set it; to anyone
   * else, as to a stream that ended, it is `not-found`.
   */
  follow(id: string, request: LiveFollow, device?: string) {
    const page = this.pages.get(id);
    if (!page || page.device !== device || !page.stream.open) throw new RuntimeError("not-found");
    if (request.rev <= page.rev) return;
    page.rev = request.rev;
    const wanted = new Set(request.sessions);
    for (const [sessionId, followed] of page.sessions)
      if (!wanted.has(sessionId)) {
        followed.observation?.events.close();
        page.sessions.delete(sessionId);
      }
    for (const sessionId of wanted) if (!page.sessions.has(sessionId)) page.sessions.set(sessionId, { dirty: false });
    page.wake();
  }

  /**
   * A page's stream: `ready` with its id once listening (the page reads everything then and states what it
   * follows), then the workspace's changed areas and its sessions' events, one batch per tick. When it
   * ends (its lifetime, the server stopping) the page reconnects and states its set again.
   */
  async open(response: ServerResponse, device?: string) {
    if (this.pages.size >= MAX_PAGES) throw new RuntimeError("limit");
    const id = randomUUID();
    let signal: (() => void) | undefined;
    const page: Page = {
      stream: eventStream(response, this.timing),
      sessions: new Map(),
      rev: 0,
      areas: [],
      wake: () => signal?.(),
      ...(device === undefined ? {} : { device }),
    };
    this.pages.set(id, page);
    const stop = this.workspace.listen((areas) => {
      page.areas = [...new Set([...page.areas, ...areas])];
      page.wake();
    });
    const { stream } = page;
    const opened = performance.now();
    try {
      await stream.send("ready", { type: "ready", stream: id } satisfies LiveReady);
      while (stream.open) {
        if (!this.due(page)) {
          await Promise.race([stream.ended, new Promise<void>((resolve) => (signal = resolve))]);
          signal = undefined;
          continue;
        }
        // Pi emits many small events; wait briefly so a burst leaves as one batch.
        await new Promise((resolve) => setTimeout(resolve, FLUSH_MS));
        if (page.areas.length) {
          const areas = page.areas;
          page.areas = [];
          await stream.send("changed", { type: "changed", areas } satisfies WorkspaceChange);
        }
        for (const event of this.batch(page)) await stream.send(event.type, event, MAX_LIVE_FRAME);
      }
    } finally {
      stop();
      stream.close();
      this.logger.event("live.end", { durationMs: performance.now() - opened, code: stream.reason, paired: device !== undefined });
      for (const followed of page.sessions.values()) followed.observation?.events.close();
      this.pages.delete(id);
    }
  }

  /** Whether the page has anything to send. */
  private due(page: Page) {
    return page.areas.length > 0 || [...page.sessions.values()].some((followed) => !followed.observation || followed.dirty);
  }

  /**
   * What each followed session has to say this tick: a snapshot for one new to the page (or one whose
   * view ended, such as a session that stopped and opened again), `unloaded` for one that is not loaded,
   * which leaves the page's set, and the operations of the rest that changed.
   */
  private batch(page: Page): LiveEvent[] {
    const events: LiveEvent[] = [];
    for (const [sessionId, followed] of page.sessions) {
      if (!followed.observation) {
        const observation = this.observe(sessionId);
        if (!observation) {
          // Not an error: sessions unload when idle. The page opens it again and states its set again.
          page.sessions.delete(sessionId);
          events.push({ type: "unloaded", sessionId });
          continue;
        }
        followed.observation = observation;
        followed.dirty = false;
        events.push(observation.view.snapshot());
        void this.pump(page, sessionId, followed, observation);
        continue;
      }
      if (!followed.dirty) continue;
      followed.dirty = false;
      try {
        const ops = followed.observation.view.next();
        if (ops) events.push(ops);
      } catch {
        // The session is going away: look again next tick, which says `unloaded` or starts afresh.
        followed.observation.events.close();
        followed.observation = undefined;
      }
    }
    return events;
  }

  /** A session's live view, or nothing when it is not loaded. */
  private observe(sessionId: string) {
    try {
      return this.runtime.observeLive(sessionId);
    } catch (error) {
      if (error instanceof RuntimeError && error.code === "not-found") return undefined;
      throw error;
    }
  }

  /** Marks the session as changed whenever it says so; when its view ends, the next tick looks again. */
  private async pump(page: Page, sessionId: string, followed: Followed, observation: NonNullable<Followed["observation"]>) {
    for await (const _ of observation.events) {
      followed.dirty = true;
      page.wake();
    }
    if (page.sessions.get(sessionId) === followed && followed.observation === observation) {
      followed.observation = undefined;
      page.wake();
    }
  }
}
