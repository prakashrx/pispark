import { expect, type Page } from "@playwright/test";
import { hostedTest } from "./isolated-host";

// Each test gets its own data folder. "Feed app" is an app agent with two pages (Today, its home,
// and Saved), a badge, a routine and a question its own code asks; "Log app" is an app with one page.
const fresh = hostedTest;

/** The apps, on their own screen (`#/apps`), opened from the Apps row above the sessions. */
const apps = (page: Page) => page.getByRole("navigation", { name: "Apps" });
const icon = (page: Page, name = "Feed app") => apps(page).getByRole("link", { name: new RegExp(`${name}`) });
const sessions = (page: Page) => page.getByRole("navigation", { name: "Sessions" });
const pages = (page: Page) => page.getByRole("navigation", { name: "Feed app pages" });
const menu = (page: Page, name = "Feed app") => page.getByRole("menu", { name: `Actions for ${name}` });
const own = async (page: Page, agent: string) =>
  (
    (await (await page.request.get("/api/sessions")).json()) as { sessions: { id: string; app?: true; agent: { id: string } }[] }
  ).sessions.filter((session) => session.agent.id === agent);

fresh(
  "apps are icons on their own screen, and an app opens as itself: its own address, its pages, and nothing of a session",
  async ({ page }) => {
    await page.goto("/");
    // New session is only for starting one: the apps are a row above the sessions, which opens their screen.
    await expect(page.getByRole("textbox", { name: "Ask anything", exact: true })).toBeVisible();
    await expect(apps(page)).toHaveCount(0);
    await page.getByRole("link", { name: "Apps", exact: true }).click();
    await expect(page).toHaveURL(/#\/apps$/);
    await expect(page).toHaveTitle(/Apps/);
    await expect(page.getByRole("link", { name: "Apps", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(apps(page).getByRole("link")).toHaveText([/Feed app/, /Log app/]);
    // An icon is the mark with the name and its line under it, not a card.
    const size = (await icon(page).boundingBox())!;
    expect(size.width).toBeLessThanOrEqual(180);
    expect(size.height).toBeLessThanOrEqual(140);

    // By keyboard. Its session is made without a message, and the app shows its home page.
    await icon(page).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#\/app\/feed-app$/);
    await expect(page.getByRole("region", { name: "Today", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Today's stories" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Feed app", exact: true })).toHaveCount(1);
    await expect(page).toHaveTitle(/Feed app/);
    // The screen is the app's: no PiSpark bar, no reply box, no session name to rename, no Details.
    await expect(page.getByRole("banner")).toHaveCount(0);
    await expect(page.getByRole("textbox", { name: "Reply to session" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Rename / })).toHaveCount(0);
    await expect(page.locator("[data-details-toggle]")).toHaveCount(0);
    // Its own session is the app: it is not listed as a session.
    await expect(sessions(page)).toContainText("No sessions yet.");

    // Its pages are the views its extension offers, the home view first. Each has an address.
    await expect(pages(page).getByRole("button")).toHaveText(["Today", "Saved", "Steps"]);
    await expect(pages(page).getByRole("button", { name: "Today" })).toHaveAttribute("aria-current", "page");
    const saved = pages(page).getByRole("button", { name: "Saved" });
    await saved.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#\/app\/feed-app\/view\/saved$/);
    await expect(page.getByRole("heading", { name: "Saved for later" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Today", exact: true })).toHaveCount(0);
    await expect(saved).toHaveAttribute("aria-current", "page");
    // A reload and Back land on the same page of the same app.
    await page.reload();
    await expect(page.getByRole("heading", { name: "Saved for later" })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Today's stories" })).toBeVisible();

    // Another tab opens the same session: an app has one.
    const other = await page.context().newPage();
    await other.goto("/#/app/feed-app");
    await expect(other.getByRole("heading", { name: "Today's stories" })).toBeVisible();
    const made = await own(page, "feed-app");
    expect(made).toHaveLength(1);
    expect(made[0]!.app).toBe(true);
    await other.close();

    // An app draws what it likes: this one has no pages to go between. An address that names no app says so.
    await page.goto("/#/app/log-app");
    await expect(page.getByRole("region", { name: "Log", exact: true })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Log app pages" })).toHaveCount(0);
    await page.goto("/#/app/nothing-here");
    await expect(page.getByText("There is no app here")).toBeVisible();
  },
);

fresh("a question the app's own code asks is docked in its frame; Apps says the app needs you, then what it noted", async ({ page }) => {
  await page.goto("/#/app/feed-app");
  const today = page.getByRole("region", { name: "Today", exact: true });
  await expect(today.getByText("Refreshed 0 times")).toBeVisible();
  await today.getByRole("button", { name: "Refresh" }).click();
  // PiSpark's own question card, in the app's frame: the session it would wait in is not on screen.
  const question = page.getByRole("group", { name: "Refresh now?" });
  await expect(question).toBeVisible();
  await expect(today).toBeVisible();

  // On Apps, elsewhere, the icon says the app needs you and why, in a mark and in words. A view's own badge is not the icon's.
  // The Apps row says so too, wherever the sidebar is.
  const home = await page.context().newPage();
  await home.goto("/#/apps");
  await expect(icon(home)).toHaveAccessibleName(/Needs you/);
  await expect(icon(home)).toContainText("Needs you: Refresh now?");
  await expect(icon(home).getByText("3", { exact: true })).toHaveCount(0);
  await expect(home.getByRole("link", { name: /^Apps/ })).toHaveAccessibleName(/Needs you/);

  await question.getByRole("button", { name: "Yes" }).click();
  await expect(question).toHaveCount(0);
  await expect(today.getByText("Refreshed 1 time")).toBeVisible();
  // Answered, its line is what the app last noted, under its name. The app was on screen, so the note is not new.
  await expect(icon(home)).toHaveAccessibleName("Feed app Refreshed 1 time");
  await expect(icon(home).getByText("Refreshed 1 time")).toBeVisible();
  await expect(home.getByRole("link", { name: "Apps", exact: true })).toBeVisible();
  await home.close();

  // Asked again and skipped, nothing changes.
  await today.getByRole("button", { name: "Refresh" }).click();
  await expect(question).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await expect(today.getByText("Refreshed 1 time")).toBeVisible();
});

fresh(
  "on a phone Apps is a screen of four across, opened from the list; an app has the whole screen, its pages at the bottom",
  async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    // The list has the Apps row, not the icons.
    await expect(apps(page)).toHaveCount(0);
    await page.getByRole("link", { name: "Apps", exact: true }).click();
    await expect(page).toHaveURL(/#\/apps$/);
    // Four across, each with its line read out.
    const first = (await icon(page).boundingBox())!;
    const second = (await icon(page, "Log app").boundingBox())!;
    expect(Math.abs(first.y - second.y)).toBeLessThan(2);
    expect(first.width).toBeGreaterThan(80);
    expect(first.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

    // The icon's menu is a sheet, opened as a long press does.
    await icon(page).dispatchEvent("contextmenu");
    await expect(menu(page)).toBeVisible();
    await expect(menu(page).getByRole("menuitem")).toHaveText(["Open", "Change", "App info", "Remove"]);
    expect((await menu(page).boundingBox())!.y).toBeGreaterThan(500);
    await menu(page).getByRole("menuitem", { name: "Open" }).click();

    await expect(page.getByRole("heading", { name: "Today's stories" })).toBeVisible();
    // The app has the whole screen and draws its own pages; PiSpark's one control is the way back, in the corner.
    await expect(page.getByRole("banner")).toHaveCount(0);
    const bar = pages(page);
    await expect(bar.getByRole("button")).toHaveText(["Today", "Saved", "Steps"]);
    const back = page.getByRole("link", { name: "Back to Apps" });
    const corner = (await back.boundingBox())!;
    expect(corner.x).toBeLessThan(16);
    expect(corner.y).toBeLessThan(16);
    expect(corner.height).toBeGreaterThanOrEqual(40);
    await bar.getByRole("button", { name: "Saved" }).click();
    await expect(page.getByRole("heading", { name: "Saved for later" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // A question the app's code asks comes up at its foot, on screen.
    await bar.getByRole("button", { name: "Today" }).click();
    await page.getByRole("region", { name: "Today", exact: true }).getByRole("button", { name: "Refresh" }).click();
    const question = page.getByRole("group", { name: "Refresh now?" });
    await expect(question).toBeVisible();
    const asked = (await question.boundingBox())!;
    expect(asked.y + asked.height).toBeLessThanOrEqual(844 + 1);
    await question.getByRole("button", { name: "No" }).click();
    // Back goes to Apps.
    await back.click();
    await expect(page).toHaveURL(/#\/apps$/);
    await expect(icon(page)).toBeVisible();
    // App info reads on a phone without scrolling sideways.
    await page.goto("/#/app/feed-app/info");
    await expect(page.getByRole("heading", { level: 2, name: "Feed app", exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  },
);

fresh(
  "what you do to an app is on its icon's menu and in App info: when it runs, what it started, its data, and removing it",
  async ({ page }) => {
    // The app's agent offers a routine, as an agent's own file would.
    const target = { agent: "feed-app" };
    const agent = await (await page.request.post("/api/agents/read", { data: { target } })).json();
    const offered = { id: "morning", name: "Morning brief", cron: "0 7 * * *", prompt: "Reply with exactly: Brief ready." };
    const saved = await page.request.post("/api/agents/save", {
      data: { target, expectedRevision: agent.revision, definition: { ...agent.definition, routines: [offered] } },
    });
    expect(saved.ok()).toBe(true);

    await page.goto("/#/apps");
    // The keyboard's menu key opens the icon's menu; Escape closes it and focus stays with the icon.
    await icon(page).focus();
    await page.keyboard.press("Shift+F10");
    await expect(menu(page).getByRole("menuitem")).toHaveText(["Open", "Change", "App info", "Remove"]);
    await expect(menu(page).getByRole("menuitem", { name: "Open" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu(page)).toHaveCount(0);
    const more = apps(page).getByRole("button", { name: "Actions for Feed app" });
    await expect(more).toBeFocused();
    // A right-click opens the same menu, and so does the button that shows when the icon is pointed at.
    await icon(page).click({ button: "right" });
    await expect(menu(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await icon(page).hover();
    await more.click();
    await menu(page).getByRole("menuitem", { name: "App info" }).click();

    // App info, outside the app. It has not been opened yet: nothing runs for this page.
    await expect(page).toHaveURL(/#\/app\/feed-app\/info$/);
    await expect(page.getByRole("heading", { level: 1, name: "App info" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Feed app", exact: true })).toBeVisible();
    const card = (name: string) => page.getByRole("region", { name, exact: true });
    await expect(card("About")).toContainText("Its session is made when the app is first opened.");
    await expect(card("About")).toContainText("Nothing in its folder yet");
    await expect(card("About")).toContainText(/apps[\\/]feed-app/);
    expect(await own(page, "feed-app")).toHaveLength(0);
    // Its routine, in Schedules with its switch: off until switched on. Its line unfolds Run now.
    const routine = card("Schedules").getByRole("switch", { name: "Run Morning brief" });
    await expect(routine).not.toBeChecked();
    await routine.check();
    await expect(card("Schedules")).toContainText(/Next /);
    await card("Schedules")
      .getByRole("button", { name: /^Morning brief/ })
      .click();
    await card("Schedules").getByRole("button", { name: "Run now" }).click();
    // What it ran is among its sessions, and opens as the session it is.
    const run = card("Its sessions").getByRole("link", { name: /Morning brief/ });
    await expect(run).toBeVisible();

    // Open, then back: its session and its agent are one step away.
    await page.getByRole("link", { name: "Open", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Today's stories" })).toBeVisible();
    await page.goBack();
    await card("About").getByRole("link", { name: "Its session" }).click();
    await expect(page).toHaveURL(/#\/s\//);
    await expect(page.getByRole("textbox", { name: "Reply to session" })).toBeVisible();
    await page.goBack();
    await card("About").getByRole("link", { name: "Its agent" }).click();
    await expect(page).toHaveURL(/#\/agents\/feed-app$/);
    // An app is opened, not talked to: its agent's page opens the app, and the agent is not offered for a new session.
    await expect(page.getByRole("link", { name: "Open app" })).toBeVisible();
    await expect(page.getByRole("link", { name: "New session" }).and(page.locator("[data-variant=primary]"))).toHaveCount(0);
    await page.goto("/#/agents");
    await expect(page.getByRole("main").getByRole("link", { name: /^Review/ })).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: /^Feed app/ })).toHaveCount(0);
    await page.goto("/");
    await page.getByRole("button", { name: "Agent: Default" }).click();
    await expect(page.getByRole("option", { name: "Review", exact: true })).toBeVisible();
    await expect(page.getByRole("option", { name: "Feed app", exact: true })).toHaveCount(0);
    await page.keyboard.press("Escape");

    // Remove: the app leaves Apps and stops running on its own. Nothing is deleted, and Undo puts it back as it was.
    await page.goto("/#/app/feed-app/info");
    await page.getByRole("button", { name: "Remove from Apps" }).click();
    const confirm = page.getByRole("dialog", { name: "Remove Feed app from Apps?" });
    await expect(confirm).toContainText("stops running on its own");
    await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
    await confirm.getByRole("button", { name: "Remove from Apps" }).click();
    await expect(page).toHaveURL(/#\/apps$/);
    await expect(icon(page)).toHaveCount(0);
    await expect(icon(page, "Log app")).toBeVisible();
    const routines = async () =>
      ((await (await page.request.get("/api/routines")).json()) as { routines: { agent: { id: string }; on: boolean }[] }).routines.filter(
        (each) => each.agent.id === "feed-app",
      );
    expect((await routines()).map((each) => each.on)).toEqual([false]);
    expect((await own(page, "feed-app")).map((session) => session.app)).not.toContain(true);
    const toast = page.getByRole("status").filter({ hasText: "Removed Feed app from Apps" });
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(icon(page)).toBeVisible();
    await expect.poll(async () => (await routines()).map((each) => each.on)).toEqual([true]);
    await expect.poll(async () => (await own(page, "feed-app")).filter((session) => session.app).length).toBe(1);
  },
);

fresh("removing an app and its Undo are each one save: the app and its routines change together or not at all", async ({ page }) => {
  // Two routines, both on.
  const target = { agent: "feed-app" };
  const agent = await (await page.request.post("/api/agents/read", { data: { target } })).json();
  const routines = ["morning", "evening"].map((id) => ({ id, name: id, cron: "0 7 * * *", prompt: "Reply with exactly: ready." }));
  const definition = { ...agent.definition, routines, on: ["routine:morning", "routine:evening"] };
  const saved = await page.request.post("/api/agents/save", { data: { target, expectedRevision: agent.revision, definition } });
  expect(saved.ok()).toBe(true);
  const running = async () => {
    const list = (await (await page.request.get("/api/routines")).json()) as { routines: { agent: { id: string }; on: boolean }[] };
    return list.routines.filter((each) => each.agent.id === "feed-app").map((each) => each.on);
  };
  const remove = async () => {
    await page.getByRole("button", { name: "Remove from Apps" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Remove from Apps" }).click();
  };
  const said = (text: string) => page.getByRole("status").filter({ hasText: text });

  // The save fails: it says so, and nothing changed.
  await page.goto("/#/app/feed-app/info");
  await page.route("**/api/agents/save", (route) => route.fulfill({ status: 500, json: { error: "storage" } }));
  await remove();
  await expect(said("Feed app could not be removed")).toBeVisible();
  await expect(page).toHaveURL(/#\/app\/feed-app\/info$/);
  expect(await running()).toEqual([true, true]);
  await page.unroute("**/api/agents/save");

  // The save works and reading the lists again fails: it is removed, with its Undo.
  let failed = 0;
  await page.route("**/api/sessions", (route) => {
    failed++;
    return route.fulfill({ status: 500, json: { error: "storage" } });
  });
  await remove();
  await expect(said("Removed Feed app from Apps")).toBeVisible();
  await expect(page).toHaveURL(/#\/apps$/);
  await expect(icon(page)).toHaveCount(0);
  expect(failed).toBeGreaterThan(0);
  expect(await running()).toEqual([false, false]);

  // Undo, the lists still failing: the app is back with its routine on, and nothing says otherwise.
  const before = failed;
  await said("Removed Feed app from Apps").getByRole("button", { name: "Undo" }).click();
  await expect(icon(page)).toBeVisible();
  expect(await running()).toEqual([true, true]);
  await expect.poll(() => failed).toBeGreaterThan(before);
  await expect(said("could not be put back")).toHaveCount(0);
});

fresh(
  "an agent with a home view is an app on Apps; with no view of that key it says it did not open and offers its session",
  async ({ page }) => {
    // App Builder makes an agent an app by naming its home view in agent.json.
    const target = { agent: "review" };
    const agent = await (await page.request.post("/api/agents/read", { data: { target } })).json();
    const bad = await page.request.post("/api/agents/save", {
      data: { target, expectedRevision: agent.revision, definition: { ...agent.definition, home: "not a key" } },
    });
    expect(bad.ok()).toBe(false);
    const saved = await page.request.post("/api/agents/save", {
      data: { target, expectedRevision: agent.revision, definition: { ...agent.definition, home: "board" } },
    });
    expect(saved.ok()).toBe(true);

    await page.goto("/#/apps");
    await icon(page, "Review").click();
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

fresh(
  "an app places PiSpark's own conversation for a session it started: one reply box, Open, and Back to the app's page",
  async ({ page }) => {
    // A session the app opened outlives the part of its screen that first drew it: nothing it shows may go stale.
    const stale: string[] = [];
    page.on("console", (message) => message.text().includes("derived_inert") && stale.push(message.text()));
    await page.goto("/#/app/feed-app/view/steps");
    const steps = page.getByRole("region", { name: "Steps", exact: true });
    await steps.getByRole("button", { name: "Start the steps" }).click();
    await expect(steps.getByRole("list", { name: "Steps" }).getByRole("button")).toHaveText(["Draft", "Review"]);

    // The conversation is PiSpark's own, for the session the app's component named: what it was asked, and its reply.
    const draft = page.getByRole("region", { name: "Conversation: Draft" });
    await expect(draft.getByText("Say what the draft says.", { exact: true })).toBeVisible();
    // Who asked it is the app, by its name: its hidden session is not something a person knows.
    await expect(draft.getByRole("button", { name: "Feed app", exact: true })).toBeVisible();
    await expect(draft.getByText("local:Say what the draft says.")).toBeVisible({ timeout: 20_000 });
    // It scrolls inside the box the app gave it, not the page.
    const box = (await draft.boundingBox())!;
    expect(box.height).toBeLessThanOrEqual(page.viewportSize()!.height);
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);

    // Its reply box is PiSpark's too: a message goes to that session, and its reply shows there.
    const reply = draft.getByRole("textbox", { name: "Reply to session" });
    await expect(draft.getByRole("button", { name: "Send message" })).not.toHaveAttribute("aria-disabled", "true", { timeout: 20_000 });
    await reply.fill("and the summary?");
    await reply.press("Enter");
    await expect(draft.getByText("local:and the summary?")).toBeVisible({ timeout: 20_000 });

    // Two conversations on one screen: the first has the reply box, the other says "Open to reply".
    await steps.getByRole("checkbox", { name: "Show both" }).check();
    const review = page.getByRole("region", { name: "Conversation: Review" });
    await expect(review.getByText("local:Say what the review says.")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("textbox", { name: "Reply to session" })).toHaveCount(1);
    await expect(review.getByRole("link", { name: "Open to reply" })).toBeVisible();
    await steps.getByRole("checkbox", { name: "Show both" }).uncheck();

    // Open goes to the session's own screen. From there the way back is the app, on the page it was.
    await steps.getByRole("button", { name: "Open Draft" }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#\/s\//);
    await expect(page.getByRole("heading", { level: 1, name: "Draft", exact: true })).toBeVisible();
    await expect(page.getByText("local:and the summary?")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Reply to session" })).toHaveCount(1);
    await page.getByRole("link", { name: "Feed app", exact: true }).click();
    await expect(page).toHaveURL(/#\/app\/feed-app\/view\/steps$/);
    await expect(draft.getByText("local:and the summary?")).toBeVisible();
    // What the app started is its work, not a row among the sessions.
    await expect(sessions(page).getByRole("link", { name: /Draft|Review/ })).toHaveCount(0);

    expect(stale).toEqual([]);

    // A narrow box reads like a phone, and nothing scrolls sideways.
    await page.setViewportSize({ width: 700, height: 900 });
    await expect(draft).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  },
);
