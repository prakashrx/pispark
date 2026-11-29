import { expect } from "@playwright/test";
import { hostedTest as test } from "./isolated-host";

// The "Custom frontend" agent loads an ordinary Pi extension whose one component is its own
// view of the session, offered beside the conversation (apps/server/test/fixtures/frontend-extension). It is built only from the
// `session` every component is given: no part of PiSpark's own conversation.
test("an extension's own frontend runs the session: it shows the messages as they come, sends, answers a question, and PiSpark's frontend shows the same session", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Agent: Default" }).click();
  await page.getByRole("option", { name: "Custom frontend", exact: true }).click();
  const ask = page.getByRole("textbox", { name: "Ask anything", exact: true });
  await ask.fill("hello");
  await ask.press("Enter");

  // The session opens on the conversation; Details lists the extension's view. Opened, it shows
  // the first message and its answer, from the session.
  const views = page.getByRole("list", { name: "Views" });
  await views.getByRole("link", { name: "Log", exact: true }).click();
  const log = page.getByRole("region", { name: "Log frontend" });
  await expect(log.locator('li[data-who="you"]')).toHaveText(["you> hello"]);
  await expect(log.locator('li[data-who="pi"]')).toHaveCount(1);
  await expect(log.getByRole("status")).toHaveText("state: idle");
  // It sits beside PiSpark's own conversation and reply box: two frontends of one session.
  await expect(page.getByRole("textbox", { name: "Reply to session" })).toBeVisible();

  // It sends with its own input, and the answer streams into it.
  const input = log.getByRole("textbox", { name: "Log input" });
  await input.fill("second");
  await input.press("Enter");
  await expect(log.locator('li[data-who="you"]')).toHaveText(["you> hello", "you> second"]);
  await expect(log.locator('li[data-who="pi"]')).toHaveCount(2);
  await expect(input).toHaveValue("");
  await expect(log.getByRole("status")).toHaveText("state: idle");

  // A question an extension asks reaches it, the session is working meanwhile, and it answers.
  await input.fill("ui-confirm");
  await input.press("Enter");
  const question = log.getByRole("group", { name: "Proceed?" });
  await expect(question).toBeVisible();
  await expect(log.getByRole("status")).toHaveText("state: running");
  // On a phone the view is a screen of its own, so PiSpark says there that the session waits and
  // offers the conversation, where its own question is. Beside the conversation nothing is hidden.
  const waiting = page.getByRole("status").filter({ hasText: "This session is waiting for your answer." });
  await expect(waiting).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(waiting.getByRole("button", { name: "Show conversation" })).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "yes" }).click();
  await expect(question).toHaveCount(0);
  await expect(log.getByRole("status")).toHaveText("state: idle");

  // PiSpark's frontend is the other one for the same session: the same messages, and its reply box.
  await page.getByRole("button", { name: "Close Log", exact: true }).click();
  await expect(log).toHaveCount(0);
  const conversation = page.getByRole("main");
  const mine = conversation.locator(".user-bubble");
  await expect(mine).toHaveText(["hello", "second", "ui-confirm"]);
  const reply = page.getByRole("textbox", { name: "Reply to session" });
  await reply.fill("third");
  await reply.press("Enter");
  await expect(mine).toHaveText(["hello", "second", "ui-confirm", "third"]);
  await expect(page.getByRole("button", { name: "Send message" })).not.toHaveAttribute("aria-disabled", "true");
  // Back in the extension's frontend, what was sent from PiSpark's is there too.
  await page.locator("[data-details-toggle]").click();
  await views.getByRole("link", { name: "Log", exact: true }).click();
  await expect(log.locator('li[data-who="you"]')).toHaveText(["you> hello", "you> second", "you> ui-confirm", "you> third"]);

  expect(errors).toEqual([]);
});
