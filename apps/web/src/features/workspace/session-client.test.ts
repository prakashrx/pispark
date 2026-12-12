import { afterEach, expect, test, vi } from "vitest";
import { waitFor } from "@testing-library/svelte";
import { render } from "@testing-library/svelte";
import type { SessionInfo } from "../../../../server/src/contract/protocol";
import { SessionClient } from "./session-client.svelte";
import StartedView from "./testing/StartedView.svelte";
import { liveServer, snapshot } from "./testing/live-server";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});
test("no-session reconnect recovers catalog without duplicate timers/listeners or resending a prompt", async () => {
  let catalogs = 0;
  let release!: (value: Response) => void;
  const calls = vi.fn(async (url: string, _init?: RequestInit) => {
    if (url === "/api/catalog") {
      catalogs++;
      if (catalogs === 1)
        return new Response(JSON.stringify({ error: "configuration" }), {
          status: 503,
        });
      return new Promise<Response>((resolve) => {
        release = resolve;
      });
    }
    return new Response(
      JSON.stringify(
        url.startsWith("/api/providers")
          ? { providers: [], defaultModel: null, networkBlocked: false }
          : url === "/api/agents"
            ? { agents: [] }
            : { sessions: [], truncated: false },
      ),
    );
  });
  vi.stubGlobal("fetch", calls);
  const listeners = vi.spyOn(window, "addEventListener");
  const timers = vi.spyOn(globalThis, "setInterval");
  const client = new SessionClient();
  try {
    await client.mount();
    expect(client.connection).toBe("Disconnected");
    expect(client.catalogError).toBe(true);
    client.reconnect();
    client.reconnect();
    expect(catalogs).toBe(2);
    release(
      new Response(
        JSON.stringify({
          workspaces: [{ value: "local", label: "Actual folder" }],
          configurations: [{ value: "setup", label: "Actual setup" }],
        }),
      ),
    );
    await waitFor(() => expect(client.connection).toBe("Connected"));
    expect(client.catalogError).toBe(false);
    expect(client.error).toBe("");
    expect(timers.mock.calls.filter(([, delay]) => delay === 60_000)).toHaveLength(1);
    // Changes come on one workspace stream per mount (the failed mount let its own go): never two from one.
    expect(calls.mock.calls.filter(([url]) => url === "/api/live")).toHaveLength(catalogs);
    for (const type of ["beforeunload", "offline", "online"]) {
      const handlers = listeners.mock.calls.filter(([name]) => name === type).map(([, handler]) => handler);
      expect(handlers).toHaveLength(2);
      expect(handlers[0]).toBe(handlers[1]); // Native addEventListener deduplicates the same listener.
    }
    expect(calls.mock.calls.some(([url]) => url === "/api/commands")).toBe(false);
  } finally {
    client.dispose();
  }
});

test("successful truncated lists have a separate notice and later nontruncated refresh preserves unrelated errors", async () => {
  let truncated = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ sessions: [], truncated }))),
  );
  const client = new SessionClient();
  client.error = "unrelated operation";
  await client.refresh();
  expect(client.listNotice).toBe("Showing your latest 256 sessions. Older sessions are still saved.");
  expect(client.error).toBe("unrelated operation");
  truncated = false;
  await client.refresh();
  expect(client.listNotice).toBe("");
  expect(client.error).toBe("unrelated operation");
  client.dispose();
});

test("typed acceptance uncertainty retains reply draft and stays with originating session, never replays", async () => {
  let commands = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      commands++;
      throw new Error("lost after acceptance");
    }),
  );
  const client = new SessionClient();
  const origin = client.session("origin");
  origin.live.doc = { session: { status: "idle" } as never, tail: [], progress: {} };
  origin.setDraft("Keep unsent text");
  expect(await origin.send()).toBe(false);
  expect(origin.draft).toBe("Keep unsent text");
  expect(origin.errorKind).toBe("acceptance-unknown");
  expect(origin.error).toContain("lost after acceptance");
  expect(client.session("another").error).toBe("");
  expect(commands).toBe(1);
  client.dispose();
});

test("accepted receipt polling loss is settlement uncertainty, not acceptance failure or replay", async () => {
  const calls = vi.fn(async (url: string) => {
    if (url === "/api/commands")
      return new Response(
        JSON.stringify({
          commandId: "accepted-command",
          sessionId: "origin",
          state: "accepted",
        }),
      );
    throw new Error("receipt connection lost");
  });
  vi.stubGlobal("fetch", calls);
  const client = new SessionClient();
  const origin = client.session("origin");
  await origin.stop();
  expect(origin.errorKind).toBe("settlement-unknown");
  expect(origin.error).toBe("receipt connection lost (session origin)");
  // Foreground/reconnect checks this same receipt, then clears only its warning.
  calls.mockImplementation(
    async () =>
      new Response(
        JSON.stringify({
          commandId: "accepted-command",
          sessionId: "origin",
          state: "settled",
          outcome: "completed",
        }),
      ),
  );
  await origin.recheckCommand();
  expect(origin.error).toBe("");
  expect(calls.mock.calls.at(-1)?.[0]).toBe("/api/receipts/accepted-command");
  expect(calls.mock.calls.filter(([url]) => url === "/api/commands")).toHaveLength(1);
  client.dispose();
});

test("one slow or failed receipt check is tried again, not a warning", async () => {
  let checks = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url === "/api/commands") return new Response(JSON.stringify({ commandId: "slow", sessionId: "origin", state: "accepted" }));
      // A phone in the background: the first check times out, the next one answers.
      if (++checks === 1) throw new Error("signal timed out");
      return new Response(JSON.stringify({ commandId: "slow", sessionId: "origin", state: "settled", outcome: "completed" }));
    }),
  );
  const client = new SessionClient();
  const origin = client.session("origin");
  await origin.stop();
  expect(origin.error).toBe("");
  expect(origin.errorKind).toBeUndefined();
  expect(checks).toBe(2);
  client.dispose();
});

test("a receipt the server no longer knows (PiSpark restarted) ends the warning: nothing runs for it", async () => {
  const calls = vi.fn(async (url: string) => {
    if (url === "/api/commands") return new Response(JSON.stringify({ commandId: "lost", sessionId: "origin", state: "accepted" }));
    throw new Error("Failed to fetch");
  });
  vi.stubGlobal("fetch", calls);
  const client = new SessionClient();
  const origin = client.session("origin");
  await origin.stop();
  expect(origin.errorKind).toBe("settlement-unknown");
  // Back again, the restarted server does not know the command.
  calls.mockImplementation(async () => new Response(JSON.stringify({ error: "unknown-receipt" }), { status: 404 }));
  await origin.recheckCommand();
  expect(origin.error).toBe("");
  expect(origin.errorKind).toBeUndefined();
  expect(calls.mock.calls.filter(([url]) => url === "/api/commands")).toHaveLength(1);
  client.dispose();
});

test("unknown initial create acceptance and settlement are explicit without an identified session", async () => {
  for (const accepted of [false, true]) {
    let commands = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === "/api/commands") {
          commands++;
          if (accepted)
            return new Response(
              JSON.stringify({
                commandId: "create-command",
                state: "accepted",
              }),
            );
        }
        throw new Error("lost create response");
      }),
    );
    const client = new SessionClient();
    expect(await client.ask("initial draft", "/folder")).toBe(false);
    expect(client.errorKind).toBe(accepted ? "settlement-unknown" : "acceptance-unknown");
    expect(client.error).toContain("lost create response");
    expect(commands).toBe(1);
    client.dispose();
  }
});

test("Home follows an agent that became an app elsewhere: the agent list is read again", async () => {
  const agent = { id: "desk", name: "Desk", base: [], builtIn: false, valid: true };
  let agentReads = 0;
  let home: string | undefined;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url === "/api/agents") {
        agentReads++;
        return new Response(JSON.stringify({ agents: [{ ...agent, ...(home ? { home } : {}) }] }));
      }
      const session = {
        id: "11111111-1111-4111-8111-111111111111",
        createdAt: "2026-11-13T00:00:00Z",
        folder: "/work",
        status: "unloaded",
        interrupted: false,
        agent: { id: "desk", name: "Desk", layered: false, ...(home ? { home } : {}) },
      };
      return new Response(
        JSON.stringify(
          url === "/api/catalog"
            ? { home: "/home", recentFolders: [], folder: "/home" }
            : url === "/api/providers"
              ? { providers: [], defaultModel: null, networkBlocked: false }
              : url === "/api/sessions"
                ? { sessions: [session], truncated: false }
                : {},
        ),
      );
    }),
  );
  const client = new SessionClient();
  try {
    await client.mount();
    await waitFor(() => expect(client.agents.items).toHaveLength(1));
    // Nothing changed: the list is not read again.
    const before = agentReads;
    await client.refresh();
    expect(agentReads).toBe(before);
    // The agent became an app in an editor or another tab: its sessions say so, and the list follows.
    home = "desk";
    await client.refresh();
    await waitFor(() => expect(client.agents.items[0]?.home).toBe("desk"));
    expect(agentReads).toBe(before + 1);
  } finally {
    client.dispose();
  }
});

test("an app opens on its own session: the one in the list, or the one the server chooses when the list has none", async () => {
  const OWN = "11111111-1111-4111-8111-111111111111";
  const session = (extra: object) => ({
    id: OWN,
    createdAt: "2026-11-13T00:00:00Z",
    lastActivity: "2026-11-13T00:00:00Z",
    folder: "/apps/feed",
    status: "idle",
    interrupted: false,
    agent: { id: "feed", name: "AI Feed", layered: false, home: "today" },
    ...extra,
  });
  let listed: object[] = [];
  const commands: { type: string; agent?: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/commands") {
        const command = JSON.parse(String(init!.body));
        commands.push(command);
        // The server says which session is the app; from then on the list does.
        if (command.type === "app") listed = [session({ app: true })];
        return new Response(JSON.stringify({ commandId: command.commandId, state: "settled", sessionId: OWN }));
      }
      if (url === "/api/agents") return new Response(JSON.stringify({ agents: [] }));
      if (url === "/api/sessions") return new Response(JSON.stringify({ sessions: listed, truncated: false }));
      if (url === "/api/catalog") return new Response(JSON.stringify({ home: "/home", recentFolders: [], folder: "/home" }));
      if (url === "/api/providers") return new Response(JSON.stringify({ providers: [], defaultModel: null, networkBlocked: false }));
      return new Response(JSON.stringify({}));
    }),
  );
  const client = new SessionClient();
  try {
    await client.mount();
    // A session a person has with the app's agent is not the app: the server is asked.
    listed = [session({ id: "22222222-2222-4222-8222-222222222222" })];
    await client.refresh();
    await client.openApp("feed");
    expect(commands.map((command) => [command.type, command.agent])).toEqual([["app", "feed"]]);
    expect(client.app).toEqual({ agent: "feed", session: OWN });
    expect(client.current?.id).toBe(OWN);
    // Opened again, here or after going elsewhere, the list already says which it is.
    await client.openApp("feed");
    client.leave();
    expect(client.app).toBeUndefined();
    await client.openApp("feed");
    expect(commands).toHaveLength(1);
    expect(client.current?.id).toBe(OWN);
  } finally {
    client.dispose();
  }
});

test("an app that cannot be opened says why, and no session is on screen", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/commands") {
        const command = JSON.parse(String(init!.body));
        return new Response(
          JSON.stringify({ commandId: command.commandId, state: "settled", outcome: "failed", error: { code: "agent" } }),
        );
      }
      if (url === "/api/sessions") return new Response(JSON.stringify({ sessions: [], truncated: false }));
      if (url === "/api/agents") return new Response(JSON.stringify({ agents: [] }));
      if (url === "/api/catalog") return new Response(JSON.stringify({ home: "/home", recentFolders: [], folder: "/home" }));
      if (url === "/api/providers") return new Response(JSON.stringify({ providers: [], defaultModel: null, networkBlocked: false }));
      return new Response(JSON.stringify({}));
    }),
  );
  const client = new SessionClient();
  try {
    await client.mount();
    await client.openApp("gone");
    expect(client.app?.agent).toBe("gone");
    expect(client.app?.session).toBeUndefined();
    expect(client.app?.failed).toBeTruthy();
    expect(client.current).toBeUndefined();
  } finally {
    client.dispose();
  }
});

test("a component reaches the sessions its session started; each is followed while it works and is drawn", async () => {
  const row = (id: string, more: Partial<SessionInfo> = {}) =>
    ({ id, title: id, status: "idle", lastActivity: "1", ...more }) as SessionInfo;
  const child = { parent: "parent", ask: { state: "working" } } as const;
  // Every session's events come on the page's one stream; the test says something for one with `say`.
  const asked: string[] = [];
  const server = liveServer(
    (url, init) => {
      if (/^\/api\/sessions\/[^/]+\/items/.test(url)) return new Response(JSON.stringify({ items: [], head: null, more: false }));
      if (url === "/api/commands") {
        const { commandId } = JSON.parse(String(init?.body));
        return new Response(JSON.stringify({ commandId, state: "settled", outcome: "completed" }));
      }
      throw new Error(`unexpected ${url}`);
    },
    (_page, added) => asked.push(...added),
  );
  vi.stubGlobal("fetch", vi.fn(server.fetch));
  const say = (id: string, status: string) => server.page!.send(snapshot(id, { status }));
  const followed = () => [...(server.page?.following ?? [])].sort();
  const client = new SessionClient();
  const workers = ["w1", "w2", "w3", "w4"].map((id) => row(id, child));
  client.sessions = [
    row("parent"),
    ...workers,
    row("helper", { ...child, parent: "w1" }),
    row("copy", { parent: "parent", forkOf: "parent" }),
    row("other"),
  ];
  const parent = client.session("parent");
  // What it started, and no more: not what those started, and not a copy the person made of it.
  expect(parent.started.map((each) => each.id)).toEqual(["w1", "w2", "w3", "w4"]);
  // It reaches what it started at any depth, and nothing else. Each is one object, whoever asks.
  expect(parent.open("helper").id).toBe("helper");
  expect(parent.open("w1")).toBe(parent.open("w1"));
  expect(client.session("w1")).toBe(parent.open("w1"));
  for (const id of ["other", "copy", "parent", "nobody"]) expect(() => parent.open(id)).toThrow("did not start");
  expect(() => parent.open("w1").open("parent")).toThrow("did not start");
  // Having the object follows nothing.
  expect(asked).toEqual([]);

  // Drawn by a component of their parent, all four are followed, on the page's one stream. What is not drawn is not followed.
  const drawn = render(StartedView, { session: parent });
  await waitFor(() => expect(followed()).toEqual(["w1", "w2", "w3", "w4"]));
  expect(server.pages).toHaveLength(1);
  // One of them works: it stays followed.
  say("w1", "running");
  await waitFor(() => expect(drawn.container.textContent).toContain("w1: running"));
  expect(followed()).toEqual(["w1", "w2", "w3", "w4"]);
  // One is at rest: it has said what it had to say, and it leaves the set.
  say("w2", "idle");
  await waitFor(() => expect(followed()).toEqual(["w1", "w3", "w4"]));
  expect(drawn.container.textContent).toContain("w2: idle");
  // The server unloading it is nothing it did. When it does something again, it is followed again.
  client.session("w2").listed(row("w2", { ...child, status: "unloaded" }));
  client.session("w2").listed(row("w2", child));
  expect(asked.filter((id) => id === "w2")).toHaveLength(1);
  say("w3", "idle");
  await waitFor(() => expect(followed()).toEqual(["w1", "w4"]));
  client.session("w2").listed(row("w2", { ...child, lastActivity: "2" }));
  await waitFor(() => expect(followed()).toEqual(["w1", "w2", "w4"]));
  // Telling one something follows it again too.
  expect(asked.filter((id) => id === "w3")).toHaveLength(1);
  await parent.open("w3").stop();
  await waitFor(() => expect(asked.filter((id) => id === "w3")).toHaveLength(2));
  expect(server.pages).toHaveLength(1);

  // The component goes: all of them are let go, and so is the page's stream, which nothing else here reads.
  drawn.unmount();
  await waitFor(() => expect(server.page).toBeUndefined());
  client.dispose();
});

test("a conversation placed with its reply box is followed at rest, first among the page's sessions, on the one stream", async () => {
  const row = (id: string, more: Partial<SessionInfo> = {}) =>
    ({ id, title: id, status: "idle", lastActivity: "1", ...more }) as SessionInfo;
  const child = { parent: "parent", ask: { state: "working" } } as const;
  const server = liveServer((url) => {
    if (/^\/api\/sessions\/[^/]+\/items/.test(url)) return new Response(JSON.stringify({ items: [], head: null, more: false }));
    throw new Error(`unexpected ${url}`);
  });
  vi.stubGlobal("fetch", vi.fn(server.fetch));
  const say = (id: string, status: string) => server.page!.send(snapshot(id, { status }));
  const following = () => server.page?.following ?? [];
  const client = new SessionClient();
  client.sessions = [row("parent"), row("w1", child), row("w2", child)];
  const parent = client.session("parent");
  const drawn = render(StartedView, { session: parent });
  await waitFor(() => expect(following()).toEqual(["w1", "w2"]));
  say("w1", "running");

  // Its conversation is placed with the reply box: it comes first, as a session on screen does.
  const worker = parent.open("w2");
  const leave = worker.attend();
  await waitFor(() => expect(following()).toEqual(["w2", "w1"]));
  // At rest it stays followed, so a message sent there shows its reply at once.
  say("w2", "idle");
  await waitFor(() => expect(worker.connection).toBe("Live"));
  expect(following()).toEqual(["w2", "w1"]);
  expect(server.pages).toHaveLength(1);

  // The conversation leaves. A component still draws the session: it is read once more, and at rest it is let go.
  leave();
  leave();
  await waitFor(() => expect(following()).toEqual(["w1", "w2"]));
  say("w2", "idle");
  await waitFor(() => expect(following()).toEqual(["w1"]));
  expect(server.pages).toHaveLength(1);

  drawn.unmount();
  await waitFor(() => expect(server.page).toBeUndefined());
  client.dispose();
});

test("a lost connection's error goes by itself once the workspace answers again; an action's stays until closed", async () => {
  let down = false;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (down) throw new TypeError("Failed to fetch");
      if (url.startsWith("/api/providers"))
        return new Response(JSON.stringify({ providers: [], defaultModel: null, networkBlocked: false }));
      if (url === "/api/agents") return new Response(JSON.stringify({ agents: [] }));
      if (url === "/api/catalog") return new Response(JSON.stringify({ workspaces: [], configurations: [] }));
      return new Response(JSON.stringify({ sessions: [], truncated: false }));
    }),
  );
  const client = new SessionClient();
  try {
    await client.mount();
    expect(client.connection).toBe("Connected");

    // A session can't follow again while the server is away: the banner says so…
    down = true;
    await client.session("s1").reconnect();
    expect(client.error).toBe("Reconnect failed. No prompt was resent.");
    // …and no longer once the server answers again, without anyone closing it.
    down = false;
    client.reconnect();
    await waitFor(() => expect(client.error).toBe(""));

    // An action that failed is not about the connection: it stays through reconnects until closed.
    client.report(new Error("Couldn't archive"));
    client.reconnect();
    await waitFor(() => expect(client.connection).toBe("Connected"));
    expect(client.error).toBe("Couldn't archive");
    client.clearError();
    expect(client.error).toBe("");
  } finally {
    client.dispose();
  }
});
test("text put into a reply goes to the box showing it, or at the end while none does", () => {
  const client = new SessionClient();
  const session = client.session("insert");
  session.setDraft("Hello ");
  session.insert("world");
  expect(session.draft).toBe("Hello world");
  const placed: string[] = [];
  const first = { insert: (text: string) => placed.push(`first:${text}`) };
  const second = { insert: (text: string) => placed.push(`second:${text}`) };
  const releaseFirst = session.showIn(first);
  session.insert("a");
  // A new box takes over before the old one lets go: the old one's goodbye must not undo it.
  session.showIn(second);
  releaseFirst();
  session.insert("b");
  expect(placed).toEqual(["first:a", "second:b"]);
  expect(session.draft).toBe("Hello world");
  client.dispose();
});
