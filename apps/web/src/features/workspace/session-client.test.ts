import { afterEach, expect, test, vi } from "vitest";
import { waitFor } from "@testing-library/svelte";
import { render } from "@testing-library/svelte";
import type { SessionInfo } from "../../../../server/src/contract/protocol";
import { SessionClient } from "./session-client.svelte";
import StartedView from "./testing/StartedView.svelte";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});
test("no-session reconnect recovers catalog without duplicate timers/listeners or resending a prompt", async () => {
  let catalogs = 0;
  let release!: (value: Response) => void;
  const calls = vi.fn(async (url: string) => {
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
        url === "/api/providers"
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
    // Changes come on one workspace stream, opened once.
    expect(calls.mock.calls.filter(([url]) => url === "/api/live")).toHaveLength(1);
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

test("the Apps section follows an agent that became an app elsewhere: the agent list is read again", async () => {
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
            ? { home: "/home", recentFolders: [] }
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

test("a component reaches the sessions its session started, and each is followed only while it is drawn", async () => {
  const row = (id: string, more: Partial<SessionInfo> = {}) => ({ id, title: id, status: "idle", ...more }) as SessionInfo;
  const child = { ask: { state: "working" } } as const;
  const live = new Map<string, AbortSignal>();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const [, id, rest] = /^\/api\/sessions\/([^/]+)\/(items|live)/.exec(url) ?? [];
      if (rest === "items") return new Response(JSON.stringify({ items: [], head: null, more: false }));
      if (rest !== "live") throw new Error(`unexpected ${url}`);
      live.set(id!, init!.signal!);
      // An open stream that says nothing: enough to see who follows whom.
      return new Response(new ReadableStream<Uint8Array>({ start() {} }), { headers: { "Content-Type": "text/event-stream" } });
    }),
  );
  const client = new SessionClient();
  client.sessions = [
    row("parent"),
    row("worker", { parent: "parent", ...child }),
    row("helper", { parent: "worker", ...child }),
    row("copy", { parent: "parent", forkOf: "parent" }),
    row("other"),
  ];
  const parent = client.session("parent");
  // What it started, and no more: not what those started, and not a copy the person made of it.
  expect(parent.started.map((each) => each.id)).toEqual(["worker"]);
  // It reaches what it started at any depth, and nothing else. Each is one object, whoever asks.
  expect(parent.open("helper").id).toBe("helper");
  expect(parent.open("worker")).toBe(parent.open("worker"));
  expect(client.session("worker")).toBe(parent.open("worker"));
  for (const id of ["other", "copy", "parent", "nobody"]) expect(() => parent.open(id)).toThrow("did not start");
  expect(() => client.session("worker").open("parent")).toThrow("did not start");
  // Having the object follows nothing.
  expect(live.size).toBe(0);

  // Drawn by a component of its parent, the worker is followed; the one that is not drawn is not.
  const drawn = render(StartedView, { session: parent });
  await waitFor(() => expect(live.has("worker")).toBe(true));
  expect(drawn.container.textContent).toContain("worker: not here yet · 0 items");
  expect([...live.keys()]).toEqual(["worker"]);
  expect(live.get("worker")!.aborted).toBe(false);
  // The component goes: the worker is let go.
  drawn.unmount();
  await waitFor(() => expect(live.get("worker")!.aborted).toBe(true));
  client.dispose();
});
