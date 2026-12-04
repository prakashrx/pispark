import { expect, test, vi } from "vitest";
import type { Item, ItemsPage, LiveEvent, SessionDoc } from "../../../../server/src/contract/protocol";
import { LiveSession } from "./live-session.svelte";

const session = { id: "s", status: "running" } as unknown as SessionDoc;
const item = (id: string, text: string, role: Item["role"] = "assistant"): Item => ({
  id,
  key: id,
  role,
  parts: [{ type: "text", text }],
});
const page = (items: Item[], head: string | null, more = false): ItemsPage => ({ items, head, more });
const snapshot = (head: string | null, tail: Item[] = []): LiveEvent => ({
  type: "snapshot",
  sessionId: "s",
  head,
  doc: { session, tail, progress: {} },
});
const ops = (seq: number, ...list: Extract<LiveEvent, { type: "ops" }>["ops"]): LiveEvent => ({
  type: "ops",
  sessionId: "s",
  seq,
  ops: list,
});

function follow(pages: Record<string, ItemsPage>) {
  const get = vi.fn(async (path: string) => {
    const hit = pages[path.replace("/api/sessions/s/items", "")];
    if (!hit) throw new Error("unexpected " + path);
    return hit as never;
  });
  return { live: new LiveSession(get), get };
}

test("history loads by cursor; the snapshot only adds what the client lacks", async () => {
  const { live, get } = follow({
    "?limit=40": page([item("a", "one"), item("b", "two")], "b", true),
    "?after=b&limit=100": page([item("c", "three")], "c"),
    "?before=a&limit=40": page([item("z", "zero")], "z"),
  });
  await live.load("s");
  expect(live.more).toBe(true);
  await live.apply("s", snapshot("b"));
  expect(get).toHaveBeenCalledTimes(1);
  // A reconnect after the session moved on fetches the gap, not the whole session.
  await live.apply("s", snapshot("c"));
  expect(live.history.map((i) => i.id)).toEqual(["a", "b", "c"]);
  await live.loadEarlier("s");
  expect(live.history.map((i) => i.id)).toEqual(["z", "a", "b", "c"]);
});

test("history asked for alongside the live view: a snapshot arriving first waits for it instead of asking again", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const get = vi.fn(async (path: string) => {
    if (path !== "/api/sessions/s/items?limit=40") throw new Error("unexpected " + path);
    await gate;
    return page([item("a", "one")], "a") as never;
  });
  const live = new LiveSession(get);
  live.prefetch("s");
  live.prefetch("s");
  const applied = live.apply("s", snapshot("a"));
  release();
  expect(await applied).toBe(true);
  expect(get).toHaveBeenCalledTimes(1);
  expect(live.items.map((i) => i.id)).toEqual(["a"]);
  // Loaded once: a later prefetch (a reconnect) asks nothing.
  live.prefetch("s");
  expect(get).toHaveBeenCalledTimes(1);
});

test("a history read that failed alongside the live view is read again from the snapshot", async () => {
  let calls = 0;
  const get = vi.fn(async () => {
    if (++calls === 1) throw new Error("lost");
    return page([item("a", "one")], "a") as never;
  });
  const live = new LiveSession(get);
  live.prefetch("s");
  expect(await live.apply("s", snapshot("a"))).toBe(true);
  expect(live.items.map((i) => i.id)).toEqual(["a"]);
});

test("operations grow the tail in place and a commit moves finished items into history", async () => {
  const { live } = follow({ "?limit=40": page([item("a", "hi", "user")], "a") });
  await live.load("s");
  await live.apply("s", snapshot("a", [{ ...item("", "wor"), id: undefined, key: "t1" }]));
  expect(live.items.map((i) => (i.parts[0] as { text: string }).text)).toEqual(["hi", "wor"]);
  expect(await live.apply("s", ops(1, { op: "append", path: ["tail", 0, "parts", 0, "text"], text: "ld" }))).toBe(true);
  expect((live.items.at(-1)!.parts[0] as { text: string }).text).toBe("world");
  const done = { ...item("b", "world"), key: "t1" };
  expect(
    await live.apply("s", ops(2, { op: "commit", after: "a", head: "b", items: [done] }, { op: "set", path: ["tail"], value: [] })),
  ).toBe(true);
  expect(live.history.map((i) => i.id)).toEqual(["a", "b"]);
  expect(live.doc!.tail).toEqual([]);
  // The item keeps its key through the commit; nothing is drawn twice even before the tail shrinks.
  expect(live.items.map((i) => i.key)).toEqual(["a", "t1"]);
});

test("a gap in order or in history asks for the stream to be opened again", async () => {
  const { live } = follow({ "?limit=40": page([item("a", "hi")], "a") });
  await live.load("s");
  await live.apply("s", snapshot("a"));
  expect(await live.apply("s", ops(2, { op: "set", path: ["session", "status"], value: "idle" }))).toBe(false);
  await live.apply("s", snapshot("a"));
  expect(await live.apply("s", ops(1, { op: "commit", after: "elsewhere", head: "x", items: [] }))).toBe(false);
});

test("a commit announced without its items is read as history", async () => {
  const { live } = follow({
    "?limit=40": page([item("a", "hi")], "a"),
    "?after=a&limit=100": page([item("b", "big")], "b"),
  });
  await live.load("s");
  await live.apply("s", snapshot("a"));
  expect(await live.apply("s", ops(1, { op: "commit", after: "a", head: "b" }))).toBe(true);
  expect(live.history.map((i) => i.id)).toEqual(["a", "b"]);
});
