import { expect } from "@playwright/test";
import type { ProviderCatalog } from "../../server/src/contract/provider-protocol";
import { hostedTest as test } from "./isolated-host";

test.use({ viewport: { width: 412, height: 840 }, hasTouch: true, isMobile: true });

test("tapping the visible Thinking option selects it without closing the model picker", async ({ page }) => {
  // Give the local fixture's default model thinking levels in the picker; no model call is needed.
  await page.route("**/api/providers?usable", async (route) => {
    const response = await route.fetch();
    const catalog: ProviderCatalog = await response.json();
    const chosen = catalog.defaultModel!;
    const model = catalog.providers.find((p) => p.id === chosen.provider)!.models.find((m) => m.id === chosen.id)!;
    model.reasoning = true;
    model.thinking = ["off", "low", "high"];
    await route.fulfill({ response, json: catalog });
  });
  await page.goto("/#/new");
  const picker = page.getByRole("button", { name: /^Model: Deterministic/ });
  await picker.tap();
  await expect(page.getByRole("button", { name: "Search Model" })).toHaveCount(0);
  const thinking = page.getByRole("radiogroup", { name: "Thinking" });
  await expect(thinking.getByRole("radio", { name: "Off" })).toBeChecked();
  const high = thinking.getByRole("radio", { name: "High" });
  // Tap the center of the visible label, not the center of the invisible radio.
  await high.locator("..").tap();
  await expect(high).toBeChecked();
  await expect(picker).toContainText("High");
  await page.keyboard.press("Escape");
  await expect(picker).toBeFocused();
  await picker.tap();
  await expect(high).toBeChecked();
});

test("model search opens and focuses a field only when asked", async ({ page }) => {
  await page.route("**/api/providers?usable", async (route) => {
    const response = await route.fetch();
    const catalog: ProviderCatalog = await response.json();
    const chosen = catalog.defaultModel!;
    const provider = catalog.providers.find((p) => p.id === chosen.provider)!;
    const model = provider.models.find((m) => m.id === chosen.id)!;
    const extra = Array.from({ length: 6 }, (_, i) => ({ ...model, id: `extra-${i + 1}`, name: `Extra model ${i + 1}` }));
    provider.models.push(...extra);
    catalog.models = [chosen, ...extra.map(({ id }) => ({ provider: chosen.provider, id }))];
    await route.fulfill({ response, json: catalog });
  });
  await page.goto("/#/new");
  const picker = page.getByRole("button", { name: /^Model: Deterministic/ });
  const searchButton = page.getByRole("button", { name: "Search Model" });
  const search = page.getByRole("combobox", { name: "Search Model" });
  const list = page.getByRole("listbox", { name: "Model" });
  const choices = list.getByRole("option");
  await picker.tap();
  await expect(search).toHaveCount(0);
  await expect(list).toBeFocused();
  await expect(choices).toHaveCount(7);
  const bounds = await searchButton.boundingBox();
  // A 44px target can lay out a hair under 44 (43.9999 on Windows): compare whole pixels.
  expect(Math.round(bounds!.width)).toBeGreaterThanOrEqual(44);
  expect(Math.round(bounds!.height)).toBeGreaterThanOrEqual(44);

  await searchButton.tap();
  await expect(search).toBeFocused();
  await search.fill("extra model 5");
  await expect(choices).toHaveText(["Extra model 5"]);
  await page.getByRole("button", { name: "Hide search" }).tap();
  await expect(search).toHaveCount(0);
  await expect(list).toBeFocused();
  await expect(choices).toHaveCount(7);

  await searchButton.tap();
  await search.fill("extra model 5");
  await choices.first().tap();
  const selected = page.getByRole("button", { name: "Model: Extra model 5" });
  await expect(selected).toBeFocused();
  await selected.tap();
  await expect(search).toHaveCount(0);
  await expect(choices).toHaveCount(7);
  await expect(choices.filter({ hasText: "Extra model 5" })).toHaveAttribute("aria-selected", "true");
});

test("Return adds a line, one tap sends, and Details preserves the reading position", async ({ page }) => {
  await page.goto("/#/new");
  const box = page.getByRole("textbox", { name: "Ask anything", exact: true });
  await box.fill("First line");
  await box.press("End");
  await box.press("Enter");
  await page.keyboard.insertText("Second line");
  await expect(page).toHaveURL(/#\/new$/);
  expect(await box.innerText()).toMatch(/First line\n+Second line/);
  await page.getByRole("button", { name: "Start session" }).tap();
  await expect(page.locator('[data-purpose="user-turn"]')).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Send message" })).toBeVisible();
  const reply = page.getByRole("textbox", { name: "Reply to session", exact: true });
  await reply.fill(Array.from({ length: 55 }, (_, i) => "Reading line " + i).join("\n"));
  await page.getByRole("button", { name: "Send message" }).tap();
  await expect(page.locator('[data-purpose="user-turn"]')).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Send message" })).toBeVisible();
  const main = page.locator("main");
  await expect.poll(() => main.evaluate((el) => el.scrollTop)).toBeGreaterThan(600);
  await main.evaluate((el) => {
    el.scrollTop = 240;
  });
  await expect(page.getByRole("button", { name: /latest/i })).toBeVisible();
  await page.getByRole("button", { name: "Details", exact: true }).tap();
  await page.goBack();
  await expect.poll(() => main.evaluate((el) => el.scrollTop)).toBe(240);
});

test("a draft upload has a tappable removal control and stays out of Artifacts", async ({ page }) => {
  await page.goto("/#/new");
  await page.getByRole("textbox", { name: "Ask anything", exact: true }).fill("Draft attachment test");
  await page.getByRole("button", { name: "Start session" }).tap();
  const composer = page.getByRole("form", { name: "Reply to session" });
  await composer.locator('input[type="file"]').setInputFiles({
    name: "draft.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("attachment"),
  });
  const chip = composer.locator(".rich-token");
  await expect(chip).toHaveAttribute("data-state", "ready");
  const remove = chip.locator("button");
  const target = await remove.boundingBox();
  expect(target!.height).toBeGreaterThanOrEqual(32);
  expect(target!.width).toBeGreaterThanOrEqual(32);
  await page.touchscreen.tap(target!.x + target!.width / 2, target!.y + target!.height - 2);
  await expect(chip).toHaveCount(0);
  const id = new URL(page.url()).hash.split("/")[2];
  const response = await page.request.get(`/api/sessions/${id}/attachments`);
  expect((await response.json()).files).not.toContainEqual(expect.objectContaining({ name: "draft.txt" }));
});

test("a focused Ask or Reply opens + on the first touch, offers the camera, and preserves the draft", async ({ page }) => {
  await page.goto("/#/new");
  const ask = page.getByRole("textbox", { name: "Ask anything", exact: true });
  const check = async (box: typeof ask, draft: string) => {
    await box.fill(draft);
    await expect(box).toBeFocused();
    await page.getByRole("button", { name: "Add to message" }).tap();
    const menu = page.getByRole("menu", { name: "Add to message" });
    await expect(menu.getByRole("menuitem")).toHaveText(["Take photo", "Photos", "Files"]);
    const [camera] = await Promise.all([page.waitForEvent("filechooser"), menu.getByRole("menuitem", { name: "Take photo" }).tap()]);
    expect(camera.isMultiple()).toBe(false);
    expect(
      await camera.element().evaluate((el) => [(el as HTMLInputElement).accept, (el as HTMLInputElement).getAttribute("capture")]),
    ).toEqual(["image/*", "environment"]);
    await camera.setFiles([]);
    await page.getByRole("button", { name: "Add to message" }).tap();
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), menu.getByRole("menuitem", { name: "Files" }).tap()]);
    expect(chooser.isMultiple()).toBe(true);
    await chooser.setFiles([]);
    await expect(box).toHaveText(draft);
  };
  await check(ask, "Keep the Ask draft");
  await page.getByRole("button", { name: "Start session" }).tap();
  await expect(page.getByRole("button", { name: "Send message" })).toBeVisible();
  await check(page.getByRole("textbox", { name: "Reply to session", exact: true }), "Keep the Reply draft");
});

test("an extension's button beside Send works on the first touch and keeps the keyboard's text focused", async ({ page }) => {
  await page.goto("/#/new");
  await page.getByRole("button", { name: "Agent: Default" }).tap();
  await page.getByRole("option", { name: "Extension views", exact: true }).tap();
  const ask = page.getByRole("textbox", { name: "Ask anything", exact: true });
  await ask.fill('tool:shout:{"word":"hi"}');
  await page.getByRole("button", { name: "Start session" }).tap();
  const reply = page.getByRole("textbox", { name: "Reply to session", exact: true });
  await reply.fill("Still typing");
  await expect(reply).toBeFocused();
  const toggle = page.locator('[data-point="session.input.actions"]').getByRole("button", { name: "Fixture mode" });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.tap();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(reply).toBeFocused();
  await expect(reply).toHaveText("Still typing");
});
