import { expect, type Page } from "@playwright/test";
import { hostedTest as test } from "./isolated-host";

// App Builder comes with PiSpark. "New app" on Home and "Change" on an app open the conversation an
// app is built in, with its draft running beside it. "Feed app" is an app, and the agent
// "feed-draft" is a draft of it that was already being worked on.
const apps = (page: Page) => page.getByRole("navigation", { name: "Apps" });
const sessions = (page: Page) => page.getByRole("navigation", { name: "Sessions" });
const chip = (page: Page, state: "Draft" | "Published") => page.getByRole("button", { name: state, exact: true });
const publish = (page: Page) => page.getByRole("button", { name: "Publish", exact: true });
const draft = (page: Page) => page.getByRole("region", { name: "Feed app", exact: true });
/** PiSpark's data folder, to change a draft's files as App Builder would. */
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

test("a new app is named in place on Home, and opens the conversation it is built in with its draft beside it", async ({ page }) => {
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
  // The conversation, named after the app, and the draft beside it: nothing to show yet.
  await expect(
    page.getByRole("textbox", { name: "Ask anything", exact: true }).or(page.getByRole("textbox", { name: "Reply to session" })),
  ).toBeVisible();
  await expect(sessions(page).getByRole("link", { name: /Reading list/ })).toBeVisible();
  await expect(page.getByText("Nothing to show yet")).toBeVisible();
  await expect(publish(page)).toBeDisabled();
  // The state is a chip. It opens what the draft runs on, over the page; Escape closes it and focus returns.
  await chip(page, "Draft").focus();
  await page.keyboard.press("Enter");
  const about = page.getByRole("dialog", { name: "About this draft" });
  await expect(about).toContainText("Not on Home yet. Publish puts it there.");
  await expect(about).toContainText("A message this draft sends is sent.");
  await page.keyboard.press("Escape");
  await expect(about).toBeHidden();
  await expect(chip(page, "Draft")).toBeFocused();
  // A draft is not an app on Home.
  await page.goto("/");
  await expect(apps(page).getByRole("link")).toHaveText([/Feed app/, /Log app/]);
  // App Builder builds it, and the person publishes: it is on Home at once, with no reload.
  const files = await dataFolder(page);
  await files.put(
    "agents/reading-list-draft/extensions/app/index.ts",
    `export default function (pi) {
  pi.on("session_start", () =>
    pi.events.emit("pispark:view", { point: "session.view", key: "list", title: "To read", component: new URL("./List.svelte", import.meta.url) }),
  );
}
`,
  );
  await files.put("agents/reading-list-draft/extensions/app/List.svelte", "<h2>Nothing to read yet</h2>");
  await files.put(
    "agents/reading-list-draft/agent.json",
    JSON.stringify({ name: "Reading list", home: "list", resources: { extensions: ["local:app"] }, draft: "reading-list" }),
  );
  await sessions(page)
    .getByRole("link", { name: /Reading list/ })
    .click();
  await page.getByRole("list", { name: "Views" }).getByRole("link", { name: "Preview", exact: true }).click();
  await expect(
    page.getByRole("region", { name: "Reading list", exact: true }).getByRole("heading", { name: "Nothing to read yet" }),
  ).toBeVisible({
    timeout: 20_000,
  });
  await publish(page).click();
  await page.getByRole("dialog", { name: "Publish Reading list" }).getByRole("button", { name: "Publish" }).click();
  await expect(chip(page, "Published")).toBeVisible();
  await page.getByRole("link", { name: "New session" }).click();
  await expect(apps(page).getByRole("link")).toHaveText([/Feed app/, /Log app/, /Reading list/]);
  expect(errors).toEqual([]);
});

test("an app is changed in a draft: published as the next version, and an earlier version is one step away", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await change(page);
  const files = await dataFolder(page);
  // The draft runs beside the conversation, as the app it is.
  await expect(draft(page).getByRole("heading", { name: "Today's stories" })).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Ask anything", exact: true }).or(page.getByRole("textbox", { name: "Reply to session" })),
  ).toBeVisible();
  await expect(chip(page, "Draft")).toBeVisible();

  // Phone size is a phone's width; Desktop lays the app out as on a laptop, shown smaller to fit.
  const box = () => draft(page).evaluate((node) => Math.round(node.getBoundingClientRect().width));
  await expect(page.getByText(/^Shown at \d+%$/)).toBeVisible();
  await expect(draft(page).getByRole("navigation", { name: "Feed app pages" })).toBeVisible();
  await page.getByRole("radiogroup", { name: "Preview size" }).getByText("Phone").click();
  await expect.poll(box).toBeLessThanOrEqual(390);
  await expect(page.getByText(/^Shown at/)).toHaveCount(0);
  await page.getByRole("radiogroup", { name: "Preview size" }).getByText("Desktop").click();

  // Publish hangs from its button and says what happens. Nothing moves the app.
  const top = await draft(page).evaluate((node) => node.getBoundingClientRect().top);
  await publish(page).click();
  const sheet = page.getByRole("dialog", { name: "Publish update to Feed app" });
  await expect(sheet).toContainText("Replaces version 1, which is kept.");
  expect(await draft(page).evaluate((node) => node.getBoundingClientRect().top)).toBe(top);
  await sheet.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Feed app is on Home, as version 2." })).toBeVisible();
  await expect(chip(page, "Published")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open app" })).toHaveAttribute("href", "#/app/feed-app");
  await expect(publish(page)).toHaveCount(0);

  // The draft changes: the preview shows it by itself, and it can be published again.
  await files.edit("agents/feed-draft/extensions/app/Today.svelte", (text) => text.replace("Today's stories", "Today's top stories"));
  await expect(draft(page).getByRole("heading", { name: "Today's top stories" })).toBeVisible({ timeout: 20_000 });
  await expect(chip(page, "Draft")).toBeVisible();
  await publish(page).click();
  await page.getByRole("dialog", { name: "Publish update to Feed app" }).getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("status").filter({ hasText: "as version 3." })).toBeVisible();
  const builder = page.url();
  await page.getByRole("link", { name: "Open app" }).click();
  await expect(page.getByRole("heading", { name: "Today's top stories" })).toBeVisible({ timeout: 20_000 });

  // Versions are a step in from More; going back is one more step, and the draft is left alone.
  await page.goto(builder);
  await expect(draft(page).getByRole("heading", { name: "Today's top stories" })).toBeVisible({ timeout: 20_000 });
  // A session that comes back on screen draws its view once more a moment later, which closes a menu opened before that.
  await expect(async () => {
    if (!(await page.getByRole("menuitem", { name: "Versions" }).isVisible()))
      await page.getByRole("button", { name: "More", exact: true }).click();
    await expect(page.getByRole("menuitem")).toHaveText(["Reload", "Versions"], { timeout: 1000 });
    await page.getByRole("menuitem", { name: "Versions" }).click({ timeout: 1000 });
  }).toPass();
  const versions = page.getByRole("dialog", { name: "Versions of Feed app" });
  await expect(versions.getByRole("listitem")).toHaveText([
    /Version 3.*Runs now/,
    /Version 2.*Roll back/,
    /Version 1.*As it was before App Builder.*Roll back/,
  ]);
  await versions.getByRole("listitem").filter({ hasText: "Version 1" }).getByRole("button", { name: "Roll back" }).click();
  const back = page.getByRole("dialog", { name: "Roll back to version 1" });
  await expect(back).toContainText("It runs on Home instead of version 3. Your draft is not touched.");
  await back.getByRole("button", { name: "Roll back to version 1" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Version 1 runs now. Your draft is as it was." })).toBeVisible();
  await expect(chip(page, "Draft")).toBeVisible();
  await expect(draft(page).getByRole("heading", { name: "Today's top stories" })).toBeVisible();
  await page.goto("/#/app/feed-app");
  await expect(page.getByRole("heading", { name: "Today's stories" })).toBeVisible({ timeout: 20_000 });
  expect(errors).toEqual([]);
});

test("a draft that does not load says why and is not published; App Builder can be asked to fix it", async ({ page }) => {
  await change(page);
  const files = await dataFolder(page);
  await expect(draft(page).getByRole("heading", { name: "Today's stories" })).toBeVisible();
  // App Builder writes code that does not load.
  await files.put("agents/feed-draft/extensions/broken/index.ts", "items.push(1);\nexport default function () {}\n");
  await files.edit("agents/feed-draft/agent.json", (text) => text.replace('"local:app"', '"local:app", "local:broken"'));
  const alert = page.getByRole("alert").filter({ hasText: "The draft did not load" });
  await expect(alert).toBeVisible({ timeout: 20_000 });
  await expect(alert).toContainText("extensions/broken/index.ts: items is not defined");
  await expect(alert).toContainText("Feed app on Home is not affected.");
  await expect(publish(page)).toBeDisabled();
  // The app on Home runs as before.
  await alert.getByRole("button", { name: "Ask App Builder to fix it" }).click();
  await expect(page.getByText("The draft does not load. Find out why and fix it.")).toBeVisible();
  // The code is put right: the draft comes back by itself.
  await files.edit("agents/feed-draft/agent.json", (text) => text.replace(', "local:broken"', ""));
  await expect(draft(page).getByRole("heading", { name: "Today's stories" })).toBeVisible({ timeout: 20_000 });
  await expect(alert).toHaveCount(0);
  await expect(publish(page)).toBeEnabled();
});

test("on a phone the preview is a screen of its own, and what it opens comes from the bottom", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/app/feed-app/info");
  await page.getByRole("button", { name: "Change", exact: true }).click();
  // On a phone the conversation opens first, with its reply box: the person says what to change. The preview is in Details.
  await expect(page).toHaveURL(/#\/s\/[0-9a-f-]+$/);
  await expect(
    page.getByRole("textbox", { name: "Ask anything", exact: true }).or(page.getByRole("textbox", { name: "Reply to session" })),
  ).toBeVisible();
  await page.locator("[data-details-toggle]").click();
  await page.getByRole("list", { name: "Views" }).getByRole("link", { name: "Preview", exact: true }).click();
  await expect(page).toHaveURL(/#\/s\/[0-9a-f-]+\/view\/preview$/);
  await expect(draft(page).getByRole("heading", { name: "Today's stories" })).toBeVisible();
  // The phone is the phone size: no size to choose, and the app fills the screen.
  await expect(page.getByRole("radiogroup", { name: "Preview size" })).toHaveCount(0);
  expect(await draft(page).evaluate((node) => Math.round(node.getBoundingClientRect().width))).toBe(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole("button", { name: "More", exact: true }).click();
  const menu = page.getByRole("dialog", { name: "Feed app" });
  await expect(menu.getByRole("menuitem")).toHaveText(["Reload", "Versions", "Discard draft"]);
  // A sheet: the screen's width, at its foot.
  await expect
    .poll(() =>
      menu.evaluate((node) => {
        const at = node.getBoundingClientRect();
        return { left: Math.round(at.left), width: Math.round(at.width), bottom: Math.round(at.bottom) };
      }),
    )
    .toEqual({ left: 0, width: 390, bottom: 844 });
  await menu.getByRole("menuitem", { name: "Discard draft" }).click();
  const discard = page.getByRole("dialog", { name: "Discard this draft?" });
  await expect(discard).toContainText("Feed app on Home stays as it is.");
  await discard.getByRole("button", { name: "Discard draft" }).click();
  await expect(page.getByRole("status").filter({ hasText: "The draft is discarded. Feed app on Home is as it was." })).toBeVisible();
  await expect(chip(page, "Published")).toBeVisible();
});
