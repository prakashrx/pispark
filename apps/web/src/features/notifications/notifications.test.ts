import { afterEach, expect, test, vi } from "vitest";
import { deviceNotifications as n } from "./notifications.svelte";

afterEach(() => vi.unstubAllGlobals());

test("a choice of what to be told that can't be saved goes back, and says so; a saved one stays", async () => {
  const registration = { pushManager: { getSubscription: async () => ({ endpoint: "https://push.example/1" }) } };
  vi.stubGlobal("navigator", { serviceWorker: { getRegistration: async () => registration } });
  const fetch = vi.fn(async () => new Response("{}", { status: 500 }));
  vi.stubGlobal("fetch", fetch);
  n.subscribed = true;

  const saving = n.setEvent("news", false);
  expect(n.events).not.toContain("news");
  await saving;
  expect(n.events).toContain("news");
  expect(n.error).toMatch(/^Couldn’t save what to be told/);

  fetch.mockImplementation(async () => new Response("{}", { headers: { "Content-Type": "application/json" } }));
  await n.setEvent("news", false);
  expect(n.events).not.toContain("news");
  expect(n.error).toBe("");
});
