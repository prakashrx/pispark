import { afterEach, expect, test, vi } from "vitest";
import { waitFor } from "@testing-library/svelte";
import { LiveLine, Retry, retryDelay } from "./live-stream";
import { liveServer, snapshot } from "./testing/live-server";

const READY = 'event: ready\ndata: {"type":"ready","stream":"p"}\n\n';

/** A server whose page stream answers these chunks; `open` keeps it open after them, as a live one stays. Sets are taken. */
function serve(chunks: string[], { open = false } = {}) {
  const sent = { more: (_chunk: string) => {}, sets: [] as string[][] };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      if (url !== "/api/live") {
        sent.sets.push(JSON.parse(String(init.body)).sessions);
        return new Response("{}");
      }
      const body = new ReadableStream({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
          if (!open) controller.close();
          sent.more = (chunk) => controller.enqueue(new TextEncoder().encode(chunk));
          init.signal?.addEventListener("abort", () => controller.error(init.signal!.reason));
        },
      });
      return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
    }),
  );
  return sent;
}
const never = new AbortController().signal;
async function read<T>(events: AsyncGenerator<T>): Promise<T[]> {
  const values: T[] = [];
  for await (const value of events) values.push(value);
  return values;
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test("the line: split and combined frames, each to its reader, without retaining a replay buffer", async () => {
  serve([
    READY + "event: chan",
    'ged\ndata: {"type":"changed","areas":["sessions","host"]}\n\nevent: snap',
    'shot\ndata: {"type":"snapshot","sessionId":"s","head":null}\n',
    '\nevent: ops\ndata: {"type":"ops","sessionId":"s","seq":1}\n\nevent: ops\ndata: {"type":"ops","sessionId":"t","seq":1}\n\n',
  ]);
  const line = new LiveLine();
  const [workspace, session] = await Promise.all([read(line.workspace(never)), read(line.session("s", never))]);
  expect(workspace).toEqual([
    { type: "ready", stream: "p" },
    { type: "changed", areas: ["sessions", "host"] },
  ]);
  expect(session.map((event) => event.type)).toEqual(["snapshot", "ops"]);
});

test("the line: the server's pings are skipped, whole or split across chunks", async () => {
  serve([
    READY + ': ping\n\nevent: snapshot\ndata: {"type":"snapshot","sessionId":"s","head":null}\n\n',
    'event: ops\ndata: {"type":"ops","sessionId":"s","seq":1}\n\n: pi',
    "ng\n\n",
    'event: ops\ndata: {"type":"ops","sessionId":"s","seq":2}\n\n',
  ]);
  const events = await read(new LiveLine().session("s", never));
  expect(events.map((value) => (value.type === "ops" ? value.seq : value.type))).toEqual(["snapshot", 1, 2]);
});

test("the line: bounded incomplete frames and invalid framing fail closed", async () => {
  for (const chunks of [
    ["x".repeat(1024 * 1024), "x"],
    ["data: {}\n\n"],
    ["event: other\ndata: {}\n\n"],
    ["event: ops\ndata: not-json\n\n"],
  ]) {
    serve(chunks);
    await expect(read(new LiveLine().workspace(never))).rejects.toThrow();
  }
});

test("the line: one that says nothing for the silence limit is given up, and one that pings is not", async () => {
  vi.useFakeTimers();
  const server = serve([READY], { open: true });
  const values: string[] = [];
  const reading = (async () => {
    for await (const value of new LiveLine(1000).workspace(never)) values.push(value.type);
  })();
  const failed = expect(reading).rejects.toThrow("Observation silent");
  // Pings every 600 ms keep it open well past the limit.
  for (let i = 0; i < 5; i++) {
    await vi.advanceTimersByTimeAsync(600);
    server.more(": ping\n\n");
  }
  server.more('event: changed\ndata: {"type":"changed","areas":["host"]}\n\n');
  await vi.advanceTimersByTimeAsync(10);
  expect(values).toEqual(["ready", "changed"]);
  // Then nothing at all: given up once the limit passes.
  await vi.advanceTimersByTimeAsync(1001);
  await failed;
});

/** Reads a generator in the background, keeping what arrived; `stop` lets it go. */
function keep<T>(open: (signal: AbortSignal) => AsyncGenerator<T>) {
  const controller = new AbortController();
  const values: T[] = [];
  const done = (async () => {
    for await (const value of open(controller.signal)) values.push(value);
  })();
  return { values, done, stop: () => controller.abort() };
}

test("one connection for the page: the workspace and every session share it, and the set is stated once for a burst", async () => {
  const server = liveServer(undefined, (page, added) => added.forEach((id) => page.send(snapshot(id))));
  const fetch = vi.fn(server.fetch);
  vi.stubGlobal("fetch", fetch);
  const line = new LiveLine();
  const workspace = keep((signal) => line.workspace(signal));
  const sessions = ["a", "b", "c"].map((id) => keep((signal) => line.session(id, signal)));
  await waitFor(() => expect(server.page?.following).toEqual(["a", "b", "c"]));
  await waitFor(() => expect(sessions.every((session) => session.values[0]?.type === "snapshot")).toBe(true));
  expect(fetch.mock.calls.filter(([url]) => url === "/api/live")).toHaveLength(1);
  expect(server.page!.sets).toEqual([["a", "b", "c"]]);
  expect(workspace.values).toEqual([{ type: "ready", stream: "page-1" }]);
  // Each session hears only its own events.
  server.page!.send({ type: "ops", sessionId: "b", seq: 1, ops: [] });
  await waitFor(() => expect(sessions[1]!.values).toHaveLength(2));
  expect(sessions[0]!.values).toHaveLength(1);
  // One that is no longer read leaves the set.
  sessions[0]!.stop();
  await waitFor(() => expect(server.page!.following).toEqual(["b", "c"]));
  // A workspace reader that joins late is told the line is ready.
  const late = keep((signal) => line.workspace(signal));
  await waitFor(() => expect(late.values).toEqual([{ type: "ready", stream: "page-1" }]));
  for (const each of [workspace, late, ...sessions]) each.stop();
  await waitFor(() => expect(server.page).toBeUndefined());
});

test("when the line ends every reader ends; the next one to follow on opens it again and the set is stated again", async () => {
  const server = liveServer(undefined, (page, added) => added.forEach((id) => page.send(snapshot(id))));
  vi.stubGlobal("fetch", vi.fn(server.fetch));
  const line = new LiveLine();
  const workspace = keep((signal) => line.workspace(signal));
  const session = keep((signal) => line.session("s", signal));
  await waitFor(() => expect(session.values).toHaveLength(1));
  server.page!.end();
  await Promise.all([workspace.done, session.done]);
  const again = [keep((signal) => line.workspace(signal)), keep((signal) => line.session("s", signal))];
  await waitFor(() => expect(server.pages[1]?.following).toEqual(["s"]));
  await waitFor(() => expect(again[1]!.values[0]?.type).toBe("snapshot"));
  expect(server.pages).toHaveLength(2);
  again.forEach((each) => each.stop());
});

test("the last reader gone, the line is let go at once: the next session shown opens a fresh one and keeps it", async () => {
  const server = liveServer(undefined, (page, added) => added.forEach((id) => page.send(snapshot(id))));
  vi.stubGlobal("fetch", vi.fn(server.fetch));
  const line = new LiveLine();
  const first = keep((signal) => line.session("a", signal));
  await waitFor(() => expect(first.values).toHaveLength(1));
  // Switching sessions: one has left (the line is closing) and the next comes before it has closed.
  first.stop();
  await first.done;
  const next = keep((signal) => line.session("b", signal));
  await waitFor(() => expect(next.values[0]?.type).toBe("snapshot"));
  expect(server.pages).toHaveLength(2);
  expect(server.pages[0]!.signal.aborted).toBe(true);
  expect(server.page?.following).toEqual(["b"]);
  // The old line closing afterwards doesn't end the reader on the new one.
  await new Promise((resolve) => setTimeout(resolve, 20));
  server.page!.send({ type: "ops", sessionId: "b", seq: 1, ops: [] });
  await waitFor(() => expect(next.values).toHaveLength(2));
  next.stop();
});

test("a session read afresh while the server still sends it is left out once and stated again, so it starts with a snapshot", async () => {
  const server = liveServer(undefined, (page, added) => added.forEach((id) => page.send(snapshot(id))));
  vi.stubGlobal("fetch", vi.fn(server.fetch));
  const line = new LiveLine();
  const workspace = keep((signal) => line.workspace(signal));
  const first = keep((signal) => line.session("s", signal));
  await waitFor(() => expect(first.values).toHaveLength(1));
  // It fell out of step (a missing seq) and reads again at once.
  first.stop();
  const second = keep((signal) => line.session("s", signal));
  // Operations still on their way for the earlier reader are not the new one's.
  server.page!.send({ type: "ops", sessionId: "s", seq: 7, ops: [] });
  await waitFor(() => expect(second.values[0]?.type).toBe("snapshot"));
  expect(second.values).toHaveLength(1);
  expect(server.page!.sets).toEqual([["s"], [], ["s"]]);
  [workspace, second].forEach((each) => each.stop());
});

test("at most the maximum is followed: sessions on screen first, the rest join as room frees", async () => {
  const server = liveServer();
  vi.stubGlobal("fetch", vi.fn(server.fetch));
  const line = new LiveLine(35_000, 2);
  const workspace = keep((signal) => line.workspace(signal));
  const aside = ["a", "b"].map((id) => keep((signal) => line.session(id, signal)));
  await waitFor(() => expect(server.page?.following).toEqual(["a", "b"]));
  const screen = keep((signal) => line.session("s", signal, true));
  await waitFor(() => expect(server.page!.following).toEqual(["s", "a"]));
  aside[0]!.stop();
  await waitFor(() => expect(server.page!.following).toEqual(["s", "b"]));
  [workspace, screen, ...aside].forEach((each) => each.stop());
});

test("a stream the server no longer knows ends every reader, and they follow on with a new one", async () => {
  const server = liveServer();
  vi.stubGlobal("fetch", vi.fn(server.fetch));
  const line = new LiveLine();
  const workspace = keep((signal) => line.workspace(signal));
  await waitFor(() => expect(workspace.values).toHaveLength(1));
  // The server forgot it (it ended meanwhile): stating a set is refused.
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) =>
      url.startsWith("/api/live/") ? Promise.resolve(new Response("{}", { status: 404 })) : server.fetch(url, init),
    ),
  );
  const session = keep((signal) => line.session("s", signal));
  await expect(session.done).rejects.toThrow();
  // Following on at once opens a new line, never joining the one being let go.
  vi.stubGlobal("fetch", vi.fn(server.fetch));
  const again = keep((signal) => line.session("s", signal));
  await expect(workspace.done).rejects.toThrow();
  await waitFor(() => expect(server.pages[1]?.following).toEqual(["s"]));
  again.stop();
  await again.done;
});

test("a set the server does not hear (offline) ends only the sessions still waiting for their snapshot; the line stays", async () => {
  const server = liveServer();
  vi.stubGlobal("fetch", vi.fn(server.fetch));
  const line = new LiveLine();
  const workspace = keep((signal) => line.workspace(signal));
  await waitFor(() => expect(workspace.values).toHaveLength(1));
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) =>
      url.startsWith("/api/live/") ? Promise.reject(new TypeError("Failed to fetch")) : server.fetch(url, init),
    ),
  );
  const session = keep((signal) => line.session("s", signal));
  await expect(session.done).rejects.toThrow("Failed to fetch");
  // The workspace still hears its stream.
  server.page!.send({ type: "changed", areas: ["host"] });
  await waitFor(() => expect(workspace.values).toHaveLength(2));
  expect(server.pages).toHaveLength(1);
  workspace.stop();
});

/** A line already open, with short limits, whose next set (`POST`) the test answers itself. */
async function openLine(answer: (init: RequestInit) => Promise<Response>) {
  const server = liveServer();
  vi.stubGlobal("fetch", vi.fn(server.fetch));
  const line = new LiveLine(35_000, 16, 50);
  const workspace = keep((signal) => line.workspace(signal));
  await waitFor(() => expect(workspace.values).toHaveLength(1));
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => (url.startsWith("/api/live/") ? answer(init!) : server.fetch(url, init))),
  );
  return { server, line, workspace };
}

test("a set that is never answered gives the line up soon, and the next one is not held behind it", async () => {
  const { server, line, workspace } = await openLine(
    (init) => new Promise((_, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason as Error))),
  );
  const session = keep((signal) => line.session("s", signal));
  await Promise.all([expect(session.done).rejects.toThrow(), expect(workspace.done).rejects.toThrow()]);
  vi.stubGlobal("fetch", vi.fn(server.fetch));
  const again = keep((signal) => line.session("s", signal));
  await waitFor(() => expect(server.pages[1]?.following).toEqual(["s"]));
  again.stop();
  await again.done;
});

test("a line that heard the set but never sends the session is given up soon; a quiet one with nothing to say is not", async () => {
  const { line, workspace } = await openLine(async () => new Response("{}"));
  // Quiet well past the answer limit, with nothing asked of it.
  await new Promise((resolve) => setTimeout(resolve, 120));
  const session = keep((signal) => line.session("s", signal));
  await Promise.all([
    expect(session.done).rejects.toThrow("Observation silent"),
    expect(workspace.done).rejects.toThrow("Observation silent"),
  ]);
});

test("retry delay: 1–3 s at first, growing with each failure in a row, never past 15 s", () => {
  expect(retryDelay(1, () => 0)).toBe(1000);
  expect(retryDelay(1, () => 1)).toBe(3000);
  expect(retryDelay(2, () => 0)).toBe(2000);
  expect(retryDelay(3, () => 0.5)).toBe(8000);
  expect(retryDelay(10, () => 1)).toBe(15_000);
});

test("retry: at once when a stream that worked breaks, then longer each time; one that keeps breaking earns no more", () => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0);
  const retry = new Retry();
  const lasted = (ms: number) => {
    retry.heard();
    vi.advanceTimersByTime(ms);
    return retry.next();
  };
  // Never heard from: it waits.
  expect(retry.next()).toBe(1000);
  // It worked, however briefly: at once, but only once.
  expect(lasted(100)).toBe(0);
  expect(lasted(100)).toBe(2000);
  expect(lasted(100)).toBe(4000);
  // One that held starts over: at once, then from the shortest wait.
  expect(lasted(5000)).toBe(0);
  expect(retry.next()).toBe(1000);
  expect(retry.next()).toBe(2000);
});
