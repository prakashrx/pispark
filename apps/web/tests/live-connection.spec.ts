import { expect, type Page } from "@playwright/test";
import { hostedTest as test } from "./isolated-host";

// A browser gives one address six connections, shared by every tab. Each page holds one live
// stream, whatever it shows, so five tabs each showing a session all keep working.
test("five tabs, each showing a session, all stay live and each still answers", async ({ page, context, request }) => {
  test.setTimeout(120_000);
  const command = async (body: Record<string, unknown>) => {
    const response = await request.post("/api/commands", { data: { commandId: crypto.randomUUID(), ...body } });
    let receipt = await response.json();
    while (receipt.state === "accepted") {
      await new Promise((resolve) => setTimeout(resolve, 100));
      receipt = await (await request.get(`/api/receipts/${receipt.commandId}`)).json();
    }
    return receipt;
  };
  const { home } = await (await request.get("/api/catalog")).json();
  const ids: string[] = [];
  for (let n = 1; n <= 5; n++) {
    const { sessionId } = await command({ type: "create", folder: home });
    await command({ type: "start", sessionId, text: `tab ${n}` });
    ids.push(sessionId);
  }

  const pages: Page[] = [page];
  for (let n = 1; n < 5; n++) pages.push(await context.newPage());
  const streams = new Map<Page, number>();
  for (const [n, tab] of pages.entries()) {
    tab.on("request", (asked) => {
      if (asked.method() === "GET" && new URL(asked.url()).pathname === "/api/live") streams.set(tab, (streams.get(tab) ?? 0) + 1);
    });
    await tab.goto(`/#/s/${ids[n]}`);
    await expect(tab.getByText(`local:tab ${n + 1}`, { exact: true })).toBeVisible();
    await expect(tab.getByRole("img", { name: "Backend: Live" })).toBeVisible();
  }
  // Each tab holds one stream for the workspace and its session together.
  for (const tab of pages) expect(streams.get(tab)).toBe(1);

  // Every tab still answers, and a reply streams in each one.
  for (const [n, tab] of pages.entries()) {
    const answered = await tab.evaluate(async () => {
      const started = performance.now();
      const response = await fetch("/api/catalog", { signal: AbortSignal.timeout(5000) });
      return { ok: response.ok, ms: performance.now() - started };
    });
    expect(answered.ok).toBe(true);
    expect(answered.ms).toBeLessThan(2000);
    const reply = tab.getByRole("textbox", { name: "Reply to session" });
    await reply.fill(`again ${n + 1}`);
    await reply.press("Enter");
    await expect(tab.getByText(`local:again ${n + 1}`, { exact: true })).toBeVisible();
  }
  // Moving to another session keeps the same stream: only what it follows changes.
  await pages[0]!.goto(`/#/s/${ids[4]}`);
  await expect(pages[0]!.getByText("local:again 5", { exact: true })).toBeVisible();
  await expect(pages[0]!.getByRole("img", { name: "Backend: Live" })).toBeVisible();
  expect(streams.get(pages[0]!)).toBe(1);
});
