import { expect, type Page } from "@playwright/test";
import { hostedTest as test } from "./isolated-host";
import { openView } from "./panels";

// App Builder comes with PiSpark. "New app" on Apps and "Change" on an app open the conversation an
// app is built in, with the app itself running beside it: there is no draft and nothing to publish.
// A turn of App Builder that changed the app can be undone, once. "Feed app" is an app.
const apps = (page: Page) => page.getByRole("navigation", { name: "Apps" });
const sessions = (page: Page) => page.getByRole("navigation", { name: "Sessions" });
/** The conversations apps are being built in: on Apps, not among the sessions. */
const building = (page: Page) => page.getByRole("region", { name: "Being built" });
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
  await page.goto("/#/apps");
  await apps(page).getByRole("button", { name: "Actions for Feed app" }).click();
  await page.getByRole("menuitem", { name: "Change" }).click();
  await expect(page).toHaveURL(/#\/s\/[0-9a-f-]+\/view\/preview$/);
};
/** A turn of App Builder: `text` is what it is told (the test model reads `tool:` as a tool to call). */
const turn = async (page: Page, text = "done") => {
  await reply(page).fill(text);
  await reply(page).press("Enter");
};
test("a new app is named in place on Apps, built in its own folder beside the conversation, and is an app once it has a page", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/#/apps");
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
  await expect(sessions(page).getByRole("link", { name: /Reading list/ })).toHaveCount(0);
  await expect(page.getByText("Nothing to show yet")).toBeVisible();
  await expect(page.getByRole("button", { name: "Publish" })).toHaveCount(0);
  // Where it is is a chip. It opens what the app runs on, over the page; Escape closes it and focus returns.
  await chip(page, "New").focus();
  await page.keyboard.press("Enter");
  const about = page.getByRole("dialog", { name: "About Reading list" });
  await expect(about).toContainText("When it finishes a change, you can undo it");
  await expect(about).toContainText("A message it sends is sent.");
  await page.keyboard.press("Escape");
  await expect(about).toBeHidden();
  await expect(chip(page, "New")).toBeFocused();
  // Until it has a page, it is no app; its conversation is listed on Apps, under Being built.
  await page.goto("/#/apps");
  await expect(apps(page).getByRole("link")).toHaveText([/Feed app/, /Log app/]);
  await expect(building(page).getByRole("link", { name: /Reading list/ })).toBeVisible();

  // App Builder builds it: it is on Apps at once, with no reload.
  const files = await dataFolder(page);
  await files.put(
    "agents/reading-list/extensions/app/index.ts",
    `import { extension } from "@pispark/extension";
export default extension((pi, pispark) => {
  pi.on("session_start", () =>
    pispark.ui.place("session.view", { key: "list", title: "To read", component: new URL("./List.svelte", import.meta.url) }),
  );
});
`,
  );
  await files.put("agents/reading-list/extensions/app/List.svelte", "<h2>Nothing to read yet</h2>");
  await files.put(
    "agents/reading-list/agent.json",
    JSON.stringify({ name: "Reading list", home: "list", resources: { extensions: ["local:app"] } }),
  );
  await expect(apps(page).getByRole("link")).toHaveText([/Feed app/, /Log app/, /Reading list/], { timeout: 20_000 });
  await building(page)
    .getByRole("link", { name: /Reading list/ })
    .click();
  await openView(page, "Preview");
  await expect(
    page.getByRole("region", { name: "Reading list", exact: true }).getByRole("heading", { name: "Nothing to read yet" }),
  ).toBeVisible({
    timeout: 20_000,
  });
  await expect(chip(page, "Running")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("link", { name: "Open app" })).toHaveAttribute("href", "#/app/reading-list");
  expect(errors).toEqual([]);
});

test("App Builder isn't offered under New session; its own page leads to Apps, where apps are built", async ({ page }) => {
  await page.goto("/#/new");
  await page.getByRole("button", { name: /^Agent: / }).click();
  await expect(page.getByRole("option", { name: "Default", exact: true })).toBeVisible();
  await expect(page.getByRole("option", { name: "App Builder", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.goto("/#/agents/app-builder");
  const start = page.getByRole("link", { name: "New app" });
  await expect(start).toBeVisible();
  await expect(start.locator("xpath=..").getByRole("link", { name: "New session" })).toHaveCount(0);
  await start.click();
  await expect(apps(page).getByRole("button", { name: "New app" })).toBeVisible();
});

test("an app is changed in place: what changed shows at once, and a turn's change is undone in one click", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await change(page);
  // The app itself runs beside the conversation, as it is on Apps.
  await expect(feed(page).getByRole("heading", { name: "Today's stories" })).toBeVisible();
  await expect(reply(page)).toBeVisible();
  await expect(chip(page, "Running")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open app" })).toHaveAttribute("href", "#/app/feed-app");
  const undo = page.getByRole("button", { name: "Undo this change" });
  await expect(undo).toHaveCount(0);

  // Phone size is a phone's width; Desktop lays the app out as on a laptop, shown smaller to fit.
  const box = () => feed(page).evaluate((node) => Math.round(node.getBoundingClientRect().width));
  await expect(page.getByText(/^Shown at \d+%$/)).toBeVisible();
  await expect(feed(page).getByRole("navigation", { name: "Feed app pages" })).toBeVisible();
  await page.getByRole("radiogroup", { name: "Preview size" }).getByText("Phone").click();
  await expect.poll(box).toBeLessThanOrEqual(390);
  await expect(page.getByText(/^Shown at/)).toHaveCount(0);
  await page.getByRole("radiogroup", { name: "Preview size" }).getByText("Desktop").click();

  // App Builder's turn changes the app: it shows beside the conversation and on Apps alike, and Undo is over the reply box.
  await turn(
    page,
    `tool:bash:${JSON.stringify({ command: `sed -i "s/Today's stories/Today's top stories/" extensions/app/Today.svelte` })}`,
  );
  await expect(feed(page).getByRole("heading", { name: "Today's top stories" })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Feed app changed")).toBeVisible({ timeout: 20_000 });
  const builder = page.url();
  await page.getByRole("link", { name: "Open app" }).click();
  await expect(page.getByRole("heading", { name: "Today's top stories" })).toBeVisible({ timeout: 20_000 });

  // A turn that only talks leaves the change undoable.
  await page.goto(builder);
  await turn(page);
  await expect(page.getByText("local:done")).toBeVisible({ timeout: 20_000 });
  await expect(undo).toBeVisible({ timeout: 20_000 });
  // Undo: the app is as it was before the turn, by keyboard too, and there is nothing more to undo.
  await undo.press("Enter");
  await expect(feed(page).getByRole("heading", { name: "Today's stories" })).toBeVisible({ timeout: 20_000 });
  await expect(undo).toHaveCount(0);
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
  await expect(alert).toContainText("It shows the same on Apps until it loads again.");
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
  // On a phone the conversation opens first, with its reply box: the person says what to change. Views opens the preview.
  await expect(page).toHaveURL(/#\/s\/[0-9a-f-]+$/);
  await expect(reply(page)).toBeVisible();
  await page.locator("[data-views-toggle]").click();
  await expect(page).toHaveURL(/#\/s\/[0-9a-f-]+\/view\/preview$/);
  await expect(feed(page).getByRole("heading", { name: "Today's stories" })).toBeVisible();
  // The phone is the phone size: no size to choose, and the app fills the screen.
  await expect(page.getByRole("radiogroup", { name: "Preview size" })).toHaveCount(0);
  expect(await feed(page).evaluate((node) => Math.round(node.getBoundingClientRect().width))).toBe(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await chip(page, "Running").click();
  const about = page.getByRole("dialog", { name: "About Feed app" });
  // A sheet: the screen's width, at its foot.
  await expect
    .poll(() =>
      about.evaluate((node) => {
        const at = node.getBoundingClientRect();
        return { left: Math.round(at.left), width: Math.round(at.width), bottom: Math.round(at.bottom) };
      }),
    )
    .toEqual({ left: 0, width: 390, bottom: 844 });
});
