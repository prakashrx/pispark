import { expect, test } from "vitest";
import type { ProcessInfo } from "../../../../server/src/contract/process-protocol";
import type { SessionInfo } from "../../../../server/src/contract/protocol";
import type { Routine, ScheduleSummary } from "../../../../server/src/contract/schedule-protocol";
import type { Sources } from "../started/work";
import { nowFor, nowOf, sparkOf } from "./now";

const NOW = new Date("2026-12-06T10:00:00").getTime();
const session = (id: string, extra: Partial<SessionInfo> = {}): SessionInfo => ({
  id,
  folder: "/work",
  createdAt: "2026-12-06T08:00:00.000Z",
  lastActivity: "2026-12-06T09:00:00.000Z",
  title: id,
  status: "idle",
  interrupted: false,
  agent: { id: "default", name: "Default", layered: false },
  ...extra,
});
const brief = { id: "brief", name: "Daily Brief", layered: false, home: "Today" };
const sources = (extra: Partial<Sources>): Sources => ({
  sessions: [],
  processes: [],
  schedules: [],
  routines: [],
  paused: false,
  ...extra,
});
const schedule = (id: string, sessionId: string, failed: boolean): ScheduleSummary => ({
  id,
  sessionId,
  cron: "0 9 * * 1-5",
  prompt: "digest",
  on: true,
  createdAt: "2026-11-01T00:00:00.000Z",
  by: "person",
  runs: [{ due: "2026-12-06T09:00:00.000Z", at: "2026-12-06T09:00:00.000Z", outcome: failed ? "failed" : "ran" }],
  session: { agent: { id: "default", name: "Default", layered: false } },
});

test("what waits for you: any session that asks, under the name of the one it belongs to, with its question", () => {
  const now = nowOf(
    sources({
      sessions: [
        session("fix", { title: "Fix login", waiting: true, question: "Postgres or SQLite?" }),
        session("parent", { title: "Deploy", unread: true }),
        session("child", { parent: "parent", ask: { state: "asked" }, raised: "May I restart the service?" }),
        session("app", { app: true, agent: brief, title: undefined, waiting: true }),
        session("quiet"),
      ],
    }),
    NOW,
  );
  expect(now.waiting.map((each) => [each.title, each.detail, each.source])).toEqual([
    ["Fix login", "Postgres or SQLite?", undefined],
    ["Deploy", "May I restart the service?", undefined],
    ["Daily Brief", "Needs you", "Daily Brief"],
  ]);
  // The question is in the child: that is what opens. An app opens as itself.
  expect(now.waiting[1]!.route).toEqual({ name: "session", id: "child" });
  expect(now.waiting[2]!.route).toEqual({ name: "app", id: "brief" });
  // Its parent is not also "while you were away".
  expect(now.away).toEqual([]);
  expect(sparkOf(now, []).count).toBe(3);
  expect(sparkOf(now, []).label).toBe("3 wait for you");
});

test("what didn't work: a failed run once, as its schedule or routine; a session's own failure until it is looked at", () => {
  const routine: Routine = {
    id: "morning",
    name: "Morning edition",
    cron: "0 7 * * *",
    prompt: "collect",
    agent: { id: "brief", name: "Daily Brief" },
    on: true,
    runs: [{ session: "run", due: "2026-12-06T07:00:00.000Z" }],
  };
  const now = nowOf(
    sources({
      sessions: [
        session("owner", { title: "Tests", status: "error", unread: true }),
        session("run", { agent: brief, status: "error", unread: true }),
        session("mine", { title: "Migrate", status: "error", unread: true }),
        session("seen", { title: "Old", status: "error" }),
      ],
      schedules: [schedule("s1", "owner", true)],
      routines: [routine],
    }),
    NOW,
  );
  expect(now.failed.map((each) => [each.title, each.source, !!each.again])).toEqual([
    ["Tests", undefined, true],
    ["Morning edition", "Daily Brief", true],
    ["Migrate", undefined, false],
  ]);
  expect(now.failed[0]!.detail).toMatch(/^Every weekday at 9:00 am · failed /);
  expect(now.failed[1]!.detail).toMatch(/^Daily Brief · failed /);
  // A run of an app's routine is the app's: it opens the app, not its conversation.
  expect(now.failed[1]!.route).toEqual({ name: "app", id: "brief" });
  expect(now.away).toEqual([]);
  const spark = sparkOf(now, []);
  expect([spark.count, spark.failed, spark.label]).toEqual([0, true, "3 runs didn’t work"]);
});

test("what an app's work says opens the app, under the app's name; a conversation it started for the person opens as itself", () => {
  const now = nowOf(
    sources({
      sessions: [
        session("app", { app: true, agent: brief, title: "Source trust handoff" }),
        session("step", { parent: "app", ask: { state: "asked" }, raised: "Which source?" }),
        session("story", {
          title: "About the story",
          agent: { ...brief, icon: "v1" },
          from: { id: "brief", name: "Daily Brief", icon: "v1" },
          unread: true,
        }),
      ],
    }),
    NOW,
  );
  expect(now.waiting.map((each) => [each.title, each.route])).toEqual([["Daily Brief", { name: "app", id: "brief" }]]);
  // Its icon goes with its name, for the line's mark.
  expect(now.away[0]!.icon).toBe("/api/agents/brief/icon?v=v1");
  expect(now.away.map((each) => [each.title, each.source, each.route])).toEqual([
    ["About the story", "Daily Brief", { name: "session", id: "story" }],
  ]);
});

test("while you were away: what did something since you looked, newest first, with its note", () => {
  const now = nowOf(
    sources({
      sessions: [
        session("notes", { title: "Release notes", unread: true, status: "running", note: "Drafted 3 of 5", notes: 1 }),
        session("done", { title: "Viewer test", unread: true, lastActivity: "2026-12-06T09:30:00.000Z" }),
        session("news", { agent: brief, title: "Morning edition", unread: true, lastActivity: "2026-12-06T07:00:00.000Z" }),
        session("read", { title: "Read" }),
      ],
    }),
    NOW,
  );
  expect(now.away.map((each) => [each.title, each.detail, each.source])).toEqual([
    ["Viewer test", "Finished", undefined],
    ["Release notes", "Drafted 3 of 5", undefined],
    ["Morning edition", "Finished", "Daily Brief"],
  ]);
  expect(sparkOf(now, []).label).toBe("");
});

test("the mark breathes for a session at work, not for a server left running or an app that stays awake", () => {
  const process: ProcessInfo = {
    id: "p1",
    sessionId: "dev",
    command: "npm run dev",
    folder: "/work",
    startedAt: "2026-12-06T09:00:00.000Z",
    state: "running",
    written: 0,
  };
  const sessions = [session("dev"), session("app", { app: true, agent: brief, held: { extension: "telegram", reason: "listening" } })];
  const now = nowOf(sources({ sessions, processes: [process], schedules: [schedule("s1", "dev", false)] }), NOW);
  expect(now.running.map((work) => work.kind)).toEqual(["process", "kept"]);
  expect(now.timers.map((work) => work.kind)).toEqual(["schedule"]);
  expect(sparkOf(now, sessions).live).toBe(false);
  expect(sparkOf(now, [...sessions, session("busy", { status: "running" })])).toMatchObject({ live: true, label: "Working" });
});

test("now for one app: its sessions' lines and its agent's routines, nothing of anyone else", () => {
  const routine: Routine = {
    id: "morning",
    name: "Morning edition",
    cron: "0 7 * * *",
    prompt: "collect",
    agent: { id: "brief", name: "Daily Brief" },
    on: true,
    runs: [{ session: "run", due: "2026-12-06T07:00:00.000Z" }],
  };
  const all = nowOf(
    sources({
      sessions: [
        session("app", { app: true, agent: brief, title: undefined, waiting: true }),
        session("run", { agent: brief, status: "error", unread: true }),
        session("other", { title: "Other", waiting: true }),
        session("done", { title: "Done", unread: true }),
      ],
      schedules: [schedule("s1", "other", false)],
      routines: [routine],
    }),
    NOW,
  );
  const mine = nowFor(all, "brief", ["app", "run"]);
  expect(mine.waiting.map((each) => each.key)).toEqual(["app"]);
  expect(mine.failed.map((each) => each.title)).toEqual(["Morning edition"]);
  expect(mine.away).toEqual([]);
  expect(mine.timers.map((work) => work.title)).toEqual(["Morning edition"]);
  expect(all.timers.length).toBe(2);
});
