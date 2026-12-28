import { expect, type Page } from "@playwright/test";
import type { RemoteAction, RemoteStatus } from "../../server/src/contract/remote-protocol";
import { hostedTest as test } from "./isolated-host";

/** Remote access as a server would report it, answered in the page: no Tailscale is needed. */
async function serve(page: Page, status: RemoteStatus) {
  const asked: RemoteAction[] = [];
  await page.route("**/api/remote", async (route) => {
    if (route.request().method() === "POST") {
      const action = route.request().postDataJSON() as RemoteAction;
      asked.push(action);
      if (action.action === "remove") status = { ...status, devices: status.devices.filter((d) => d.id !== action.device) };
    }
    await route.fulfill({ json: status });
  });
  return asked;
}
const base: RemoteStatus = { port: 3000, tailscale: { state: "missing" }, on: false, own: [], devices: [], forwarding: true, forwards: [] };
const phone = { id: "d1", name: "Pixel", pairedAt: "2026-12-01T00:00:00.000Z" };

test("Remote access: with no way in yet, Devices says how to pair one", async ({ page }) => {
  await serve(page, base);
  await page.goto("/#/settings/remote");
  await expect(page.getByText("To pair a phone or laptop, turn on Tailscale or add an address of your own below.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Pair a device" })).toHaveCount(0);
});

test("Remote access: removing a paired device asks first, and Cancel keeps it", async ({ page }) => {
  const asked = await serve(page, { ...base, own: ["https://pi.example.com"], devices: [phone] });
  await page.goto("/#/settings/remote");
  await expect(page.getByRole("button", { name: "Pair a device" })).toBeVisible();

  await page.getByRole("button", { name: "Remove Pixel" }).click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog.getByText("Remove Pixel?")).toBeVisible();
  await expect(dialog.getByText("It's signed out at once, and can't open PiSpark until it's paired again.")).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(asked).toEqual([]);
  await expect(page.getByText("Pixel", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Remove Pixel" }).click();
  await page.locator("dialog[open]").getByRole("button", { name: "Remove device" }).click();
  await expect(page.getByText("Pixel", { exact: true })).toHaveCount(0);
  expect(asked).toEqual([{ action: "remove", device: "d1" }]);
});

test("Remote access: the Tailscale switch keeps showing on when turning it off is cancelled or refused", async ({ page }) => {
  await page.goto("/");
  // This page's own address, so turning it off would cut this device off and asks first.
  const address = new URL(page.url()).origin;
  const tailscale = { state: "ready", machine: "box", account: "me@example.com" } as const;
  await serve(page, { ...base, tailscale, on: true, address });
  await page.goto("/#/settings/remote");
  const access = page.getByRole("switch", { name: "Remote access through Tailscale" });
  await expect(access).toBeChecked();

  await access.click();
  const dialog = page.locator("dialog[open]");
  await expect(dialog.getByText("Turn off Tailscale access?")).toBeVisible();
  await expect(access).toBeChecked();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(access).toBeChecked();

  await page.route("**/api/remote", (route) => (route.request().method() === "POST" ? route.abort() : route.fallback()));
  await access.click();
  await dialog.getByRole("button", { name: "Turn off" }).click();
  await expect(page.getByText("That didn’t work. Try again.")).toBeVisible();
  await expect(access).toBeChecked();
});
