import { expect } from "@playwright/test";
import { hostedTest as test } from "./isolated-host";
import { openView } from "./panels";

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
  await expect(counter.locator("[data-starts]")).toHaveAttribute("data-starts", "1");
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
  // No view offered yet: no Views button in the header.
  const viewsButton = page.locator("[data-views-toggle]");
  const tabs = page.getByRole("tablist", { name: "Views" });
  await expect(viewsButton).toHaveCount(0);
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
    "/own",
    "/page Offer the fixture page; 'show' asks to show it",
    "/note",
  ]);
  await picker.getByRole("searchbox", { name: "Filter commands" }).fill("page");
  await page.keyboard.press("Enter");
  await expect(picker).toHaveCount(0);

  // The view is offered, not shown: the conversation stays alone until the person opens it. Views appears.
  await expect(viewsButton).toHaveAccessibleName("Views");
  await expect(reply).toBeVisible();
  const area = page.locator('[data-point="session.view"]');
  await expect(area).toHaveCount(0);

  // By keyboard: Views opens the view in the split, beside the conversation, with a tab for it. Focus goes
  // to the panel's title, and the address names the view.
  await viewsButton.focus();
  await page.keyboard.press("Enter");
  const panel = page.getByRole("complementary", { name: "Fixture page" });
  await expect(area.getByRole("heading", { name: "Fixture page" })).toBeVisible();
  await expect(panel.locator("h2").first()).toBeFocused();
  await expect(tabs.getByRole("tab")).toHaveText(["Fixture page"]);
  await expect(viewsButton).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/#\/s\/[^/]+\/view\/page$/);
  await expect(reply).toBeVisible();
  await expect(page.getByRole("region", { name: "Fixture page", exact: true }).first()).toBeVisible();
  // Beside the conversation it is a column. Expand gives it the whole width; on a phone it is the whole screen.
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
  // returns to the Views button, the conversation is alone, and stays so after another reload.
  await page.reload();
  await expect(area.getByRole("heading", { name: "Fixture page" })).toBeVisible();
  await page.getByRole("button", { name: "Close views" }).focus();
  await page.keyboard.press("Enter");
  await expect(area).toHaveCount(0);
  await expect(viewsButton).toBeFocused();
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
  // It asked once: the person closes it, and another offer opens nothing.
  await panel.getByRole("button", { name: "Close views" }).click();
  await ready();
  await reply.fill("/page second");
  await reply.press("Enter");
  // What waits in a closed view is a dot on the Views button, said in its name; Views opens on it.
  await expect(viewsButton).toHaveAccessibleName("Views. Second page: 2");
  await expect(area).toHaveCount(0);
  await viewsButton.click();
  await expect(area.getByRole("heading", { name: "Second page" })).toBeVisible();
  const second = page.getByRole("complementary", { name: "Second page" });
  await expect(tabs.getByRole("tab")).toHaveCount(2);

  // From a view, the session's other views are tabs: arrow keys move between them, showing each.
  await tabs.getByRole("tab", { name: "Second page" }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(area.getByRole("heading", { name: "Fixture page" })).toBeVisible();
  await expect(tabs.getByRole("tab", { name: /^Fixture page/ })).toBeFocused();
  // Details no longer list views; they float over the split and close with Escape.
  const details = page.getByRole("complementary", { name: "Details" });
  await page.locator("[data-details-toggle]").click();
  await expect(details).toBeVisible();
  await expect(details.getByRole("list", { name: "Views" })).toHaveCount(0);
  await expect(area.getByRole("heading", { name: "Fixture page" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(details).toHaveCount(0);

  // Narrow: nothing scrolls sideways. The views have the whole screen, with their tabs under the session's bar.
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(area.getByRole("heading", { name: "Fixture page" })).toBeVisible();
  await expect(tabs.getByRole("tab")).toHaveCount(2);
  await expect(reply).toHaveCount(0);
  expect(await fits()).toBe(true);
  // Views again brings the conversation back.
  await viewsButton.click();
  await expect(reply).toBeVisible();
  expect(await fits()).toBe(true);
  await openView(page, "Fixture page");
  await page.setViewportSize({ width: 1440, height: 1000 });
  // Beside the conversation again, the view is drawn anew in the split and reads its files again: let it finish.
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("listitem")).toHaveText(["First listing", "Second listing"]);

  // When the extension removes the view that shows, the conversation is alone again and focus is in its region.
  await area.getByRole("button", { name: "Remove this page" }).focus();
  await page.keyboard.press("Enter");
  await expect(area).toHaveCount(0);
  await expect(reply).toBeVisible();
  await expect(page.getByRole("main")).toBeFocused();

  // A view that asks for room gets about half of it, and its own controls sit in the split's bar, where they work.
  await viewsButton.click();
  await expect(area.getByRole("heading", { name: "Second page" })).toBeVisible();
  expect((await second.boundingBox())!.width).toBeGreaterThan(480);
  const tool = second.locator("header").getByRole("button", { name: "Second tool" });
  await tool.click();
  await expect(area.getByText("Tool used 1")).toBeVisible();
  await expect(reply).toBeVisible();
  // On a phone the same controls sit in the tab row, as in the split, and still work; the session's bar keeps its name.
  await page.setViewportSize({ width: 390, height: 844 });
  const row = page.locator(".view-row");
  await expect(row.getByRole("tab", { name: "Second page" })).toBeVisible();
  await row.getByRole("button", { name: "Second tool" }).click();
  // The view is drawn anew on a phone, so its count starts again.
  await expect(area.getByText("Tool used 1")).toBeVisible();
  await expect(page.locator(".topbar").getByRole("button", { name: "Second tool" })).toHaveCount(0);
  await expect(page.locator(".topbar h1")).toBeVisible();
  expect(await fits()).toBe(true);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(second).toBeVisible();

  expect(errors).toEqual([]);
});

test("on a phone a view offered as a sheet rises over the conversation and goes with Close or Back; a tool's calls may be one component", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#/new");
  await page.getByRole("button", { name: "Agent: Default" }).click();
  await page.getByRole("option", { name: "Extension views", exact: true }).click();
  const ask = page.getByRole("textbox", { name: "Ask anything", exact: true });
  await ask.fill('tool:chant:{"word":"om"}');
  await ask.press("Enter");
  await expect(page.locator('[data-point="item.tool:chant"]')).toHaveText("Chanted om");

  const reply = page.getByRole("textbox", { name: "Reply to session" });
  await expect(page.getByRole("button", { name: "Send message" })).not.toHaveAttribute("aria-disabled", "true");
  await reply.fill("/page sheet");
  await reply.press("Enter");
  // One view has no tabs in its sheet: Views opens it.
  const viewsButton = page.locator("[data-views-toggle]");
  const sheet = page.getByRole("dialog", { name: "Fixture page" });
  await viewsButton.click();
  await expect(sheet.getByRole("heading", { name: "Fixture page" })).toBeVisible();
  await expect(reply).toBeAttached();
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toHaveCount(0);
  await expect(reply).toBeVisible();
  await viewsButton.click();
  await expect(sheet).toBeVisible();
  await page.goBack();
  await expect(sheet).toHaveCount(0);

  // One for work that needs the room covers the whole screen.
  const top = () => sheet.locator("header").evaluate((bar) => bar.getBoundingClientRect().top);
  await viewsButton.click();
  expect(await top()).toBeGreaterThan(40);
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("button", { name: "Send message" })).not.toHaveAttribute("aria-disabled", "true");
  await reply.fill("/page full");
  await reply.press("Enter");
  await viewsButton.click();
  await expect.poll(top).toBeLessThan(10);
  await sheet.getByRole("button", { name: "Close" }).click();

  // A question the extension draws itself: the session waits for the person, and PiSpark adds no card.
  await expect(page.getByRole("button", { name: "Send message" })).not.toHaveAttribute("aria-disabled", "true");
  await reply.fill("/own");
  await reply.press("Enter");
  const own = page.getByRole("button", { name: "Count this? By 5" });
  await expect(own).toBeVisible();
  await expect(page.locator(".questions")).toHaveCount(0);
  // The reply box gives back its room first: under a mouse, unlike a finger, the button would move mid-click.
  await reply.blur();
  await own.click();
  await expect(page.getByText("Count 5", { exact: true })).toBeVisible();
  await expect(own).toHaveCount(0);

  // With room for two columns the same view is beside the conversation.
  await page.setViewportSize({ width: 1440, height: 900 });
  await viewsButton.click();
  await expect(page.getByRole("complementary", { name: "Fixture page" })).toBeVisible();
  await expect(sheet).toHaveCount(0);
});
