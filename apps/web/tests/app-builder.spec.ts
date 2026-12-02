import { expect, type Page } from "@playwright/test";
import { hostedTest as test } from "./isolated-host";

// App Builder comes with PiSpark. "New app" on Home and "Change" on an app open the conversation an
// app is built in, with the app itself running beside it: there is no draft and nothing to publish.
// Every change that loads is kept as a version when App Builder's turn ends. "Feed app" is an app.
const apps = (page: Page) => page.getByRole("navigation", { name: "Apps" });
const sessions = (page: Page) => page.getByRole("navigation", { name: "Sessions" });
const chip = (page: Page, state: string) => page.getByRole("button", { name: state, exact: true });
const feed = (page: Page) => page.getByRole("region", { name: "Feed app", exact: true });
const reply = (page: Page) =>
  page.getByRole("textbox", { name: "Ask anything", exact: true }).or(page.getByRole("textbox", { name: "Reply to session" }));
/** PiSpark's data folder, to change an app's files as App Builder would. */
async function dataFolder(page: Page) {
  const { data } = (await (await page.request.get("/api/host")).json()) as { data: string };
  const { readFile, writeFile, mkdir } = await import("node:fs/promises");
  const { join, dirname } = await import("node:path");
  return {
    edit: async (file: string, change: (text: string) => string) =>
      writeFile(join(data, file), change(await readFile(join(data, file), "utf8"))),
    put: async (file: string, text: string) => (
      await mkdir(dirname(join(data, file)), { recursive: true }),
      writeFile(join(data, file), text)
    ),
  };
}
const change = async (page: Page) => {
  await page.goto("/");
  await apps(page).getByRole("button", { name: "Actions for Feed app" }).click();
  await page.getByRole("menuitem", { name: "Change" }).click();
  await expect(page).toHaveURL(/#\/s\/[0-9a-f-]+\/view\/preview$/);
};
/** A turn of App Builder ends: what changed is kept as a version, when it loads. */
const finishTurn = async (page: Page) => {
  await reply(page).fill("done");
  await reply(page).press("Enter");
};
/** A menu in the preview, opened from More. A session that comes back on screen draws its view once more a moment later, which closes a menu opened before that. */
const versionsOf = async (page: Page) => {
  await expect(async () => {
    if (!(await page.getByRole("menuitem", { name: "Versions" }).isVisible()))
      await page.getByRole("button", { name: "More", exact: true }).click();
    await expect(page.getByRole("menuitem")).toHaveText(["Reload", "Versions"], { timeout: 1000 });
    await page.getByRole("menuitem", { name: "Versions" }).click({ timeout: 1000 });
  }).toPass();
};

test("a new app is named in place on Home, built in its own folder beside the conversation, and is on Home once it has a page", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  const tile = apps(page).getByRole("button", { name: "New app" });
  await tile.focus();
  await page.keyboard.press("Enter");
  // One field where the tile was: no dialog. Escape gives it up and focus goes back.
  const name = apps(page).getByRole("textbox", { name: "Name your app" });
  await expect(name).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(apps(page).getByRole("button", { name: "Create" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(tile).toBeFocused();

  await tile.click();
  await name.fill("Reading list");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/s\/[0-9a-f-]+\/view\/preview$/);
  // The conversation, named after the app, and the app beside it: nothing to show yet, and nothing to publish.
  await expect(reply(page)).toBeVisible();
  await expect(sessions(page).getByRole("link", { name: /Reading list/ })).toBeVisible();
  await expect(page.getByText("Nothing to show yet")).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish" })).toHaveCount(0);
  // Where it is is a chip. It opens what the app runs on, over the page; Escape closes it and focus returns.
  await chip(page, "New").focus();
  await page.keyboard.press("Enter");
  const about = page.getByRole("dialog", { name: "About Reading list" });
  await expect(about).toContainText("Nothing is kept yet.");
  await expect(about).toContainText("A message it sends is sent.");
  await page.keyboard.press("Escape");
  await expect(about).toBeHidden();
  await expect(chip(page, "New")).toBeFocused();
  // Until it has a page, it is no app on Home.
  await page.goto("/");
  await expect(apps(page).getByRole("link")).toHaveText([/Feed app/, /Log app/]);

  // App Builder builds it: it is on Home at once, with no reload, and the turn's end keeps it as version 1.
  const files = await dataFolder(page);
  await files.put(
    "agents/reading-list/extensions/app/index.ts",
    `export default function (pi) {
  pi.on("session_start", () =>
    pi.events.emit("pispark:view", { point: "session.view", key: "list", title: "To read", component: new URL("./List.svelte", import.meta.url) }),
  );
}
`,
  );
  await files.put("agents/reading-list/extensions/app/List.svelte", "<h2>Nothing to read yet</h2>");
  await files.put(
    "agents/reading-list/agent.json",
    JSON.stringify({ name: "Reading list", home: "list", resources: { extensions: ["local:app"] } }),
  );
  await expect(apps(page).getByRole("link")).toHaveText([/Feed app/, /Log app/, /Reading list/], { timeout: 20_000 });
  await sessions(page)
    .getByRole("link", { name: /Reading list/ })
    .click();
  await page.getByRole("list", { name: "Views" }).getByRole("link", { name: "Preview", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Reading list", exact: true }).getByRole("heading", { name: "Nothing to read yet" }),
  ).toBeVisible({
    timeout: 20_000,
  });
  await finishTurn(page);
  await expect(chip(page, "Version 1")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("link", { name: "Open app" })).toHaveAttribute("href", "#/app/reading-list");
  expect(errors).toEqual([]);
});

test("an app is changed in place: what changed shows at once, is kept when the turn ends, and an earlier version is one step away", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await change(page);
  const files = await dataFolder(page);
  // The app itself runs beside the conversation, at the version it was before App Builder.
  await expect(feed(page).getByRole("heading", { name: "Today's stories" })).toBeVisible();
  await expect(reply(page)).toBeVisible();
  await expect(chip(page, "Version 1")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open app" })).toHaveAttribute("href", "#/app/feed-app");

  // Phone size is a phone's width; Desktop lays the app out as on a laptop, shown smaller to fit.
  const box = () => feed(page).evaluate((node) => Math.round(node.getBoundingClientRect().width));
  await expect(page.getByText(/^Shown at \d+%$/)).toBeVisible();
  await expect(feed(page).getByRole("navigation", { name: "Feed app pages" })).toBeVisible();
  await page.getByRole("radiogroup", { name: "Preview size" }).getByText("Phone").click();
  await expect.poll(box).toBeLessThanOrEqual(390);
  await expect(page.getByText(/^Shown at/)).toHaveCount(0);
  await page.getByRole("radiogroup", { name: "Preview size" }).getByText("Desktop").click();

  // A change shows by itself, beside the conversation and on Home alike: it is the app.
  await files.edit("agents/feed-app/extensions/app/Today.svelte", (text) => text.replace("Today's stories", "Today's top stories"));
  await expect(feed(page).getByRole("heading", { name: "Today's top stories" })).toBeVisible({ timeout: 20_000 });
  await expect(chip(page, "Changed")).toBeVisible();
  await finishTurn(page);
  await expect(chip(page, "Version 2")).toBeVisible({ timeout: 20_000 });
  const builder = page.url();
  await page.getByRole("link", { name: "Open app" }).click();
  await expect(page.getByRole("heading", { name: "Today's top stories" })).toBeVisible({ timeout: 20_000 });

  // Versions are a step in from More; going back is one more step, and leaves the data alone.
  await page.goto(builder);
  await expect(feed(page).getByRole("heading", { name: "Today's top stories" })).toBeVisible({ timeout: 20_000 });
  await versionsOf(page);
  const versions = page.getByRole("dialog", { name: "Versions of Feed app" });
  await expect(versions.getByRole("listitem")).toHaveText([/Version 2.*Now/, /Version 1.*As it was before App Builder.*Go back/]);
  await versions.getByRole("listitem").filter({ hasText: "Version 1" }).getByRole("button", { name: "Go back" }).click();
  const back = page.getByRole("dialog", { name: "Go back to version 1" });
  await expect(back).toContainText("The data stays as it is now");
  await back.getByRole("button", { name: "Go back to version 1" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Feed app is back at version 1." })).toBeVisible();
  await expect(chip(page, "Version 1")).toBeVisible();
  await expect(feed(page).getByRole("heading", { name: "Today's stories" })).toBeVisible({ timeout: 20_000 });
  await page.goto("/#/app/feed-app");
  await expect(page.getByRole("heading", { name: "Today's stories" })).toBeVisible({ timeout: 20_000 });
  expect(errors).toEqual([]);
});

test("an app that does not load says why, where you see it; App Builder can be asked to fix it", async ({ page }) => {
  await change(page);
  const files = await dataFolder(page);
  await expect(feed(page).getByRole("heading", { name: "Today's stories" })).toBeVisible();
  // Code that does not load.
  await files.put("agents/feed-app/extensions/broken/index.ts", "items.push(1);\nexport default function () {}\n");
  await files.edit("agents/feed-app/agent.json", (text) => text.replace('"local:app"', '"local:app", "local:broken"'));
  const alert = page.getByRole("alert").filter({ hasText: "Feed app did not load" });
  await expect(alert).toBeVisible({ timeout: 20_000 });
  await expect(alert).toContainText("extensions/broken/index.ts: items is not defined");
  await expect(alert).toContainText("It shows the same on Home until it loads again.");
  await alert.getByRole("button", { name: "Ask App Builder to fix it" }).click();
  await expect(page.getByText("The app does not load. Find out why and fix it.")).toBeVisible();
  // The code is put right: the app comes back by itself.
  await files.edit("agents/feed-app/agent.json", (text) => text.replace(', "local:broken"', ""));
  await expect(feed(page).getByRole("heading", { name: "Today's stories" })).toBeVisible({ timeout: 20_000 });
  await expect(alert).toHaveCount(0);
});

test("on a phone the preview is a screen of its own, and what it opens comes from the bottom", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/app/feed-app/info");
  await page.getByRole("button", { name: "Change", exact: true }).click();
  // On a phone the conversation opens first, with its reply box: the person says what to change. The preview is in Details.
  await expect(page).toHaveURL(/#\/s\/[0-9a-f-]+$/);
  await expect(reply(page)).toBeVisible();
  await page.locator("[data-details-toggle]").click();
  await page.getByRole("list", { name: "Views" }).getByRole("link", { name: "Preview", exact: true }).click();
  await expect(page).toHaveURL(/#\/s\/[0-9a-f-]+\/view\/preview$/);
  await expect(feed(page).getByRole("heading", { name: "Today's stories" })).toBeVisible();
  // The phone is the phone size: no size to choose, and the app fills the screen.
  await expect(page.getByRole("radiogroup", { name: "Preview size" })).toHaveCount(0);
  expect(await feed(page).evaluate((node) => Math.round(node.getBoundingClientRect().width))).toBe(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole("button", { name: "More", exact: true }).click();
  const menu = page.getByRole("dialog", { name: "Feed app" });
  await expect(menu.getByRole("menuitem")).toHaveText(["Reload", "Versions"]);
  // A sheet: the screen's width, at its foot.
  await expect
    .poll(() =>
      menu.evaluate((node) => {
        const at = node.getBoundingClientRect();
        return { left: Math.round(at.left), width: Math.round(at.width), bottom: Math.round(at.bottom) };
      }),
    )
    .toEqual({ left: 0, width: 390, bottom: 844 });
  await menu.getByRole("menuitem", { name: "Versions" }).click();
  const versions = page.getByRole("dialog", { name: "Versions of Feed app" });
  await expect(versions.getByRole("listitem")).toHaveText([/Version 1.*As it was before App Builder.*Now/]);
});
