import assert from "node:assert/strict";
import type { Item, LiveDoc, LiveEvent, WorkspaceChange } from "../../src/contract/protocol.js";
import { applyOp } from "../../src/contract/stream-ops.js";
import type { Json } from "../../src/contract/stream-ops.js";

type PageEvent = LiveEvent | WorkspaceChange | { type: "ready"; stream: string };

/** What a page learned about one session from its stream, applied in order as a browser would. */
interface Followed {
  events: LiveEvent[];
  doc: LiveDoc | undefined;
  head: string | null | undefined;
  /** Items delivered by commits, in order. */
  committed: Item[];
  commits: number;
  bytes: number;
}

/**
 * A minimal browser page: reads its one live stream (`/api/live`), states which sessions it follows,
 * and applies each session's operations in order, checking each `seq`.
 */
export async function livePage(base: string, init: RequestInit = {}) {
  const controller = new AbortController();
  const response = await fetch(`${base}/api/live`, { ...init, signal: controller.signal });
  assert.equal(response.status, 200);
  const events: PageEvent[] = [];
  const sessions = new Map<string, Followed>();
  let stream: string | undefined;
  let rev = 0;
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  const take = (frame: string) => {
    const event = JSON.parse(frame.slice(frame.indexOf("data: ") + 6)) as PageEvent;
    events.push(event);
    if (event.type === "ready") stream = event.stream;
    if (event.type !== "snapshot" && event.type !== "ops" && event.type !== "unloaded") return;
    const state = sessions.get(event.sessionId) ?? { events: [], doc: undefined, head: undefined, committed: [], commits: 0, bytes: 0 };
    sessions.set(event.sessionId, state);
    state.bytes += Buffer.byteLength(frame);
    const previous = state.events.at(-1);
    if (event.type === "snapshot") {
      state.doc = event.doc;
      state.head = event.head;
    } else if (event.type === "ops") {
      assert(previous && previous.type !== "unloaded", "operations before a snapshot");
      assert.equal(event.seq, previous.type === "snapshot" ? 1 : (previous as { seq: number }).seq + 1);
      for (const op of event.ops) {
        if (op.op === "commit") {
          assert.equal(op.after, state.head);
          state.head = op.head;
          state.commits++;
          state.committed.push(...(op.items ?? []));
        } else applyOp(state.doc as unknown as { [key: string]: Json }, op);
      }
    }
    state.events.push(event);
  };
  const reading = (async () => {
    let pending = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        pending += decoder.decode(value, { stream: true });
        let end: number;
        while ((end = pending.indexOf("\n\n")) >= 0) {
          const frame = pending.slice(0, end);
          pending = pending.slice(end + 2);
          if (!frame.startsWith(":")) take(frame);
        }
      }
    } catch {
      /* explicit disconnect */
    }
  })();
  const ready = async () => {
    for (let i = 0; i < 500 && !stream; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    assert(stream, "the stream said ready");
    return stream;
  };
  return {
    events,
    sessions,
    ended: reading,
    /** The stream's id, once it said ready. */
    ready,
    /** States the whole set of sessions the page follows; answers the response. */
    async follow(ids: string[], options: { rev?: number; headers?: Record<string, string> } = {}) {
      const id = await ready();
      return fetch(`${base}/api/live/${id}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...options.headers },
        body: JSON.stringify({ rev: options.rev ?? ++rev, sessions: ids }),
      });
    },
    close: async () => {
      controller.abort();
      await reading;
    },
  };
}

/** A page following one session: what it learned about it, as the browser keeps it. */
export async function observeLive(base: string, id: string) {
  const page = await livePage(base);
  const answer = await page.follow([id]);
  assert.equal(answer.status, 200);
  // Observing begins with the session's first event (its snapshot, or unloaded), as a browser sees it.
  for (let i = 0; i < 1000 && !page.sessions.has(id); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  assert(page.sessions.has(id), "the session's first event arrived");
  const empty: Followed = { events: [], doc: undefined, head: undefined, committed: [], commits: 0, bytes: 0 };
  const state = new Proxy(empty, { get: (_, key) => (page.sessions.get(id) ?? empty)[key as keyof Followed] });
  return {
    state,
    page,
    get events() {
      return page.sessions.get(id)?.events ?? [];
    },
    close: page.close,
  };
}
