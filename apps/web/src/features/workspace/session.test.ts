import { afterEach, expect, test, vi } from "vitest";
import { waitFor } from "@testing-library/svelte";
import type { LiveEvent, SessionDoc } from "../../../../server/src/contract/protocol";
import { Session } from "./session.svelte";
import { Transport } from "./transport";
import { liveServer } from "./testing/live-server";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const session = { id: "s", status: "idle" } as unknown as SessionDoc;
const snapshot: LiveEvent = { type: "snapshot", sessionId: "s", head: null, doc: { session, tail: [], progress: {} } };

const items = () => new Response(JSON.stringify({ items: [], head: null, more: false }));

test("a live stream the server ends on purpose is followed on at once, and the session stays Live", async () => {
  const states: string[] = [];
  // The first page stream sends the session and ends, as the server does after its lifetime; the next stays open.
  const server = liveServer(
    (url) => {
      if (url.startsWith("/api/sessions/s/items")) return items();
      throw new Error(`unexpected ${url}`);
    },
    (page, added) => {
      if (!added.includes("s") || page.id !== "page-1") return;
      page.send(snapshot);
      page.end();
    },
  );
  vi.stubGlobal("fetch", vi.fn(server.fetch));
  const transport = new Transport();
  const session = new Session("s", transport, {
    changed: () => states.push(session.connection),
    refresh: async () => {},
    roomForDraft: () => true,
    notice: () => {},
    lost: () => {},
    ...noViews,
  });
  const timers = vi.spyOn(globalThis, "setTimeout");
  try {
    await session.show();
    await waitFor(() => expect(server.pages[1]?.following).toEqual(["s"]));
    expect(session.connection).toBe("Live");
    expect(states).toEqual(["Live"]);
    // No pause before following on: the reconnect delay is only for a stream that failed.
    expect(timers.mock.calls.some(([, delay]) => (delay ?? 0) > 1000 && (delay ?? 0) <= 15_000)).toBe(false);
  } finally {
    session.hide();
    transport.close();
  }
});

test("a session the server unloads is followed on when a reply sent meanwhile already loaded it again", async () => {
  let follows = 0;
  const server = liveServer(
    (url, init) => {
      if (url.startsWith("/api/sessions/s/items")) return items();
      if (url === "/api/commands") {
        const { commandId, type } = JSON.parse(String(init?.body));
        expect(type).toBe("open");
        return new Response(JSON.stringify({ commandId, state: "settled", sessionId: "s", outcome: "failed", error: "owned" }));
      }
      throw new Error(`unexpected ${url}`);
    },
    (page, added) => {
      if (!added.includes("s")) return;
      // The first time it sends the session, then says the server unloaded it, which takes it out of the set.
      if (++follows > 1) return;
      page.send(snapshot);
      page.send({ type: "unloaded", sessionId: "s" });
      page.sets.push(page.following.filter((id) => id !== "s"));
    },
  );
  vi.stubGlobal("fetch", vi.fn(server.fetch));
  const transport = new Transport();
  const session = new Session("s", transport, {
    changed: () => {},
    refresh: async () => {},
    roomForDraft: () => true,
    notice: () => {},
    lost: () => {},
    ...noViews,
  });
  try {
    await session.show();
    await waitFor(() => expect(follows).toBe(2));
    expect(session.connection).not.toBe("Unloaded");
  } finally {
    session.hide();
    transport.close();
  }
});

test("a session listed as unloaded that something else loaded meanwhile is followed, not reported as one that could not be opened", async () => {
  let opened = 0;
  let follows = 0;
  const server = liveServer(
    (url, init) => {
      if (url.startsWith("/api/sessions/s/items")) return items();
      if (url === "/api/commands") {
        const { commandId, type } = JSON.parse(String(init?.body));
        expect(type).toBe("open");
        opened++;
        return new Response(JSON.stringify({ commandId, state: "settled", sessionId: "s", outcome: "failed", error: "owned" }));
      }
      throw new Error(`unexpected ${url}`);
    },
    (page, added) => {
      if (!added.includes("s")) return;
      follows++;
      page.send(snapshot);
    },
  );
  vi.stubGlobal("fetch", vi.fn(server.fetch));
  const transport = new Transport();
  const session = new Session("s", transport, {
    changed: () => {},
    refresh: async () => {},
    roomForDraft: () => true,
    notice: () => {},
    lost: () => {},
    ...noViews,
  });
  session.listed({ id: "s", status: "unloaded" } as never);
  try {
    await session.show();
    await waitFor(() => expect(follows).toBe(1));
    expect(opened).toBe(1);
    expect(session.connection).not.toBe("Unloaded");
  } finally {
    session.hide();
    transport.close();
  }
});

/** A host for a session whose views the test does not look at. */
const noViews = { shownView: () => undefined, showView: () => {}, started: () => [], open: () => undefined };

/**
 * A session on screen whose live stream the test feeds: each `offer` is the session's views now.
 * `address` is the view the address names when the session opens, as after a reload or from a link.
 */
function followed(id: string, address?: string) {
  const server = liveServer((url) => {
    if (url.startsWith(`/api/sessions/${id}/items`)) return items();
    throw new Error(`unexpected ${url}`);
  });
  vi.stubGlobal("fetch", vi.fn(server.fetch));
  const transport = new Transport();
  const session = new Session(id, transport, {
    changed: () => {},
    refresh: async () => {},
    roomForDraft: () => true,
    notice: () => {},
    lost: () => {},
    // The app keeps the view in the address; here it is a variable.
    shownView: (sessionId) => (sessionId === id ? address : undefined),
    showView: (sessionId, key) => void (sessionId === id && (address = key)),
    started: () => [],
    open: () => undefined,
  });
  let sent = 0;
  return {
    session,
    /** The page streams this test server holds. */
    server,
    /** The view the address names now. */
    address: () => address,
    /** The server says which views are offered, as `key` or `key:attention`. */
    async offer(...views: string[]) {
      const title = String(++sent);
      const doc = {
        session: {
          id,
          status: "idle",
          title,
          extensions: {
            views: views.map((view) => {
              const [key, attention] = view.split(":");
              return { point: "session.view", key, title: key, url: `/${key}.js`, ...(attention ? { attention: Number(attention) } : {}) };
            }),
          },
        },
        tail: [],
        progress: {},
      };
      await waitFor(() => expect(server.page?.following).toContain(id));
      server.page!.send({ type: "snapshot", sessionId: id, head: null, doc } as unknown as LiveEvent);
      // Applied once the session shows this snapshot's marker.
      await waitFor(() => expect(session.doc?.title).toBe(title));
    },
    close() {
      session.hide();
      transport.close();
    },
  };
}

test("the conversation shows alone until a view is opened; the address names the view, which shows while it is offered", async () => {
  const first = followed("views-1");
  try {
    await first.session.show();
    await first.offer();
    expect(first.session.shownView).toBeUndefined();
    // Offered views do not take the session over: the conversation stays alone until the person opens one.
    await first.offer("desk", "log");
    expect(first.session.views.map((view) => view.key)).toEqual(["desk", "log"]);
    expect(first.session.shownView).toBeUndefined();
    first.session.showView("log");
    expect(first.session.shownView).toBe("log");
    expect(first.address()).toBe("log");
    // The view goes away (its extension removed it): the conversation shows alone; back, it shows again.
    await first.offer("desk");
    expect(first.session.shownView).toBeUndefined();
    await first.offer("desk", "log");
    expect(first.session.shownView).toBe("log");
    // Closing it is a place in the address too.
    first.session.showView();
    expect(first.session.shownView).toBeUndefined();
    expect(first.address()).toBeUndefined();
  } finally {
    first.close();
  }
  // Each test server is its own; the page lets the first one go before the next session reads.
  await waitFor(() => expect(first.server.page).toBeUndefined());

  // Opened from an address that names a view (a reload, a link): it shows once it is offered.
  const again = followed("views-1", "log");
  try {
    await again.session.show();
    await again.offer("desk");
    expect(again.session.shownView).toBeUndefined();
    await again.offer("desk", "log");
    expect(again.session.shownView).toBe("log");
  } finally {
    again.close();
  }
});

test("a view that asks to be shown is shown once, while the session is on screen; what it asked before is not replayed", async () => {
  const { session, offer, address, close } = followed("views-3");
  try {
    await session.show();
    // What the session finds when it opens is not acted on.
    await offer("desk:2", "log");
    expect(session.shownView).toBeUndefined();
    // A new request, seen while the session is on screen, shows the view, by its address.
    await offer("desk:3", "log");
    expect(session.shownView).toBe("desk");
    expect(address()).toBe("desk");
    // The person closes it; the same count never opens it again.
    session.showView();
    await offer("desk:3", "log");
    expect(session.shownView).toBeUndefined();
    // A view first offered with a request, after the session opened, is a new request.
    await offer("desk:3", "log", "board:1");
    expect(session.shownView).toBe("board");

    // Off screen and back: requests made meanwhile are found, not seen, so nothing opens.
    session.showView();
    session.hide();
    await session.show();
    await offer("desk:9", "log", "board:1");
    expect(session.shownView).toBeUndefined();
    await offer("desk:10", "log", "board:1");
    expect(session.shownView).toBe("desk");
  } finally {
    close();
  }
});

/** A session on screen, Live for a while, on a network the test can take away. */
async function onNetwork() {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0);
  const server = liveServer(items, (page, added) => added.includes("s") && page.send(snapshot));
  const network = { down: false, tries: 0 };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/live") network.tries++;
      if (network.down) throw new TypeError("Failed to fetch");
      return server.fetch(url, init);
    }),
  );
  const transport = new Transport();
  const session = new Session("s", transport, {
    changed: () => {},
    refresh: async () => {},
    roomForDraft: () => true,
    notice: () => {},
    lost: () => {},
    ...noViews,
  });
  await session.show();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(session.connection).toBe("Live");
  const close = () => {
    session.hide();
    transport.close();
  };
  return { session, server, network, close };
}

test("a short break is tried again at once and never says Reconnecting; nothing counts as Live until it is back", async () => {
  const { session, server, network, close } = await onNetwork();
  try {
    network.down = true;
    server.page!.fail();
    await vi.advanceTimersByTimeAsync(10);
    // Tried at once, and failed: quiet, but not Live, so the reply box doesn't send.
    expect(network.tries).toBe(2);
    expect(session.connection).toBe("Resuming");
    network.down = false;
    await vi.advanceTimersByTimeAsync(1000);
    expect(session.connection).toBe("Live");
    // The quiet time of that break says nothing about the session now.
    await vi.advanceTimersByTimeAsync(5000);
    expect(session.connection).toBe("Live");
  } finally {
    close();
  }
});

test("a long outage says Reconnecting after two seconds, waits longer between tries, and ends by itself", async () => {
  const { session, server, network, close } = await onNetwork();
  try {
    network.down = true;
    server.page!.fail();
    await vi.advanceTimersByTimeAsync(1900);
    expect(session.connection).toBe("Resuming");
    await vi.advanceTimersByTimeAsync(200);
    expect(session.connection).toBe("Reconnecting");
    // At once, then after 1, 2, 4 and 8 s.
    await vi.advanceTimersByTimeAsync(13_500);
    expect(network.tries).toBe(6);
    expect(session.connection).toBe("Reconnecting");
    network.down = false;
    await vi.advanceTimersByTimeAsync(8000);
    expect(session.connection).toBe("Live");
  } finally {
    close();
  }
});

test("a phone that says it is offline for a moment is quiet too", async () => {
  const { session, close } = await onNetwork();
  try {
    session.offline();
    expect(session.connection).toBe("Resuming");
    await session.reconnect();
    await vi.advanceTimersByTimeAsync(100);
    expect(session.connection).toBe("Live");
    session.offline();
    await vi.advanceTimersByTimeAsync(2000);
    expect(session.connection).toBe("Reconnecting");
  } finally {
    close();
  }
});
