import { expect } from "@playwright/test";
import { hostedTest as test } from "./isolated-host";

// The "Extension views" agent's extension offers a view of the sessions its session started
// (apps/server/test/fixtures/view-extension, "/page workers"), which also takes a file from the person.
const start = (args: object) => `tool:pispark_start_session:${JSON.stringify(args)}`;

test("an extension's view shows the sessions its session started as they are now, stops one, and takes a file", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByRole("button", { name: "Agent: Default" }).click();
  await page.getByRole("option", { name: "Extension views", exact: true }).click();
  const ask = page.getByRole("textbox", { name: "Ask anything", exact: true });
  await ask.fill(start({ brief: "research zustand", title: "Zustand research", keep: true }));
  await ask.press("Enter");
  await expect(page.locator('[data-purpose="ask-row"]')).toContainText("answered");

  const reply = page.getByRole("textbox", { name: "Reply to session" });
  // The session is free again once it has taken the answer.
  const ready = () => expect(page.getByRole("button", { name: "Send message" })).not.toHaveAttribute("aria-disabled", "true");
  await expect(page.locator('[data-purpose="delivery"]')).toBeVisible();
  await ready();
  await reply.fill("/page workers");
  await reply.press("Enter");
  const workers = page.getByRole("region", { name: "Workers", exact: true });
  const rows = workers.getByRole("list", { name: "Started sessions" }).getByRole("listitem");
  // The session it started, read as its own conversation reads it: where its ask stands and what it last said.
  // It is at rest, so it was read and holds no connection.
  await expect(rows).toHaveText(/Zustand research · answered · Connected · local:research zustand/);

  // A second one, started while the view shows: it appears, followed live while it works, and the view stops it.
  const slow = [
    { name: "pispark_start_process", args: { command: 'node -e "setTimeout(() => {}, 20000)"', title: "long job" } },
    { name: "pispark_wait", args: { ids: ["process-1"] } },
  ];
  await ready();
  await reply.fill(start({ brief: `steps:${JSON.stringify(slow)}`, title: "Slow", keep: true }));
  await reply.press("Enter");
  const second = rows.filter({ hasText: "Slow" });
  await expect(second).toHaveText(/Slow · (working|waiting) · Live/, { timeout: 20_000 });
  await second.getByRole("button", { name: "Stop Slow" }).focus();
  await page.keyboard.press("Enter");
  await expect(second).toHaveText(/Slow · stopped · Connected/, { timeout: 20_000 });
  await expect(rows).toHaveCount(2);

  // A file from the person goes into the folder the view was given, and the extension reads it there.
  const bytes = { name: "photo.bin", mimeType: "application/octet-stream", buffer: Buffer.from([1, 2, 3, 4, 5]) };
  await workers.getByLabel("Hand over a file", { exact: true }).setInputFiles(bytes);
  await expect(workers.getByRole("status")).toHaveText("photo.bin: 5 bytes");
  // Outside that folder it is refused, in words.
  await workers.getByLabel("Hand over a file elsewhere").setInputFiles(bytes);
  await expect(workers.getByRole("status")).toHaveText("The path must name a file inside the folder, in a folder that is there.");
  expect(errors).toEqual([]);
});
