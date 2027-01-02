import { expect } from "@playwright/test";
import { hostedTest } from "./isolated-host";

hostedTest("an opened picture answers the mouse: arrows move, a double click zooms, a drag moves it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  const ask = page.getByRole("textbox", { name: "Ask anything", exact: true });
  await expect(page.getByRole("button", { name: "Start session" })).not.toHaveAttribute("aria-disabled", "true");
  const picture = await page.screenshot();
  await ask.click();
  await ask.pressSequentially("Look at these ");
  await page
    .locator('form[aria-label="New session"] input[type="file"]')
    .setInputFiles(["one.png", "two.png", "three.png"].map((name) => ({ name, mimeType: "image/png", buffer: picture })));
  await ask.press("Enter");
  const thumbnails = page.locator(".user-bubble a.named-image img");
  await expect(thumbnails).toHaveCount(3);
  await thumbnails.first().click();

  const viewer = (at: number) => page.getByRole("dialog", { name: `Image ${at} of 3` });
  const next = page.getByRole("button", { name: "Next image" });
  const previous = page.getByRole("button", { name: "Previous image" });
  const shown = page.locator("dialog .stage img");
  await expect(viewer(1)).toBeVisible();
  await next.click();
  await expect(viewer(2)).toBeVisible();
  await previous.click();
  await expect(viewer(1)).toBeVisible();

  // Two quick clicks move two, and don't zoom; the arrow is gone at the last, and the keys still work.
  await next.dblclick();
  await expect(viewer(3)).toBeVisible();
  await expect(next).toHaveCount(0);
  await expect(shown).not.toHaveClass(/zoomed/);
  await page.keyboard.press("ArrowLeft");
  await expect(viewer(2)).toBeVisible();
  // The second click lands where the arrow was: on nothing, so it does not zoom.
  const arrow = (await next.boundingBox())!;
  await page.mouse.dblclick(arrow.x + arrow.width / 2, arrow.y + arrow.height / 2);
  await expect(viewer(3)).toBeVisible();
  await expect(shown).not.toHaveClass(/zoomed/);

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  expect((await download).suggestedFilename()).toBe("three.png");
  await expect(page.locator("dialog").getByText("Saving the image")).toBeVisible();

  await shown.dblclick();
  await expect(shown).toHaveClass(/zoomed/);
  const before = await shown.evaluate((element) => element.style.transform);
  await page.mouse.move(700, 400);
  await page.mouse.down();
  await page.mouse.move(600, 350, { steps: 4 });
  await page.mouse.up();
  expect(await shown.evaluate((element) => element.style.transform)).not.toBe(before);
  await expect(viewer(3)).toBeVisible();
  await page.mouse.dblclick(700, 400);
  await expect(shown).not.toHaveClass(/zoomed/);
});
