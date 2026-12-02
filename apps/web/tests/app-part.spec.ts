import { expect, type Page } from "@playwright/test";
import { hostedTest as test } from "./isolated-host";

// "Feed app" is an app, and the "Preview bench" agent's view shows it beside its conversation with
// `<host.App />` (apps/server/test/fixtures/bench-extension), as something that builds apps would.
const sessions = (page: Page) => page.getByRole("navigation", { name: "Sessions" });

test("a view shows an app in a box: its pages, its question and its size are the box's, on the page's one connection", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByRole("button", { name: "Agent: Default" }).click();
  await page.getByRole("option", { name: "Preview bench", exact: true }).click();
  const ask = page.getByRole("textbox", { name: "Ask anything", exact: true });
  await ask.fill("hello");
  await ask.press("Enter");
  await page.getByRole("list", { name: "Views" }).getByRole("link", { name: "Preview", exact: true }).click();
  const address = page.url();

  // The app shows as it is, beside the conversation it was opened from.
  const app = page.getByRole("region", { name: "Feed app", exact: true });
  await expect(app.getByRole("heading", { name: "Today's stories" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Reply to session" })).toBeVisible();
  const pages = app.getByRole("navigation", { name: "Feed app pages" });
  await expect(pages.getByRole("button")).toHaveText(["Today", "Saved", "Steps"]);
  await expect(pages.getByRole("button", { name: "Today" })).toHaveAttribute("aria-current", "page");

  // Its pages change in the box, by keyboard too; the address stays the session's.
  await pages.getByRole("button", { name: "Saved" }).focus();
  await page.keyboard.press("Enter");
  await expect(app.getByRole("heading", { name: "Saved for later" })).toBeVisible();
  await expect(app.getByRole("heading", { name: "Today's stories" })).toHaveCount(0);
  await expect(pages.getByRole("button", { name: "Saved" })).toHaveAttribute("aria-current", "page");
  expect(page.url()).toBe(address);
  await pages.getByRole("button", { name: "Today" }).click();

  // A question the app's own code asks is answered in the box, and the app carries on.
  await app.getByRole("button", { name: "Refresh", exact: true }).click();
  const question = app.getByRole("group", { name: "Refresh now?" });
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Yes" }).click();
  await expect(app.locator("[data-refreshed]")).toHaveText("Refreshed 1 time");

  // Wide, its pages are in its bar. At a phone's width they are a bar at the bottom, as on a phone.
  const bar = async () => (await pages.boundingBox())!;
  const frame = async () => (await app.boundingBox())!;
  if ((await frame()).width > 640) expect((await bar()).y).toBeLessThan((await frame()).y + 60);
  await page.getByRole("checkbox", { name: "Phone size" }).check();
  await expect.poll(async () => Math.round((await frame()).width)).toBeLessThanOrEqual(390);
  await expect
    .poll(async () => Math.round((await bar()).y + (await bar()).height))
    .toBe(Math.round((await frame()).y + (await frame()).height));
  await expect(app.getByRole("heading", { name: "Today's stories" })).toBeVisible();

  // The app's own session is no row of its own.
  await expect(sessions(page).getByRole("link", { name: /Feed app/ })).toHaveCount(0);
  // One live connection for the page, whatever it shows.
  const live = await page.evaluate(
    () => performance.getEntriesByType("resource").filter((entry) => /\/api\/live$/.test(entry.name)).length,
  );
  expect(live).toBeLessThanOrEqual(1);
  expect(errors).toEqual([]);
});

test("an app's code that changes on disk shows in the box without anyone reloading", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Agent: Default" }).click();
  await page.getByRole("option", { name: "Preview bench", exact: true }).click();
  const ask = page.getByRole("textbox", { name: "Ask anything", exact: true });
  await ask.fill("hello");
  await ask.press("Enter");
  await page.getByRole("list", { name: "Views" }).getByRole("link", { name: "Preview", exact: true }).click();
  const app = page.getByRole("region", { name: "Feed app", exact: true });
  await expect(app.getByRole("heading", { name: "Today's stories" })).toBeVisible();
  // Its home page's component is rewritten, as App Builder or an editor would.
  const { data: home } = (await (await page.request.get("/api/host")).json()) as { data: string };
  const { readFile, writeFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const file = join(home, "agents", "feed-app", "extensions", "app", "Today.svelte");
  await writeFile(file, (await readFile(file, "utf8")).replace("Today's stories", "Stories for today"));
  await expect(app.getByRole("heading", { name: "Stories for today" })).toBeVisible({ timeout: 20_000 });
  // It is the app itself: on Home it shows the same.
  await page.goto("/#/app/feed-app");
  await expect(page.getByRole("heading", { name: "Stories for today" })).toBeVisible();
});
