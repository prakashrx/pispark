import { expect } from "@playwright/test";
import { hostedTest as test } from "./isolated-host";

// The "Extension views" agent loads an ordinary Pi extension that places its own Svelte components
// at the session's contribution points with Pi's event bus (apps/server/test/fixtures/view-extension).
test("an extension's own Svelte components appear at the session's points, answer calls, follow the theme and keep their state", async ({
  page,
  request,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Agent: Default" }).click();
  await page.getByRole("option", { name: "Extension views", exact: true }).click();
  const ask = page.getByRole("textbox", { name: "Ask anything", exact: true });
  await ask.fill('tool:shout:{"word":"hi"}');
  await ask.press("Enter");

  // Places: shown when the extension loaded, with the props it sent; the footer replaces the status line.
  await expect(page.locator('[data-point="session.header"]')).toHaveText("Fixture banner");
  const counter = page.locator('[data-point="session.input.above"]');
  await expect(counter.getByText("Count 0", { exact: true })).toBeVisible();
  await expect(page.locator('[data-point="session.title"]')).toHaveText("fixture chip");
  await expect(page.locator('[data-point="session.status"]')).toHaveText("Fixture footer");
  // A panel in the session's Details, under the title its extension gave it.
  const details = page.getByRole("complementary", { name: "Details" });
  if (!(await details.isVisible())) await page.getByRole("button", { name: "Details", exact: true }).click();
  await expect(details.getByText("Fixture notes", { exact: true })).toBeVisible();
  await expect(details.locator('[data-point="session.details"]')).toHaveText("Fixture details panel");
  const toggle = page.locator('[data-point="session.input.actions"]').getByRole("button", { name: "Fixture mode" });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");

  // item.tool:shout: the call is drawn by the extension's component, from Pi's details.
  await expect(page.locator('[data-point="item.tool:shout"]')).toHaveText("Shouted HI");

  // host.call runs the extension's function: its result comes back to the component, its new
  // props arrive live, and the mounted component keeps its own state.
  await counter.getByRole("button", { name: "Add one" }).click();
  await expect(counter.getByText("Now 1", { exact: true })).toBeVisible();
  await expect(counter.getByText("Count 1", { exact: true })).toBeVisible();
  await expect(counter.getByText("1 pressed here")).toBeVisible();
  // The extension's own error reaches the component that called, not the session.
  await counter.getByRole("button", { name: "Jam it" }).click();
  await expect(counter.getByText("The counter is jammed", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);

  // item.custom:note: a custom entry drawn by the extension's component from the entry's own data.
  const reply = page.getByRole("textbox", { name: "Reply to session" });
  await expect(page.getByRole("button", { name: "Send message" })).not.toHaveAttribute("aria-disabled", "true");
  await reply.fill("/note saved");
  await reply.press("Enter");
  await expect(page.locator('[data-point="item.custom:note"]')).toHaveText("Note: saved");

  // Components style themselves with PiSpark's tokens, so they follow the theme.
  const color = () => counter.locator(".counter").evaluate((node) => getComputedStyle(node).color);
  const light = await color();
  await page.evaluate(() => (document.documentElement.dataset.theme = "midnight"));
  await expect.poll(color).not.toBe(light);

  // Unloaded on the server (as an idle session would be), the session opens again by itself; the
  // extension places its components again, with the count it saved in Pi's session.
  const { sessions } = await (await request.get("/api/sessions")).json();
  const id = sessions.at(-1).id;
  await request.post("/api/commands", { data: { type: "stop", commandId: crypto.randomUUID(), sessionId: id } });
  await expect(page.getByRole("img", { name: "Backend: Live" })).toBeVisible({ timeout: 15_000 });
  await expect(counter.getByText("Count 1", { exact: true })).toBeVisible();
  await expect(page.locator('[data-point="item.tool:shout"]')).toHaveText("Shouted HI");
  await expect(page.locator('[data-point="item.custom:note"]')).toHaveText("Note: saved");

  expect(errors).toEqual([]);
});

test("an extension offers whole views of the session: the person switches, the choice is remembered, a view may ask to be shown, and commands are a menu", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Agent: Default" }).click();
  await page.getByRole("option", { name: "Extension views", exact: true }).click();
  const ask = page.getByRole("textbox", { name: "Ask anything", exact: true });
  await ask.fill("hello");
  await ask.press("Enter");
  const reply = page.getByRole("textbox", { name: "Reply to session" });
  const ready = () => expect(page.getByRole("button", { name: "Send message" })).not.toHaveAttribute("aria-disabled", "true");
  await ready();
  // No view offered yet: Details lists none, and there is no switch in the header.
  const views = page.getByRole("list", { name: "Views" });
  const detailsButton = page.locator("[data-details-toggle]");
  await expect(views).toHaveCount(0);
  await expect(page.getByRole("radiogroup", { name: "Show" })).toHaveCount(0);

  // The session's ⋯ menu (Details, Commands…, Copy link, Archive). Escape closes it and focus returns
  // to its button. Commands… lists what the extensions registered with Pi; choosing one sends it as
  // if it were typed in the reply box.
  const commands = page.getByRole("button", { name: "Session actions" });
  await commands.focus();
  await page.keyboard.press("Enter");
  const menu = page.getByRole("menu", { name: "Session actions" });
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Rename",
    "Details",
    "Commands…",
    "Fork session",
    "Clear conversation",
    "Reload session",
    "Copy link",
    "Archive",
  ]);
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(commands).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "Commands…" })).toBeFocused();
  await page.keyboard.press("Enter");
  const picker = page.getByRole("dialog", { name: "Commands" });
  // (The agent's other fixture extension registers the first one.)
  await expect(picker.getByRole("listitem")).toHaveText([
    "/unsupported-reload",
    "/page Offer the fixture page; 'show' asks to show it",
    "/note",
  ]);
  await picker.getByRole("searchbox", { name: "Filter commands" }).fill("page");
  await page.keyboard.press("Enter");
  await expect(picker).toHaveCount(0);

  // The view is offered, not shown: the conversation stays alone until the person opens it. Details lists it.
  await expect(views.getByRole("link")).toHaveText(["Fixture page"]);
  await expect(reply).toBeVisible();
  const area = page.locator('[data-point="session.view"]');
  await expect(area).toHaveCount(0);

  // By keyboard: the link opens the view in the side panel, beside the conversation. Focus goes to
  // the panel's title, and the address names the view.
  await views.getByRole("link", { name: "Fixture page" }).focus();
  await page.keyboard.press("Enter");
  const panel = page.getByRole("complementary", { name: "Fixture page" });
  await expect(area.getByRole("heading", { name: "Fixture page" })).toBeVisible();
  await expect(panel.locator("h2").first()).toBeFocused();
  await expect(page).toHaveURL(/#\/s\/[^/]+\/view\/page$/);
  await expect(reply).toBeVisible();
  await expect(page.getByRole("region", { name: "Fixture page", exact: true }).first()).toBeVisible();
  // Beside the conversation it is a column. Expand gives it the whole width; on a phone it is a screen of its own.
  expect((await area.boundingBox())!.width).toBeLessThan(500);
  await panel.getByRole("button", { name: "Expand" }).click();
  const main = (await page.getByRole("main").boundingBox())!;
  expect((await area.boundingBox())!.width).toBeGreaterThan(main.width - 2);
  for (const width of [1920, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(async () => {
        const [canvas, frame] = await Promise.all([area.boundingBox(), page.getByRole("main").boundingBox()]);
        return canvas && frame ? Math.abs(canvas.width - frame.width) : Infinity;
      })
      .toBeLessThan(2);
  }
  await expect(page.locator('[data-point="session.title"]')).toHaveText("fixture chip");
  // A file the component imported, and a data file from the folder its offer named.
  const mark = area.getByRole("img", { name: "Fixture mark" });
  await expect.poll(() => mark.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await expect(area.getByRole("listitem")).toHaveText(["First listing", "Second listing"]);

  // The address keeps the view: it shows after the page is loaded again. Closed by keyboard, focus
  // returns to the Details button, the conversation is alone, and stays so after another reload.
  await page.reload();
  await expect(area.getByRole("heading", { name: "Fixture page" })).toBeVisible();
  await page.getByRole("button", { name: "Close Fixture page" }).focus();
  await page.keyboard.press("Enter");
  await expect(area).toHaveCount(0);
  await expect(detailsButton).toBeFocused();
  await expect(page.getByRole("main")).toBeVisible();
  await page.reload();
  await expect(reply).toBeVisible();
  await expect(area).toHaveCount(0);

  // A view that asks to be shown opens beside the conversation; focus, which was in the reply box, moves to its title.
  await ready();
  await reply.fill("/page show");
  await reply.press("Enter");
  await expect(area.getByRole("heading", { name: "Fixture page" })).toBeVisible();
  await expect(panel.locator("h2").first()).toBeFocused();
  // It asked once: the person closes it, and another offer opens nothing. Details lists both.
  await panel.getByRole("button", { name: "Close Fixture page" }).click();
  await ready();
  await reply.fill("/page second");
  await reply.press("Enter");
  // What waits in a closed view is said on the Details button, and beside the view's name once Details are open.
  await expect(detailsButton).toHaveAccessibleName("Details. Second page: 2");
  await detailsButton.click();
  await expect(views.getByRole("link")).toHaveText(["Fixture page", "Second page"]);
  await expect(views.getByRole("listitem").filter({ hasText: "Second page" })).toContainText("2");
  await expect(area).toHaveCount(0);

  // From a view, the session's other views and its Details are one step away: Switch view, in the panel's bar.
  await views.getByRole("link", { name: "Fixture page" }).click();
  await expect(area.getByRole("heading", { name: "Fixture page" })).toBeVisible();
  const switcher = panel.getByRole("button", { name: "Switch view" });
  await switcher.focus();
  await page.keyboard.press("Enter");
  const switchMenu = page.getByRole("menu", { name: "Switch view" });
  await expect(switchMenu.getByRole("menuitem")).toHaveText(["Second page · 2", "Details"]);
  await page.keyboard.press("Enter");
  await expect(area.getByRole("heading", { name: "Second page" })).toBeVisible();
  const second = page.getByRole("complementary", { name: "Second page" });
  await second.getByRole("button", { name: "Switch view" }).click();
  await expect(switchMenu.getByRole("menuitem")).toHaveText(["Fixture page", "Details"]);
  await switchMenu.getByRole("menuitem", { name: "Details" }).click();
  await expect(area).toHaveCount(0);
  await expect(views.getByRole("link")).toHaveText(["Fixture page", "Second page"]);

  // Narrow: nothing scrolls sideways. Details is a screen that lists the views, and a view is a
  // screen of its own under its title.
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(reply).toBeVisible();
  expect(await fits()).toBe(true);
  await detailsButton.click();
  await views.getByRole("link", { name: "Fixture page" }).click();
  await expect(area.getByRole("heading", { name: "Fixture page" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Fixture page", exact: true })).toBeVisible();
  await expect(reply).toHaveCount(0);
  expect(await fits()).toBe(true);
  await page.setViewportSize({ width: 1440, height: 1000 });
  // Beside the conversation again, the view is drawn anew in the side panel and reads its files again: let it finish.
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("listitem")).toHaveText(["First listing", "Second listing"]);

  // When the extension removes the view that shows, the conversation is alone again and focus is in its region.
  await area.getByRole("button", { name: "Remove this page" }).focus();
  await page.keyboard.press("Enter");
  await expect(area).toHaveCount(0);
  await expect(views.getByRole("link")).toHaveText(["Second page"]);
  await expect(reply).toBeVisible();
  await expect(page.getByRole("main")).toBeFocused();

  // A view that asks for room gets about half of it, and its own controls sit in the panel's bar,
  // where they work, in place of the title and of Back.
  const wide = page.getByRole("complementary", { name: "Second page" });
  await views.getByRole("link", { name: "Second page" }).click();
  await expect(area.getByRole("heading", { name: "Second page" })).toBeVisible();
  expect((await wide.boundingBox())!.width).toBeGreaterThan(480);
  const tool = wide.locator("header").getByRole("button", { name: "Second tool" });
  await tool.click();
  await expect(area.getByText("Tool used 1")).toBeVisible();
  await expect(wide.getByRole("button", { name: "Back to Details" })).toBeHidden();
  await expect(reply).toBeVisible();
  // On a phone the same controls are in the screen's top bar.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".topbar").getByRole("button", { name: "Second tool" })).toBeVisible();
  expect(await fits()).toBe(true);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(wide).toBeVisible();

  expect(errors).toEqual([]);
});
