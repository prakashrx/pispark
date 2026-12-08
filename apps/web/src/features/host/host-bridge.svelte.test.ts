import { flushSync } from "svelte";
import { afterEach, expect, test } from "vitest";
import type { SessionInfo } from "../../../../server/src/contract/protocol";
import type { SessionClient } from "../workspace/session-client.svelte";
import { hostBridge } from "./host-bridge.svelte";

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
/** What the bridge reads of the app: the lists and the host status. */
const client = {
  sessions: [session("fix", { title: "Fix login", waiting: true, question: "Postgres or SQLite?" })],
  processes: { running: [] },
  schedules: { schedules: [], paused: false },
  routines: { routines: [] },
  host: { status: { name: "Hydrogen", version: "0.10.2" }, available: undefined },
} as unknown as SessionClient;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let stop = () => {};
afterEach(() => {
  stop();
  delete (window as { pisparkHost?: unknown }).pisparkHost;
});

test("in a browser there is no host: nothing is sent and nothing is offered", () => {
  stop = hostBridge.follow(client, () => "0.10.2");
  expect(hostBridge.host).toBeUndefined();
  expect(hostBridge.can("places")).toBe(false);
});

test("hosted, the page says hello, then its name, Now and where you are; it opens what the host asks, and nothing else", async () => {
  const posted: { type: string; [key: string]: unknown }[] = [];
  const port = {
    postMessage: (message: string) => posted.push(JSON.parse(message)),
    onmessage: null as ((event: { data: unknown }) => void) | null,
  };
  (window as { pisparkHost?: unknown }).pisparkHost = port;
  location.hash = "#/";
  stop = hostBridge.follow(client, () => "0.10.2");
  expect(posted).toEqual([{ v: 1, type: "hello", app: "pispark", version: "0.10.2", can: ["touch"] }]);

  // Nothing more until the host answers.
  await wait(80);
  expect(posted).toHaveLength(1);
  // Without `swipe`, a touch tells the host nothing.
  window.dispatchEvent(new TouchEvent("touchstart", { touches: [{} as Touch] }));
  expect(posted).toHaveLength(1);
  port.onmessage!({
    data: JSON.stringify({ v: 1, type: "host", name: "PiSpark for Android", version: "0.1.4", can: ["places", "notify", "swipe"] }),
  });
  flushSync();
  await wait(80);
  expect(posted.find((message) => message.type === "identity")).toEqual({ v: 1, type: "identity", name: "Hydrogen", version: "0.10.2" });
  expect(posted.find((message) => message.type === "now")).toMatchObject({
    waiting: 1,
    failed: 0,
    live: false,
    items: [{ key: "fix", kind: "waiting", title: "Fix login", detail: "Postgres or SQLite?", route: "#/s/fix" }],
  });
  expect(posted.find((message) => message.type === "where")).toMatchObject({ route: "#/" });

  expect(hostBridge.can("places")).toBe(true);
  hostBridge.places();
  expect(posted.at(-1)).toEqual({ v: 1, type: "places" });
  hostBridge.settings("notify");
  expect(posted.at(-1)).toEqual({ v: 1, type: "settings", for: "notify" });

  // With `swipe`, each touch says whether its spot scrolls sideways: a text field does, the page itself doesn't.
  const field = document.body.appendChild(document.createElement("input"));
  field.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, touches: [{} as Touch] }));
  expect(posted.at(-1)).toEqual({ v: 1, type: "touch", sideways: true });
  document.body.dispatchEvent(new TouchEvent("touchstart", { bubbles: true, touches: [{} as Touch] }));
  expect(posted.at(-1)).toEqual({ v: 1, type: "touch", sideways: false });
  field.remove();

  // The host's name for this server replaces the server's own at the top.
  port.onmessage!({ data: JSON.stringify({ v: 1, type: "named", name: "Hydrogen Dev" }) });
  expect(hostBridge.serverName).toBe("Hydrogen Dev");

  port.onmessage!({ data: JSON.stringify({ v: 1, type: "open", route: "#/s/fix" }) });
  expect(location.hash).toBe("#/s/fix");
  for (const route of ["#/s/fix/../../x", "#/nowhere", "https://elsewhere.example/"]) {
    port.onmessage!({ data: JSON.stringify({ v: 1, type: "open", route }) });
    expect(location.hash).toBe("#/s/fix");
  }

  stop();
  expect(hostBridge.host).toBeUndefined();
  expect(port.onmessage).toBeNull();
});
