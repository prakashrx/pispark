import { newSession } from "./ask";
import { expect, type Page } from "@playwright/test";
import { hostedTest } from "./isolated-host";
import { openAgent, openTab } from "./agent-journey";

// Each test gets its own data folder. "Feed app" is an app agent with two pages (Today, its home,
// and Saved) whose own code asks a question; "Log app" is an app with one page.
const fresh = hostedTest;

const apps = (page: Page) => page.getByRole("navigation", { name: "Apps" });
const sessions = (page: Page) => page.getByRole("navigation", { name: "Sessions" });
const pages = (page: Page) => page.getByRole("navigation", { name: "Feed app pages" });
const toggle = (page: Page, app = "Feed app") => apps(page).getByRole("button", { name: `Sessions of ${app}` });
const own = async (page: Page, agent: string) =>
  (
    (await (await page.request.get("/api/sessions")).json()) as { sessions: { id: string; app?: true; agent: { id: string } }[] }
  ).sessions.filter((session) => session.agent.id === agent);

fresh("an app opens as itself: its own address, its pages in its bar, and nothing of a session", async ({ page }) => {
  await page.goto("/");
  const app = apps(page).getByRole("link", { name: "Feed app", exact: true });
  await expect(app).toBeVisible();

  // By keyboard. Its session is made without a message, and the app shows its home page.
  await app.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/app\/feed-app$/);
  await expect(page.getByRole("region", { name: "Today", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Today's stories" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Feed app", exact: true })).toHaveCount(1);
  await expect(page).toHaveTitle(/Feed app/);
  await expect(app).toHaveAttribute("aria-current", "page");
  // The frame is the app's: no reply box, no session name to rename, no Details.
  await expect(page.getByRole("textbox", { name: "Reply to session" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Rename / })).toHaveCount(0);
  await expect(page.locator("[data-details-toggle]")).toHaveCount(0);
  // Its own session is the app: it is not listed as a session, under the app or among the sessions.
  await expect(toggle(page)).toHaveCount(0);
  await expect(sessions(page)).toContainText("No sessions yet.");

  // Its pages are the views its extension offers, the home view first. Each has an address.
  await expect(pages(page).getByRole("link")).toHaveText(["Today", "Saved"]);
  await expect(pages(page).getByRole("link", { name: "Today" })).toHaveAttribute("aria-current", "page");
  const saved = pages(page).getByRole("link", { name: "Saved" });
  await saved.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/app\/feed-app\/view\/saved$/);
  await expect(page.getByRole("heading", { name: "Saved for later" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Today", exact: true })).toHaveCount(0);
  await expect(saved).toHaveAttribute("aria-current", "page");
  // A page is not another screen: focus stays on the link that was followed.
  await expect(saved).toBeFocused();
  // A reload and Back land on the same page of the same app.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Saved for later" })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Today's stories" })).toBeVisible();

  // Opening the app while it is open leaves it open, and another tab opens the same session: an app has one.
  await app.click();
  await expect(page.getByRole("heading", { name: "Today's stories" })).toBeVisible();
  const other = await page.context().newPage();
  await other.goto("/#/app/feed-app");
  await expect(other.getByRole("heading", { name: "Today's stories" })).toBeVisible();
  const made = await own(page, "feed-app");
  expect(made).toHaveLength(1);
  expect(made[0]!.app).toBe(true);
  await other.close();

  // An app with one page has no page bar, and an address that names no app says so.
  await page.goto("/#/app/log-app");
  await expect(page.getByRole("region", { name: "Log", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Log app pages" })).toHaveCount(0);
  await page.goto("/#/app/nothing-here");
  await expect(page.getByText("There is no app here")).toBeVisible();
});

fresh("a question the app's own code asks is docked in its frame; answered, the app carries on", async ({ page }) => {
  await page.goto("/#/app/feed-app");
  const today = page.getByRole("region", { name: "Today", exact: true });
  await expect(today.getByText("Refreshed 0 times")).toBeVisible();
  await today.getByRole("button", { name: "Refresh" }).click();
  // PiSpark's own question card, in the app's frame: the session it would wait in is not on screen.
  const question = page.getByRole("group", { name: "Refresh now?" });
  await expect(question).toBeVisible();
  await expect(today).toBeVisible();
  await question.getByRole("button", { name: "Yes" }).click();
  await expect(question).toHaveCount(0);
  await expect(today.getByText("Refreshed 1 time")).toBeVisible();
  // Asked again and skipped, nothing changes.
  await today.getByRole("button", { name: "Refresh" }).click();
  await expect(question).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(today.getByText("Refreshed 1 time")).toBeVisible();
});

fresh("on a phone an app has the whole screen, with Back to Home and its pages in a bar at the bottom", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/app/feed-app");
  await expect(page.getByRole("heading", { name: "Today's stories" })).toBeVisible();
  const bar = pages(page);
  await expect(bar.getByRole("link")).toHaveText(["Today", "Saved"]);
  const box = (await bar.boundingBox())!;
  expect(box.y).toBeGreaterThan(700);
  expect(box.width).toBeGreaterThan(380);
  // Each page link is a comfortable target.
  expect((await bar.getByRole("link", { name: "Saved" }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await bar.getByRole("link", { name: "Saved" }).click();
  await expect(page.getByRole("heading", { name: "Saved for later" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  // The question card fits above the page bar.
  await bar.getByRole("link", { name: "Today" }).click();
  await page.getByRole("region", { name: "Today", exact: true }).getByRole("button", { name: "Refresh" }).click();
  const question = page.getByRole("group", { name: "Refresh now?" });
  await expect(question).toBeVisible();
  expect((await question.boundingBox())!.y + (await question.boundingBox())!.height).toBeLessThanOrEqual((await bar.boundingBox())!.y + 1);
  await question.getByRole("button", { name: "No" }).click();
  // Back goes Home: the list of apps and sessions.
  await page.getByRole("link", { name: "Back" }).click();
  await expect(page).toHaveURL(/#\/$/);
  await expect(apps(page).getByRole("link", { name: "Feed app", exact: true })).toBeVisible();
});

fresh("a session started from Ask with an app's agent is a session, listed under the app by its title", async ({ page }) => {
  await page.goto("/");
  const ask = page.getByRole("textbox", { name: "Ask anything", exact: true });
  await ask.fill("an ordinary session");
  await ask.press("Enter");
  await expect(sessions(page).getByRole("link", { name: /an ordinary session/ })).toBeVisible();
  await expect(toggle(page, "Log app")).toHaveCount(0);

  await newSession(page);
  await page.getByRole("button", { name: "Agent: Default" }).click();
  await page.getByRole("option", { name: "Log app", exact: true }).click();
  await ask.fill("asked of the app");
  await ask.press("Enter");
  const row = apps(page).getByRole("link", { name: "asked of the app", exact: true });
  await expect(row).toBeVisible();
  await expect(row).toHaveAttribute("aria-current", "page");
  await expect(sessions(page).getByRole("link", { name: /asked of the app/ })).toHaveCount(0);
  // It is a conversation, with the app's view among its views; it is not the app.
  await expect(page.getByRole("textbox", { name: "Reply to session" })).toBeVisible();
  expect((await own(page, "log-app")).map((session) => session.app)).toEqual([undefined]);
});

fresh(
  "the editor makes an agent an app; with no view of that key, the app says it did not open and offers its session",
  async ({ page }) => {
    await page.goto("/#/agents");
    await openAgent(page, "Review");
    await openTab(page, "Settings");
    const settings = page.getByRole("tabpanel", { name: "Settings" });
    const key = settings.getByRole("textbox", { name: "Home view" });
    await expect(settings.getByRole("button", { name: "Save" })).toBeDisabled();
    await key.fill("not a key");
    await key.press("Enter");
    await expect(page.getByRole("alert").filter({ hasText: "That agent setting isn’t valid." })).toBeVisible();
    await key.fill("board");
    await key.press("Enter");
    await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();

    await page.goto("/");
    await apps(page).getByRole("link", { name: "Review", exact: true }).click();
    // Review has no extension that offers "board": nothing is made up. The frame says it is opening, then that it did not open.
    const failed = page.getByRole("alert").filter({ hasText: "Review did not open" });
    await expect(failed).toBeVisible({ timeout: 15_000 });
    await failed.getByRole("link", { name: "Open its session" }).click();
    // Its session is an ordinary session: the reason would be in its conversation.
    await expect(page).toHaveURL(/#\/s\//);
    await expect(page.getByRole("textbox", { name: "Reply to session" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Review", exact: true })).toBeVisible();
  },
);
