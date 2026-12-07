import { expect, type Page } from "@playwright/test";
import { hostedTest } from "./isolated-host";
import { newSession } from "./ask";
import { openDetails } from "./panels";

async function ask(page: Page, text: string) {
  await newSession(page);
  const box = page.getByRole("textbox", { name: "Ask anything", exact: true });
  await box.fill(text);
  await box.press("Enter");
}
const details = (page: Page) => page.getByRole("complementary", { name: "Details" });

hostedTest("Details changes the session's model between replies, shows its context, and the next reply uses it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await ask(page, "first reply");
  await expect(page.getByText("local:first reply", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send message" })).not.toHaveAttribute("aria-disabled", "true");

  // Context: how full the model's window is, in the panel and the status line.
  await openDetails(page);
  await expect(details(page).getByText(/% of 100k/)).toBeVisible();
  await expect(details(page).getByRole("meter", { name: "Context used" })).toBeVisible();
  await expect(page.locator(".status-line")).toContainText(/%/);

  // Another model, from the next reply on.
  await details(page)
    .getByRole("button", { name: /^Model/ })
    .click();
  await page.getByRole("option", { name: /^Second local model/ }).click();
  await expect(page.locator(".status-line")).toContainText("Second local model");
  const reply = page.getByRole("textbox", { name: "Reply to session" });
  await reply.fill("second reply");
  await reply.press("Enter");
  await expect(page.getByText("local:second reply", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.locator(".status-line")).toContainText("Second local model");
});

hostedTest("a model chosen or a reload asked for while a reply runs waits for the reply, then applies", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  // The test host's model holds a prompt that says "hold" until it is stopped.
  await ask(page, "hold on");
  await expect(page.getByRole("button", { name: "Stop response" })).toBeVisible();

  await openDetails(page);
  await details(page)
    .getByRole("button", { name: /^Model/ })
    .click();
  await page.getByRole("option", { name: /^Second local model/ }).click();
  await expect(details(page).getByRole("status").filter({ hasText: "Applies when this reply finishes." })).toBeVisible();
  await expect(page.locator(".status-line")).not.toContainText("Second local model");

  await page.getByRole("button", { name: "Session actions" }).click();
  await page.getByRole("menuitem", { name: "Reload session" }).click();
  const reloading = page.getByText("The session reloads when this reply finishes; your messages stay.");
  await expect(reloading).toBeVisible();
  await page.getByRole("button", { name: "Session actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Reload session" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Stop response" }).click();
  await expect(reloading).toHaveCount(0);
  await expect(page.locator(".status-line")).toContainText("Second local model");
  await expect(details(page).getByText("Applies when this reply finishes.")).toHaveCount(0);
  const reply = page.getByRole("textbox", { name: "Reply to session" });
  await reply.fill("after the change");
  await reply.press("Enter");
  await expect(page.getByText("local:after the change", { exact: true })).toBeVisible();
});

hostedTest("a failed reply's card says why, shows the provider's words, opens Details on the model and retries", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await ask(page, "provider-error");
  const card = page.getByRole("alert").filter({ hasText: "The model couldn’t finish this reply." });
  await card.getByText("Details").click();
  await expect(card.getByText(/^Fixture error/)).toBeVisible();
  await card.getByRole("button", { name: "Choose another model" }).click();
  await expect(details(page).locator("[data-model-picker] button").first()).toBeFocused();
  await card.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText("local:Retry", { exact: true })).toBeVisible();
  // A card on an earlier reply offers nothing to press.
  await expect(card.getByRole("button")).toHaveCount(0);
});

hostedTest("an overloaded provider is retried by Pi while the reply says so, and the reply then arrives", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await ask(page, "provider-overloaded-once");
  await expect(page.getByRole("status").filter({ hasText: "Provider busy, retrying" })).toBeVisible();
  await expect(page.getByText("local:provider-overloaded-once", { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("alert")).toHaveCount(0);
});

hostedTest("compact keeps recent work or summarizes more, and /clear starts a fresh session with the same setup", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await ask(page, "first reply");
  await expect(page.getByText("local:first reply", { exact: true })).toBeVisible();
  const send = page.getByRole("button", { name: "Send message" });
  await expect(send).not.toHaveAttribute("aria-disabled", "true");

  // Two kinds of compaction; either one answers in words.
  await openDetails(page);
  await expect(details(page).getByRole("button", { name: "Compact", exact: true })).toBeVisible();
  await details(page).getByRole("button", { name: "Summarize more" }).click();
  await expect(
    details(page)
      .getByRole("status")
      .filter({ hasText: /Context compacted|no earlier messages/ }),
  ).toBeVisible();

  // Another model, so the fresh session shows it kept the setup.
  await details(page)
    .getByRole("button", { name: /^Model/ })
    .click();
  await page.getByRole("option", { name: /^Second local model/ }).click();
  await expect(page.locator(".status-line")).toContainText("Second local model");

  // /compact with words never goes to the agent; its outcome is said in passing, not as a failure.
  const reply = page.getByRole("textbox", { name: "Reply to session" });
  await reply.fill("/compact keep the port number");
  await reply.press("Enter");
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: /^(Context compacted|There are no earlier messages)/ })
      .last(),
  ).toBeVisible();
  await expect(page.getByText(/local:\/compact/)).toHaveCount(0);
  await expect(page.getByText("Something went wrong")).toHaveCount(0);

  // PiSpark's own commands are in the slash list; /clear opens a new session and leaves this one be.
  const first = page.url();
  await reply.fill("/cl");
  await expect(page.getByRole("option", { name: /\/clear/ })).toBeVisible();
  await reply.press("Enter");
  await expect(reply).toHaveText("/clear");
  await reply.press("Enter");
  await expect(page).not.toHaveURL(first);
  await expect(page.getByText("local:first reply", { exact: true })).toHaveCount(0);
  await expect(page.locator(".status-line")).toContainText("Second local model");
  await page.goto(first);
  await expect(page.getByText("local:first reply", { exact: true })).toBeVisible();
});
