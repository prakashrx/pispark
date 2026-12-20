import { newSession, shownSession } from "./ask";
import { hostedTest } from "./isolated-host";
import { test, expect } from "@playwright/test";

const provider = "Local auth fixture";
const id = "pispark-local-test";
/** The secret a pasted Local auth fixture key is kept under. */
const keyName = "LOCAL_AUTH_FIXTURE_API_KEY";
test.beforeEach(async ({ request }) => {
  await request.post("/api/providers/logout", { data: { provider: id } });
  await request.post("/api/providers/secret", { data: { provider: id, secret: null } });
  await request.delete(`/api/secrets/${keyName}`);
  await request.post("/api/providers/default", { data: { model: null } });
});
// What the files after these find: both models the person's own, the first the default.
test.afterAll(async ({ request }) => {
  await request.post("/api/providers/models", {
    data: {
      models: [
        { provider: id, id: "deterministic" },
        { provider: id, id: "second" },
      ],
    },
  });
});
test.afterEach(async ({ request, page }) => {
  if (await page.getByRole("dialog").count()) await page.keyboard.press("Escape");
  const { sessions } = await (await request.get("/api/sessions")).json();
  for (const s of sessions.filter((s: { status: string }) => s.status !== "unloaded")) {
    let receipt = await (
      await request.post("/api/commands", {
        data: { type: "stop", sessionId: s.id, commandId: crypto.randomUUID() },
      })
    ).json();
    while (receipt.state === "accepted") {
      await new Promise((r) => setTimeout(r, 30));
      receipt = await (await request.get(`/api/receipts/${receipt.commandId}`)).json();
    }
  }
});
type Page = import("@playwright/test").Page;
/** Connected: the providers set up, each opening its own dialog. */
const yours = (page: Page) => page.getByRole("region", { name: "Connected" });
/** A provider's row in Connected. */
const summary = (page: Page, name = provider) => yours(page).getByRole("button", { name: new RegExp(`^${name}`) });
/** The Connect action. */
const add = (page: Page) => yours(page).getByRole("button", { name: "Connect a provider" });
/** Opens a provider: its own dialog once set up, otherwise chosen in Connect a provider. */
async function expand(page: Page, name = provider) {
  if (await summary(page, name).count()) {
    await summary(page, name).click();
    await expect(page.getByRole("dialog", { name })).toBeVisible();
    return;
  }
  await add(page).click();
  const dialog = page.getByRole("dialog", { name: "Connect a provider" });
  await dialog.getByRole("textbox", { name: "Search providers" }).fill(name);
  await dialog.getByRole("button", { name: new RegExp(`^${name}`) }).click();
}
const signIn = (page: Page, name = provider) => page.getByRole("region", { name: `Sign in to ${name}`, exact: true });
/** Choose your models: a provider's catalogue with a tick per model (in its dialog, or Add). */
const modelsOf = (page: Page) => page.getByRole("dialog").getByRole("region", { name: "Choose your models", exact: true });
/** Chat models in Settings: the person's own, each with its thinking and Make default. */
const yourModels = (page: Page) => page.getByRole("region", { name: "Chat models" });
async function openLocal(page: import("@playwright/test").Page, by: "address" | "sidebar" = "address") {
  if (by === "address") await page.goto("/#/settings/providers");
  else {
    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await page.getByRole("navigation", { name: "Settings sections" }).getByRole("link", { name: "Providers & models" }).click();
  }
  await expect(yours(page)).toBeVisible();
}
/** Signs in with a key: pasted on the sign-in screen, kept in Secrets, never shown again. */
async function login(page: import("@playwright/test").Page, options: { keepOpen?: boolean } = {}) {
  await expand(page);
  const dialog = signIn(page);
  await dialog.getByRole("button", { name: "Use an API key instead" }).click();
  const paste = dialog.getByRole("textbox", { name: `${provider} API key` });
  await expect(paste).toBeFocused();
  await expect(paste).toHaveAttribute("type", "password");
  await paste.fill("TEST-ONLY-NOT-REAL");
  await paste.press("Enter");
  // It finishes on Connected, saying how.
  await expect(page.getByRole("dialog").getByText(`Connected to ${provider}`)).toBeVisible();
  await expect(page.getByRole("dialog").getByText(new RegExp(`API key · ${keyName}`))).toBeVisible();
  await expect(page.getByRole("dialog")).not.toContainText("TEST-ONLY-NOT-REAL");
  // It goes on to choosing models: the few the pickers will offer.
  await expect(modelsOf(page)).toBeVisible();
  if (options.keepOpen) return;
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(summary(page)).toBeVisible();
}

hostedTest(
  "connecting ends on choosing models; Make default accepts physical pointer clicks at narrow and wide widths",
  async ({ page, request }) => {
    await openLocal(page);
    await login(page, { keepOpen: true });
    // The first model ticked becomes the default: there is always one.
    const choose = modelsOf(page);
    await choose.getByRole("checkbox", { name: /deterministic/i }).check();
    await expect.poll(async () => (await (await request.get("/api/providers")).json()).defaultModel?.id).toBe("deterministic");
    await choose.getByRole("checkbox", { name: /second/i }).check();
    await expect.poll(async () => (await (await request.get("/api/providers")).json()).models.length).toBe(2);
    await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      const make = yourModels(page).getByRole("button", { name: "Make default" });
      await expect(make).toHaveCount(1);
      await make.hover();
      const point = await make.evaluate((element) => {
        const box = element.getBoundingClientRect();
        const x = box.left + box.width / 2,
          y = box.top + box.height / 2;
        return { x, y, hit: element.contains(document.elementFromPoint(x, y)) };
      });
      expect(point.hit).toBe(true);
      const before = (await (await request.get("/api/providers")).json()).defaultModel?.id;
      const saved = page.waitForResponse((r) => r.url().endsWith("/api/providers/default") && r.request().method() === "POST");
      await page.mouse.click(point.x, point.y);
      expect((await saved).ok()).toBe(true);
      await expect
        .poll(async () => (await (await request.get("/api/providers")).json()).defaultModel?.id)
        .toBe(before === "deterministic" ? "second" : "deterministic");
    }
  },
);

test("ProvidersPage: real native key persistence, shared Ask model, durable default and unchanged existing session", async ({
  page,
  request,
  context,
}, info) => {
  const external: string[] = [];
  context.on("request", (r) => {
    if (!new URL(r.url()).hostname.match(/^(127\.0\.0\.1|localhost)$/)) external.push(r.url());
  });
  // A new session's draft waits while its model is set up in Settings.
  await page.goto("/#/new");
  const ask = page.getByRole("textbox", { name: "Ask anything", exact: true });
  await ask.fill("Keep shared Ask draft");
  await openLocal(page, "sidebar");
  await login(page);
  await expect(add(page)).toBeFocused();
  await expect(summary(page)).toContainText("Key from");
  for (const width of [390, 1920, 3840]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1200 });
    await page.screenshot({
      path: info.outputPath(`saved-sign-in-${width}.png`),
      fullPage: true,
      animations: "disabled",
    });
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expand(page);
  const models = modelsOf(page);
  // Search appears only for long model lists; the fixture has two models. The first ticked is the default.
  const deterministic = models.getByRole("checkbox", { name: /deterministic/i });
  await deterministic.check();
  await expect(deterministic).toBeChecked();
  await expect(models.getByText("Default", { exact: true })).toBeVisible();
  await models.getByRole("checkbox", { name: /second/i }).check();
  await expect(models.getByRole("button", { name: "Make default" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await newSession(page);
  await expect(ask).toHaveText("Keep shared Ask draft");
  await expect(page.getByRole("button", { name: /^Model: Deterministic/ })).toBeVisible();
  await ask.fill("first catalog session");
  await ask.press("Enter");
  await expect(page.getByText("local:first catalog session", { exact: true })).toBeVisible();
  const a = await shownSession(page);
  await page.goto("/#/settings/providers");
  await yourModels(page).getByRole("button", { name: "Make default" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Default saved" })).toBeVisible();
  expect((await (await request.get(`/api/sessions/${a}`)).json()).model.id).toBe("deterministic");
  await page.reload();
  await expect(yourModels(page).getByText("Default", { exact: true })).toBeVisible();
  expect((await (await request.get("/api/providers")).json()).defaultModel.id).toBe("second");
  await expand(page);
  // Stop using the key: the provider has none, and its saved default is kept but not available.
  await page.getByRole("button", { name: `${provider} API key: ${keyName}` }).click();
  await page.getByRole("button", { name: "Remove from this setting" }).click();
  await page.keyboard.press("Escape");
  await expect(yourModels(page).getByText("! Not available").first()).toBeVisible();
  expect((await (await request.get("/api/providers")).json()).defaultModel.id).toBe("second");
  expect((await (await request.get(`/api/sessions/${a}`)).json()).model.id).toBe("deterministic");
  // Browser storage holds nothing of the session: the address says which one is open.
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
  expect(external).toEqual([]);
});

test("Sign-in: a provider's own steps, safe links, blank answers, a choice, Escape and return focus", async ({ page }) => {
  await openLocal(page);
  const trigger = add(page);
  await expand(page);
  const dialog = signIn(page);
  // The provider's own sign-in starts as soon as it shows.
  // A device code shows as its characters, with one button that copies it and opens the page.
  await expect(dialog.getByLabel("Code LOCAL-CODE")).toBeVisible();
  for (const link of await dialog.getByRole("link").all()) {
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(await link.getAttribute("href")).toMatch(/^https:/);
  }
  // A question may be answered blank (Copilot's "blank for github.com").
  await expect(dialog.getByLabel("Local project", { exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  const region = dialog.getByRole("group", { name: "Local region" });
  await expect(region.getByRole("button", { name: "Local" })).toBeFocused();
  await region.getByRole("button", { name: "Local" }).click();
  await expect(dialog.getByLabel("Local manual code", { exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(summary(page)).toHaveCount(0);
});

for (const width of [1920, 3840, 390])
  test(`ProvidersPage: approved shared shell and actual assets at ${width}px`, async ({ page, context }, info) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1200 });
    const external: string[] = [];
    context.on("request", (r) => {
      if (!new URL(r.url()).hostname.match(/^(127\.0\.0\.1|localhost)$/)) external.push(r.url());
    });
    await page.goto("/#/settings/providers");
    await expect(yours(page)).toBeVisible();
    // One message box, and only where a session starts or is replied to: none in Settings.
    await expect(page.getByRole("form", { name: "New session" })).toHaveCount(0);
    await expect(page.getByText(/Design preview|simulator|simulated|Verified ·/)).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({
      path: info.outputPath(`providers-${width}.png`),
      fullPage: width === 390,
    });
    await expand(page, "Anthropic");
    await expect(signIn(page, "Anthropic")).toBeVisible();
    await expect(signIn(page, "Anthropic").getByRole("alert")).toContainText("known security problem");
    await page.screenshot({
      path: info.outputPath(`gate-dialog-${width}.png`),
    });
    await page.keyboard.press("Escape");
    await expect(add(page)).toBeFocused();
    await add(page).click();
    if (width === 390) {
      // On a phone the dialog is the whole screen, and the list of providers reaches its bottom.
      const list = await page.getByRole("list", { name: "Providers" }).boundingBox();
      expect(list!.y + list!.height).toBeGreaterThan(844 - 48);
    }
    await page.getByRole("textbox", { name: "Search providers" }).fill("no-such-provider");
    await expect(page.getByText(/No matching providers/)).toBeVisible();
    await page.keyboard.press("Escape");
    expect(external).toEqual([]);
  });

test("ProvidersPage: unavailable catalog retry and delayed dialog start cannot leak owner capability after dismissal", async ({ page }) => {
  let fail = true;
  // The catalog read and the page's own read with `?check`: both fail until retried.
  await page.route(/\/api\/providers(\?check)?$/, (route) => (fail ? route.abort() : route.continue()));
  await page.goto("/#/settings/providers");
  await expect(page.getByRole("alert")).toContainText("Provider settings unavailable");
  fail = false;
  await page.getByRole("button", { name: "Reload status" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/providers/auth/start", async (route) => {
    const response = await route.fetch();
    await delayed;
    await route.fulfill({ response });
  });
  // Its own sign-in starts as soon as it shows; closing before the start answers cancels it.
  await expand(page);
  await expect(signIn(page)).toBeVisible();
  const cancelled = page.waitForResponse((response) => response.url().endsWith("/api/providers/auth/cancel"));
  await page.keyboard.press("Escape");
  release();
  expect((await cancelled).status()).toBe(200);
  await page.unroute("**/api/providers/auth/start");
  await login(page); // Native provider lock must have been released by cancellation of the late response.
});

test("Sign-in on a phone: blank answers are accepted by keyboard and the sign-in saves", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openLocal(page);
  await expand(page);
  const dialog = signIn(page);
  await expect(dialog.getByLabel("Local project", { exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await dialog.getByRole("group", { name: "Local region" }).getByRole("button", { name: "Local" }).click();
  await expect(dialog.getByLabel("Local manual code", { exact: true })).toBeFocused();
  await page.screenshot({ path: info.outputPath("blank-manual-390.png") });
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toContainText(`Connected to ${provider}`);
  await expect(summary(page)).toBeVisible();
  // Focus goes back to what opened the dialog.
  await page.keyboard.press("Escape");
  await expect(add(page)).toBeFocused();
});

test("Your own server: connected in steps from Connect, its models chosen like any provider's, then removed", async ({ page, request }) => {
  // A model server on this computer that speaks the OpenAI format, as Ollama or LM Studio do.
  const { createServer } = await import("node:http");
  const server = createServer((req, res) => {
    res.writeHead(req.url === "/v1/models" ? 200 : 404, { "content-type": "application/json" });
    res.end(JSON.stringify(req.url === "/v1/models" ? { object: "list", data: [{ id: "small-chat", object: "model" }] } : {}));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = `127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    await openLocal(page);
    await add(page).click();
    const dialog = page.getByRole("dialog", { name: "Connect a provider" });
    // Found by what people call it.
    await dialog.getByRole("textbox", { name: "Search providers" }).fill("ollama");
    await dialog.getByRole("button", { name: /^Your own server/ }).click();
    const steps = page.getByRole("region", { name: "Connect your own server" });
    const where = steps.getByRole("textbox", { name: "Server address" });
    await expect(where).toBeFocused();
    // Nothing there: it says why, and asks again.
    await where.fill("127.0.0.1:1");
    await where.press("Enter");
    await expect(steps.getByText(/Nothing answered at http:\/\/127\.0\.0\.1:1\/v1/)).toBeVisible();
    await steps.getByRole("textbox", { name: "Server address" }).fill(address);
    await steps.getByRole("textbox", { name: "Server address" }).press("Enter");
    await expect(steps.getByText(`Found 1 model at http://${address}/v1.`)).toBeVisible();
    const name = steps.getByRole("textbox", { name: "What should PiSpark call it?" });
    await name.fill("Test box");
    await name.press("Enter");
    // It finishes like any provider: connected, then its models to choose.
    await expect(page.getByRole("dialog").getByText("Connected to Test box")).toBeVisible();
    await modelsOf(page)
      .getByRole("checkbox", { name: /small-chat/ })
      .check();
    await expect.poll(async () => (await (await request.get("/api/providers")).json()).defaultModel?.id).toBe("small-chat");
    await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
    await expect(summary(page, "Test box")).toContainText(address);

    // Its own dialog: where it is, its key, and Remove.
    await expand(page, "Test box");
    await expect(page.getByRole("dialog", { name: "Test box" }).getByText(`http://${address}/v1`)).toBeVisible();
    await page.getByRole("button", { name: "Remove Test box" }).click();
    await page.getByRole("button", { name: "Confirm remove Test box" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(summary(page, "Test box")).toHaveCount(0);
    expect((await (await request.get("/api/providers")).json()).models).toEqual([]);
  } finally {
    await request.post("/api/providers/logout", { data: { provider: "server-test-box" } });
    server.close();
  }
});

test("Your own server with no chat models: it connects without choosing any, and says what it offers", async ({ page, request }) => {
  // A speech-only server, as llama-swap lists one.
  const { createServer } = await import("node:http");
  const server = createServer((req, res) => {
    res.writeHead(req.url === "/v1/models" ? 200 : 404, { "content-type": "application/json" });
    res.end(
      JSON.stringify(
        req.url === "/v1/models"
          ? {
              object: "list",
              data: [{ id: "whisper", object: "model", owned_by: "llama-swap", meta: { llamaswap: { kind: "speech-to-text" } } }],
            }
          : {},
      ),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = `127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    await openLocal(page);
    await add(page).click();
    await page
      .getByRole("dialog", { name: "Connect a provider" })
      .getByRole("button", { name: /^Your own server/ })
      .click();
    const steps = page.getByRole("region", { name: "Connect your own server" });
    await steps.getByRole("textbox", { name: "Server address" }).fill(address);
    await steps.getByRole("textbox", { name: "Server address" }).press("Enter");
    await steps.getByRole("textbox", { name: "What should PiSpark call it?" }).fill("Ears");
    await steps.getByRole("textbox", { name: "What should PiSpark call it?" }).press("Enter");
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Connected to Ears")).toBeVisible();
    await expect(dialog.getByText("Its models: Speech to text", { exact: true })).toBeVisible();
    await expect(modelsOf(page)).toHaveCount(0);
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(summary(page, "Ears")).toBeVisible();
  } finally {
    await request.post("/api/providers/logout", { data: { provider: "server-ears" } });
    server.close();
  }
});

test("choosing models: checkboxes by keyboard, a model that can't run can't be ticked, a failed save says so and focus returns", async ({
  page,
  request,
}) => {
  await openLocal(page);
  await login(page);
  // Add only an unavailable display fixture between two actual local provider models, in either read.
  await page.route(/\/api\/providers(\?check)?$/, async (route) => {
    const response = await route.fetch(),
      catalog = await response.json();
    const local = catalog.providers.find((p: { id: string }) => p.id === id);
    local.models.splice(1, 0, {
      ...local.models[0],
      id: "unavailable-display-fixture",
      name: "Unavailable display fixture",
      available: false,
    });
    await route.fulfill({ response, json: catalog });
  });
  await page.reload();
  const trigger = summary(page);
  // Settings loads when first shown: wait for the provider before choosing how to open it.
  await expect(trigger).toBeVisible();
  await expand(page);
  const boxes = modelsOf(page).getByRole("checkbox");
  await expect(boxes).toHaveCount(3);
  await expect(boxes.nth(1)).toBeDisabled();
  let writes = 0;
  page.on("request", (req) => {
    if (req.url().endsWith("/api/providers/models") && req.method() === "POST") writes++;
  });
  await boxes.nth(0).focus();
  expect(writes).toBe(0);
  await page.keyboard.press("Space");
  await expect(boxes.nth(0)).toBeChecked();
  await expect.poll(() => writes).toBe(1);
  await expect(boxes.nth(2)).toBeEnabled();
  await boxes.nth(2).focus();
  await page.keyboard.press("Space");
  await expect(boxes.nth(2)).toBeChecked();
  await expect.poll(() => writes).toBe(2);
  expect((await (await request.get("/api/providers")).json()).defaultModel.id).toBe("deterministic");
  await page.route("**/api/providers/models", (route) => route.fulfill({ status: 500, json: { error: "provider-storage" } }));
  // While a save runs the boxes wait; the next one is taken once it is done.
  await expect(boxes.nth(2)).toBeEnabled();
  await boxes.nth(2).focus();
  await page.keyboard.press("Space");
  await expect.poll(() => writes).toBe(3);
  await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
  expect((await (await request.get("/api/providers")).json()).models.length).toBe(2);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});

// Its own server: the shared one keeps its sign-in for the files that follow.
hostedTest(
  "opening Providers checks saved sign-ins: one that no longer works says so, and its dialog asks to sign in again",
  async ({ page }) => {
    // The server's check is covered by its own test; here its answer is that the saved sign-in failed.
    // The provider has a saved sign-in; the check (only when asked) finds it no longer works.
    await page.route(
      (url) => url.pathname === "/api/providers",
      async (route) => {
        const response = await route.fetch();
        const catalog = await response.json();
        const checked = new URL(route.request().url()).search === "?check";
        for (const each of catalog.providers)
          if (each.id === id) Object.assign(each, { configured: true, stored: true, ...(checked ? { health: "expired" } : {}) });
        await route.fulfill({ response, json: catalog });
      },
    );
    await page.goto("/#/settings/providers");
    const row = summary(page);
    await expect(row).toContainText("! Sign-in expired");
    await row.click();
    await expect(
      page.getByRole("dialog", { name: provider }).getByRole("status").filter({ hasText: "The saved sign-in no longer works." }),
    ).toBeVisible();
  },
);
