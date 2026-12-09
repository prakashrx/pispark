import assert from "node:assert/strict";
import { test } from "node:test";
import { hostname } from "node:os";
import { fromHost, hostApps, nowSummary, type ServerNow } from "../src/contract/host-bridge.js";
import { attentionOf, type AttentionItem } from "../src/contract/attention.js";
import { httpFixture } from "./fixtures/http-host.js";

test("a host's message is read only when it is small, this version and a type the page knows", () => {
  const host = JSON.stringify({
    v: 1,
    type: "host",
    name: "PiSpark for Android",
    version: "0.1.4",
    can: ["places", "teleport", "notify", "swipe"],
  });
  assert.deepEqual(fromHost(host), {
    v: 1,
    type: "host",
    name: "PiSpark for Android",
    version: "0.1.4",
    can: ["places", "notify", "swipe"],
  });
  assert.deepEqual(fromHost(JSON.stringify({ v: 1, type: "named", name: " Hydrogen Dev " })), {
    v: 1,
    type: "named",
    name: "Hydrogen Dev",
  });
  assert.deepEqual(fromHost(JSON.stringify({ v: 1, type: "open", route: "#/s/abc" })), { v: 1, type: "open", route: "#/s/abc" });
  // Something shared in from another app: its text, trimmed.
  assert.deepEqual(fromHost(JSON.stringify({ v: 1, type: "share", text: " https://github.com/cactus-compute/cactus \n" })), {
    v: 1,
    type: "share",
    text: "https://github.com/cactus-compute/cactus",
  });
  for (const bad of [
    JSON.stringify({ v: 1, type: "share", text: "  " }),
    JSON.stringify({ v: 1, type: "share", text: "x".repeat(8001) }),
    JSON.stringify({ v: 2, type: "open", route: "#/s/abc" }),
    JSON.stringify({ v: 1, type: "open", route: "https://elsewhere.example/" }),
    JSON.stringify({ v: 1, type: "open", route: "javascript:alert(1)" }),
    JSON.stringify({ v: 1, type: "eval", code: "1" }),
    JSON.stringify({ v: 1, type: "host", name: "x", version: "1", can: "places" }),
    JSON.stringify({ v: 1, type: "named", name: "  " }),
    JSON.stringify({ v: 1, type: "named", name: "x".repeat(81) }),
    "{not json",
    "x".repeat(17 * 1024),
    { v: 1, type: "open", route: "#/" },
  ])
    assert.equal(fromHost(bad), undefined);
});

test("a host is told the counts and at most twenty lines, waiting first, with where each leads", () => {
  const line = (key: string, kind: AttentionItem["kind"]): AttentionItem => ({
    key,
    kind,
    title: key,
    detail: "",
    href: `#/s/${key}`,
    sessions: [key],
    state: kind === "away" ? "working" : "",
  });
  const away = Array.from({ length: 25 }, (_, i) => line(`a${i}`, "away"));
  const busy = { ...line("b", "working"), icon: "/api/agents/feed/icon?v=1", at: "2026-12-09T10:00:00.000Z" };
  const summary = nowSummary({ waiting: [line("w", "waiting")], failed: [line("f", "failed")], away, working: [busy], live: true });
  assert.equal(summary.items.length, 20);
  assert.deepEqual(summary.items.slice(0, 2), [
    { key: "w", kind: "waiting", title: "w", detail: "", route: "#/s/w", state: "" },
    { key: "f", kind: "failed", title: "f", detail: "", route: "#/s/f", state: "" },
  ]);
  // A session still at work says so, so a host doesn't take it for finished.
  assert.equal(summary.items[2]?.state, "working");
  assert.deepEqual([summary.waiting, summary.failed, summary.live], [1, 1, true]);
  // What works is its own list, with its icon and when.
  assert.deepEqual(summary.working, [
    {
      key: "b",
      kind: "working",
      title: "b",
      detail: "",
      route: "#/s/b",
      state: "",
      icon: "/api/agents/feed/icon?v=1",
      at: "2026-12-09T10:00:00.000Z",
    },
  ]);
});

test("what waits says how to answer it in a line: a question by its dialog, what was raised by a reply", () => {
  const base = {
    folder: "/f",
    createdAt: "2026-12-09T00:00:00.000Z",
    lastActivity: "2026-12-09T00:00:00.000Z",
    status: "idle",
    interrupted: false,
    agent: { id: "default", name: "Default", layered: false },
  };
  const attention = attentionOf(
    {
      sessions: [
        {
          ...base,
          id: "q",
          title: "Deploy",
          status: "running",
          waiting: true,
          question: "Ship it?",
          choice: { dialog: "d1", kind: "confirm" },
        },
        { ...base, id: "r", title: "Research", raised: "Which source?" },
        { ...base, id: "e", title: "Notes", status: "running", waiting: true, question: "Write the summary" },
      ],
      schedules: [],
      routines: [],
    },
    Date.now(),
  );
  assert.deepEqual(
    nowSummary(attention).items.map((line) => [line.key, line.answer]),
    [
      ["q", { session: "q", dialog: "d1", kind: "confirm" }],
      ["r", { session: "r", kind: "reply" }],
      // A longer text is answered in its session.
      ["e", undefined],
    ],
  );
});

test("a host is told the apps: each with where it opens, its icon, its unseen notes and how it stands", () => {
  const feed = { id: "feed", name: "Feed", base: [], builtIn: false, valid: true, home: "today", icon: "v1" };
  const own = {
    id: "s1",
    folder: "/f",
    createdAt: "2026-12-09T00:00:00.000Z",
    lastActivity: "2026-12-09T00:00:00.000Z",
    status: "running" as const,
    interrupted: false,
    app: true as const,
    notes: 3,
    agent: { id: "feed", name: "Feed", layered: false, home: "today" },
  };
  const plain = { id: "plain", name: "Plain", base: [], builtIn: false, valid: true };
  assert.deepEqual(hostApps([plain, feed, { ...feed, id: "desk", name: "Desk", icon: undefined }], [own]), [
    { id: "desk", name: "Desk", route: "#/app/desk" },
    { id: "feed", name: "Feed", route: "#/app/feed", icon: "/api/agents/feed/icon?v=v1", count: 3, state: "working" },
  ]);
});

test("a server is called by its computer's name until the person names it; GET /api/now says so and empties nothing", async (t) => {
  const f = await httpFixture(t);
  const settings = (body: unknown) =>
    fetch(`${f.base}/api/settings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: f.base },
      body: JSON.stringify(body),
    });
  const now = async () => (await (await fetch(`${f.base}/api/now`)).json()) as ServerNow;

  assert.deepEqual(await now(), {
    v: 1,
    name: hostname(),
    version: "development",
    waiting: 0,
    failed: 0,
    live: false,
    items: [],
    working: [],
    apps: [],
    muted: [],
  });
  assert.equal(((await (await fetch(`${f.base}/api/host`)).json()) as { name: string }).name, hostname());

  const saved = await settings({ name: "  Hydrogen  " });
  assert.equal(saved.status, 200);
  assert.equal(((await saved.json()) as { name?: string }).name, "Hydrogen");
  assert.equal((await now()).name, "Hydrogen");
  assert.equal(((await (await fetch(`${f.base}/api/host`)).json()) as { name: string }).name, "Hydrogen");
  assert.equal((await settings({ name: "bad\u0007name" })).status, 400);
  assert.equal((await settings({ name: 7 })).status, 400);

  // An empty name goes back to the computer's; it is not kept.
  const cleared = await settings({ name: "" });
  assert.equal(((await cleared.json()) as { name?: string }).name, undefined);
  assert.equal((await now()).name, hostname());

  // A session read since it last did something is not news; asking twice gives the same answer.
  await f.create("a");
  assert.deepEqual(await now(), await now());
});
