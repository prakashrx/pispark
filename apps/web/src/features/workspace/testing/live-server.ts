import type { LiveEvent, LiveFollow } from "../../../../../server/src/contract/protocol";

/** One page's live stream as a test holds it. */
export interface FakePage {
  id: string;
  signal: AbortSignal;
  /** Each set the page stated, in order. */
  sets: string[][];
  /** The set it follows now. */
  readonly following: string[];
  /** Writes an event or a raw frame on the stream. */
  send(event: LiveEvent | { type: "changed"; areas: string[] } | string): void;
  /** Ends the stream, as the server does after its lifetime. */
  end(): void;
  /** Breaks the stream, as a lost connection does. */
  fail(): void;
}

/**
 * A server's page streams for tests: `GET /api/live` opens one (it says `ready`), `POST /api/live/<id>`
 * states its set, and `follow` hears each change. Every other request goes to `other`.
 */
export function liveServer(
  other: (url: string, init?: RequestInit) => Response | Promise<Response> = (url) => {
    throw new Error(`unexpected ${url}`);
  },
  follow: (page: FakePage, added: string[]) => void = () => {},
) {
  const pages: FakePage[] = [];
  const fetch = async (url: string, init?: RequestInit): Promise<Response> => {
    if (url === "/api/live") {
      let feed!: ReadableStreamDefaultController<Uint8Array>;
      const body = new ReadableStream<Uint8Array>({ start: (controller) => void (feed = controller) });
      const page: FakePage = {
        id: `page-${pages.length + 1}`,
        signal: init!.signal!,
        sets: [],
        get following() {
          return this.sets.at(-1) ?? [];
        },
        send(event) {
          const frame = typeof event === "string" ? event : `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
          try {
            feed.enqueue(new TextEncoder().encode(frame));
          } catch {
            /* the page let go of it */
          }
        },
        end() {
          try {
            feed.close();
          } catch {
            /* already ended */
          }
        },
        fail() {
          feed.error(new TypeError("network error"));
        },
      };
      init!.signal!.addEventListener("abort", () => feed.error(init!.signal!.reason));
      pages.push(page);
      page.send(`event: ready\ndata: ${JSON.stringify({ type: "ready", stream: page.id })}\n\n`);
      return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
    }
    const stated = /^\/api\/live\/(.+)$/.exec(url);
    if (stated) {
      const page = pages.find((each) => each.id === stated[1]);
      if (!page || page.signal.aborted) return new Response(JSON.stringify({ error: "not-found" }), { status: 404 });
      const { sessions } = JSON.parse(String(init!.body)) as LiveFollow;
      const before = page.following;
      page.sets.push(sessions);
      follow(
        page,
        sessions.filter((id) => !before.includes(id)),
      );
      return new Response("{}");
    }
    return other(url, init);
  };
  return {
    fetch,
    pages,
    /** The page open now. */
    get page() {
      return pages.findLast((page) => !page.signal.aborted);
    },
  };
}

/** A session's snapshot with this status and title. */
export function snapshot(id: string, session: Record<string, unknown> = {}): LiveEvent {
  return {
    type: "snapshot",
    sessionId: id,
    head: null,
    doc: { session: { id, status: "idle", title: id, extensions: { views: [] }, ...session }, tail: [], progress: {} },
  } as unknown as LiveEvent;
}
