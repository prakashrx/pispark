import { expect } from "@playwright/test";
import { hostedTest as test, isolatedHost } from "./isolated-host";

test("saved assistant Markdown stays inert and keeps normal formatting after reopen", async ({ page, request }) => {
  await page.goto("/");
  const ask = page.getByRole("textbox", { name: "Ask anything", exact: true });
  await expect(page.getByRole("button", { name: "Start session" })).not.toHaveAttribute("aria-disabled", "true");
  const prompt = '**safe bold** <img src="/invalid" onerror="document.body.dataset.injected=1"> [unsafe](javascript:alert(1))';
  await ask.fill(prompt);
  await ask.press("Enter");
  const prose = page.locator(".prose").filter({ has: page.locator("strong", { hasText: "safe bold" }) });
  for (const reopen of [false, true]) {
    if (reopen) {
      // Unloaded on the server, the session opens again by itself.
      const { sessions } = await (await request.get("/api/sessions")).json();
      await request.post("/api/commands", {
        data: { type: "stop", commandId: crypto.randomUUID(), sessionId: sessions.at(-1).id },
      });
      await page.reload();
    }
    await expect(prose).toBeVisible();
    await expect(prose.locator("img, [onerror], a[href^='javascript:']")).toHaveCount(0);
    await expect(page.locator("body")).not.toHaveAttribute("data-injected", "1");
  }
});

test("blocked browser storage supports live replies and a session unloaded by a peer opens again by itself", async ({ page, request }) => {
  await page.addInitScript(() => {
    for (const method of ["getItem", "setItem"])
      Object.defineProperty(Storage.prototype, method, {
        value() {
          throw new DOMException("Blocked", "SecurityError");
        },
      });
  });
  await page.goto("/");
  const ask = page.getByRole("textbox", { name: "Ask anything", exact: true });
  await expect(page.getByRole("button", { name: "Start session" })).not.toHaveAttribute("aria-disabled", "true");
  await ask.fill("peer unload regression");
  await ask.press("Enter");
  await expect(page.getByText("local:peer unload regression", { exact: true })).toBeVisible();
  const reply = page.getByRole("textbox", { name: "Reply to session" });
  await reply.fill("keep through reopen");
  const { sessions } = await (await request.get("/api/sessions")).json();
  const id = sessions.findLast((s: { title: string }) => s.title === "peer unload regression").id;
  // The page can still report Live until it hears the unload. Wait for it to state its set again once it opened the session.
  const reconnected = page.waitForResponse(
    (response) =>
      response.ok() &&
      response.request().method() === "POST" &&
      /\/api\/live\/[\w-]+$/.test(response.url()) &&
      (response.request().postData() ?? "").includes(id),
  );
  const stop = await request.post("/api/commands", {
    data: { type: "stop", commandId: crypto.randomUUID(), sessionId: id },
  });
  expect(stop.ok()).toBe(true);
  await reconnected;
  await expect(page.getByRole("img", { name: "Backend: Live" })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByRole("button", { name: "Send message" })).not.toHaveAttribute("aria-disabled", "true");
  await expect(reply).toHaveText("keep through reopen");
  await reply.press("Enter");
  await expect(page.getByText("local:keep through reopen", { exact: true })).toBeVisible();
});

test("a long reply is shown whole in the conversation, not clipped", async ({ page }) => {
  await page.goto("/");
  const ask = page.getByRole("textbox", { name: "Ask anything", exact: true });
  await expect(page.getByRole("button", { name: "Start session" })).not.toHaveAttribute("aria-disabled", "true");
  await ask.fill("long reply " + "a".repeat(10000) + " END-OF-REPLY");
  await ask.press("Enter");
  // Both the question and the answer arrive complete: nothing needs a "read full message" step.
  await expect(page.getByText(/^local:long reply a+ END-OF-REPLY$/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Read full message" })).toHaveCount(0);
});

test("a reply cut off by a restart reads Interrupted and offers Continue; one you stop does not", async ({ page }, info) => {
  const host = await isolatedHost(info);
  try {
    await host.start();
    await page.goto(host.baseURL);
    // The browser host's model holds a prompt that says "hold" until it is stopped.
    const ask = page.getByRole("textbox", { name: "Ask anything", exact: true });
    await ask.fill("hold this one");
    await ask.press("Enter");
    await page.getByRole("button", { name: "Stop response" }).click();
    await expect(page.getByText("Stopped", { exact: true })).toHaveCount(1);
    const notice = page.getByText("This session was interrupted.");
    await expect(notice).toHaveCount(0);

    const reply = page.getByRole("textbox", { name: "Reply to session" });
    await reply.fill("hold again");
    await reply.press("Enter");
    await expect(page.getByRole("button", { name: "Stop response" })).toBeVisible();
    await host.stop();
    await host.start();
    await page.reload();
    await expect(notice).toBeVisible();
    await expect(page.getByText("Stopped", { exact: true })).toHaveCount(2);
    await expect(page.getByRole("navigation", { name: "Sessions" }).getByText("Interrupted")).toBeVisible();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page.getByText("local:Continue", { exact: true })).toBeVisible();
    await expect(notice).toHaveCount(0);
  } finally {
    await host.dispose();
  }
});
