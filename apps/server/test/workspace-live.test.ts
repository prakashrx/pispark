import assert from "node:assert/strict";
import { test } from "node:test";
import { WORKSPACE_AREAS, type WorkspaceArea } from "../src/contract/protocol.js";
import { WorkspaceLive, listedForChanges } from "../src/http/workspace-live.js";

test("the workspace stream tells a session list change, but not a reply touching its last activity within the minute", async () => {
  let rows = [
    { id: "a", status: "running", lastActivity: "2026-12-04T08:45:28.135Z" },
    { id: "b", status: "idle", lastActivity: "2026-12-04T08:40:00.000Z" },
  ];
  const read = Object.fromEntries(WORKSPACE_AREAS.map((area) => [area, () => []])) as Record<WorkspaceArea, () => unknown>;
  read.sessions = () => listedForChanges(rows);
  const live = new WorkspaceLive(read, 60_000, 1);
  const told: WorkspaceArea[][] = [];
  const stop = live.listen((areas) => told.push(areas));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 10));
  try {
    // A reply streaming: its last activity moves on with every piece.
    for (const ms of ["29.001", "31.500", "59.999"]) {
      rows = [{ ...rows[0]!, lastActivity: `2026-12-04T08:45:${ms}Z` }, rows[1]!];
      live.poke();
      await settle();
    }
    assert.deepEqual(told, []);
    // The next minute, or a real change, is told.
    rows = [{ ...rows[0]!, lastActivity: "2026-12-04T08:46:00.100Z" }, rows[1]!];
    live.poke();
    await settle();
    rows = [{ ...rows[0]!, status: "idle" }, rows[1]!];
    live.poke();
    await settle();
    assert.deepEqual(told, [["sessions"], ["sessions"]]);
  } finally {
    stop();
    live.close();
  }
});
