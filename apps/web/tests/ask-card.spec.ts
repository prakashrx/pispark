import { expect, type Page } from "@playwright/test";
import { hostedTest as test, isolatedHost } from "./isolated-host";

// The "Asker" agent has PiSpark's ask extension; the test provider calls its tool as told.
const card = (page: Page) => page.getByRole("region", { name: "Questions" });
async function begin(page: Page, text: string, at = "/") {
  await page.goto(at);
  await page.getByRole("button", { name: "Agent: Default" }).click();
  await page.getByRole("option", { name: "Asker", exact: true }).click();
  const box = page.getByRole("textbox", { name: "Ask anything", exact: true });
  await box.fill(text);
  await box.press("Enter");
}
const questions = [
  { question: "Which size?", options: [{ label: "A4" }, { label: "A3" }], pick: ["A3"] },
  { question: "Which extras?", options: [{ label: "Frame" }, { label: "Date" }], many: true },
  { question: "Which headline?" },
];

test("a card is answered by tapping and typing: what isn't sent survives a reload, the rest stays open, then it is dismissed", async ({
  page,
}) => {
  await begin(page, `tool:ask:${JSON.stringify({ questions })}`);
  await expect(card(page)).toBeVisible();
  const send = card(page).getByRole("button", { name: "Send", exact: true });
  await expect(send).toBeDisabled();
  await card(page).getByRole("radio", { name: "A4" }).check();
  await card(page).getByRole("radio", { name: "A3" }).check();
  await expect(card(page).getByRole("radio", { name: "A4" })).not.toBeChecked();
  await card(page).getByRole("checkbox", { name: "Frame" }).focus();
  await page.keyboard.press("Space");
  await card(page).getByRole("button", { name: "Add a comment" }).last().click();
  await page.keyboard.type("no date");

  await page.reload();
  await expect(card(page).getByRole("radio", { name: "A3" })).toBeChecked();
  await expect(card(page).getByRole("textbox", { name: "Comment on: Which extras?" })).toHaveValue("no date");

  await send.click();
  const mine = page.getByRole("main").locator(".user-bubble").last();
  await expect(mine).toContainText("Frame. no date");
  // The answered ones are a record now; the one left can still be answered.
  await expect(card(page).getByRole("radio")).toHaveCount(0);
  await expect(card(page).getByRole("textbox", { name: "Which headline?" })).toBeVisible();
  await expect(page.getByRole("banner").or(page.getByRole("main")).getByText("Needs you").first()).toBeVisible();

  await card(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(card(page)).toContainText("Not answered");
  await expect(page.getByText("Needs you")).toHaveCount(0);
});

test("one tap goes with the agent's picks, on a phone too", async ({ page }) => {
  await begin(page, `tool:ask:${JSON.stringify({ questions: questions.slice(0, 1) })}`);
  await page.setViewportSize({ width: 390, height: 844 });
  await card(page).getByRole("button", { name: "Go with your pick" }).click();
  await expect(page.getByRole("main").locator(".user-bubble").last()).toContainText("A3");
  await expect(card(page).getByRole("button")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("replies at the end of a message are buttons that send, and go once one is sent", async ({ page }) => {
  await begin(page, "Print it?\n\n```replies\nYes, print it\nNot yet\n```");
  // The test provider echoes the message, so the person's own copy draws them too: the last are the agent's.
  const replies = page.getByRole("group", { name: "Suggested replies" }).last();
  await expect(replies.getByRole("button")).toHaveText(["Yes, print it", "Not yet"]);
  await replies.getByRole("button", { name: "Yes, print it" }).click();
  await expect(page.getByText("local:Yes, print it", { exact: true })).toBeVisible();
  await expect(replies).toHaveCount(0);
});

test("replies are buttons again when a session that was asleep is opened", async ({ page }, info) => {
  const host = await isolatedHost(info);
  try {
    await host.start();
    await begin(page, "Print it?\n\n```replies\nYes, print it\nNot yet\n```", host.baseURL);
    const replies = page.getByRole("group", { name: "Suggested replies" }).last();
    await expect(replies.getByRole("button")).toHaveCount(2);
    const session = page.url();
    await page.goto("about:blank");
    await host.stop();
    await host.start();
    await page.goto(session);
    await expect(replies.getByRole("button")).toHaveText(["Yes, print it", "Not yet"]);
  } finally {
    await host.dispose();
  }
});
