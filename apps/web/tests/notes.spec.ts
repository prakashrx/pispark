import { expect } from "@playwright/test";
import { hostedTest } from "./isolated-host";
import { newSession } from "./ask";

// Each test gets its own data folder.
const fresh = hostedTest;

fresh("a note a session leaves while you are elsewhere shows under its name, until you open it", async ({ page }) => {
  await page.goto("/#/new");
  const box = page.getByRole("textbox", { name: "Ask anything", exact: true });
  // It works for a moment, then notes twice: by then the person has left it.
  const calls = [
    { name: "pispark_start_process", args: { command: 'node -e "setTimeout(() => {}, 2500)"', title: "index" } },
    { name: "pispark_wait", args: { ids: ["process-1"] } },
    { name: "pispark_note", args: { text: "Half of the files are indexed" } },
    { name: "pispark_note", args: { text: "The index is ready: 412 files" } },
  ];
  await box.fill(`steps:${JSON.stringify(calls)}`);
  await box.press("Enter");
  await expect(page.locator('[data-purpose="process-row"]')).toContainText("index");
  await newSession(page);

  // The newest note is a line under the session's name, with how many more there were, in words too.
  const row = page.getByRole("navigation", { name: "Sessions" }).getByRole("link", { name: /^steps:/ });
  await expect(row.locator(".note")).toContainText("The index is ready: 412 files", { timeout: 30_000 });
  await expect(row).toHaveAccessibleName(/Note: The index is ready: 412 files \+?1? ?and 1 more since you looked/);
  // On a phone the list is its own screen: the row still fits, and the note is cut, not wrapped over the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(row.locator(".note")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  // By keyboard: opening the session reads the note, and the row is one line again.
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("textbox", { name: "Reply to session" })).toBeVisible();
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(row).toBeVisible();
  await expect(row.locator(".note")).toHaveCount(0);
  await expect(row).toHaveAccessibleName(/^steps:[^N]*$/);
});
