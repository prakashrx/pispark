import { expect, test } from "vitest";
import type { SessionInfo } from "../../../../server/src/contract/protocol";
import { appStanding } from "./app-standing";

const feed = { id: "feed", name: "AI Feed", layered: false, home: "today" };
const session = (id: string, extra: Partial<SessionInfo> = {}): SessionInfo => ({
  id,
  folder: "/apps/feed",
  createdAt: "2026-11-30T08:00:00.000Z",
  lastActivity: "2026-11-30T08:00:00.000Z",
  status: "unloaded",
  interrupted: false,
  agent: feed,
  ...extra,
});
const own = (extra: Partial<SessionInfo> = {}) => session("own", { app: true, ...extra });

test("an app that was never opened has nothing to say, and one at rest says what it last noted and how many notes are new", () => {
  expect(appStanding("feed", [])).toEqual({ own: undefined, work: [], state: "", line: "" });
  const standing = appStanding("feed", [
    own({ note: "10 new stories · 7:02", notes: 3 }),
    session("other", { agent: { ...feed, id: "desk" } }),
  ]);
  expect(standing.own?.id).toBe("own");
  expect(standing).toMatchObject({ state: "", line: "10 new stories · 7:02", badge: "3", work: [] });
});

test("an app needs you when it asks or raised something, and says what; that comes before its note", () => {
  const asking = appStanding("feed", [own({ status: "running", waiting: true, question: "Refresh now?", note: "10 new stories" })]);
  expect(asking).toMatchObject({ state: "needs-you", line: "Needs you: Refresh now?" });
  expect(appStanding("feed", [own({ raised: "Which sources should I drop?" })]).line).toBe("Needs you: Which sources should I drop?");
  // A helper waiting on its question to the idle app needs you, and says what; while the app runs, it is working.
  const waiting = session("helper", { parent: "own", ask: { state: "asked", question: "Report ready" } });
  expect(appStanding("feed", [own({ note: "idle" }), waiting])).toMatchObject({ state: "needs-you", line: "Needs you: Report ready" });
  expect(appStanding("feed", [own({ status: "running" }), waiting]).state).toBe("working");
  // A question with no words of its own still says that it needs you.
  expect(appStanding("feed", [own({ status: "running", waiting: true })]).line).toBe("Needs you");
});

test("an app's work is what its own session started and the other sessions of its agent; the app speaks for it", () => {
  const helper = session("helper", { parent: "own", agent: { ...feed, id: "default", home: undefined }, ask: { state: "working" } });
  const deeper = session("deeper", { parent: "helper", agent: helper.agent, ask: { state: "working" }, status: "running", waiting: true });
  const run = session("run", { title: "Morning brief · Mon 30 Nov", schedule: { id: "feed/morning", due: "" }, status: "running" });
  const fork = session("fork", { parent: "own", forkOf: "own", agent: helper.agent });
  const elsewhere = session("elsewhere", { agent: helper.agent, status: "running" });

  const working = appStanding("feed", [own({ note: "idle" }), helper, run, fork, elsewhere]);
  expect(working.work.map((each) => each.id).sort()).toEqual(["helper", "run"]);
  expect(working).toMatchObject({ state: "working", line: "Working: Morning brief · Mon 30 Nov" });
  // A question two sessions down still reaches the app's icon.
  expect(appStanding("feed", [own(), helper, deeper]).state).toBe("needs-you");
  // A run that failed says so; one a restart cut short long ago says nothing.
  expect(appStanding("feed", [own({ note: "idle" }), { ...run, status: "error" }])).toMatchObject({
    state: "failed",
    line: "Its last run failed",
  });
  expect(appStanding("feed", [own({ note: "idle" }), { ...run, status: "unloaded", interrupted: true }])).toMatchObject({
    state: "",
    line: "idle",
  });
  // Nor does the app's own session when a restart cut it short: opening the app picks it up.
  expect(appStanding("feed", [own({ note: "idle", interrupted: true })])).toMatchObject({ state: "", line: "idle" });
});
