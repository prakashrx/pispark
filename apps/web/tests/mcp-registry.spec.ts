import { expect, type Page } from "@playwright/test";
import { hostedTest as test } from "./isolated-host";

const linear = {
  name: "app.linear/linear",
  title: "Linear",
  description: "Issues, projects and cycles.",
  version: "1.2.0",
  publisher: "linear.app",
  verified: true,
  runs: "hosted",
  where: "https://mcp.linear.app/mcp",
  source: "https://github.com/linear/linear-mcp",
  needs: [],
};
const supabase = {
  ...linear,
  name: "com.supabase/mcp",
  title: "Supabase",
  description: "Your database.",
  publisher: "supabase.com",
  runs: "npm",
  where: "@supabase/mcp-server-supabase",
  needs: [{ name: "SUPABASE_ACCESS_TOKEN", description: "Your token" }],
};
const copy = { ...linear, name: "io.github.someone/linear-copy", title: "Linear copy", publisher: "github.com/someone", verified: false };

/** The registry as this host's server would answer for it: the test never reaches the web. */
async function registry(page: Page) {
  const asked: { path: string; body: unknown }[] = [];
  await page.route("**/api/mcp/registry**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.includes("/icon/")) return route.fulfill({ status: 204 });
    const body = route.request().postDataJSON();
    asked.push({ path: url.pathname, body });
    if (url.pathname.endsWith("/picks")) return route.fulfill({ json: { groups: [{ title: "Code", servers: [linear, supabase] }] } });
    if (url.pathname.endsWith("/add"))
      return route.fulfill({
        json: {
          added: "linear",
          servers: [{ name: "linear", url: linear.where, description: linear.description, on: true, state: { kind: "unchecked" } }],
        },
      });
    return route.fulfill({ json: { servers: [linear, copy] } });
  });
  return asked;
}

test("Extensions & MCP lists what agents can use, offers picks from the registry, searches it and adds a server", async ({ page }) => {
  const asked = await registry(page);
  await page.goto("/#/settings/extensions");

  // One list of yours; picks from the registry as tiles.
  await expect(page.getByRole("heading", { name: "Yours" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Add more" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Linear/ })).toBeVisible();

  // Words with nothing of yours offer the registry; Enter opens it on those words.
  const find = page.getByRole("textbox", { name: "Find, or paste a server's address or JSON to add it" });
  await find.fill("linear");
  await expect(page.getByRole("button", { name: "Search the MCP Registry for “linear”" })).toBeVisible();
  await find.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Add an MCP server" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Search the MCP Registry" })).toHaveValue("linear");
  const results = dialog.getByRole("list", { name: "Servers in the MCP Registry" });
  await expect(results.getByRole("button")).toHaveCount(2);
  expect(asked.some((a) => a.path.endsWith("/registry") && (a.body as { query: string }).query === "linear")).toBe(true);

  // A server opens on who made it and where it runs; focus goes to the way back; Back returns.
  await results.getByRole("button", { name: /^Linear copy/ }).click();
  await expect(page.getByRole("dialog", { name: "Linear copy" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Back" })).toBeFocused();
  await expect(page.getByText("github.com/someone (the GitHub account that published it)")).toBeVisible();
  await page.getByRole("button", { name: "Back" }).click();
  await results.getByRole("button", { name: /^Linear linear\.app/ }).click();
  await expect(page.getByText("linear.app (the registry checked they own this domain)")).toBeVisible();

  // Add sets it up and shows it among yours, opened.
  await page.getByRole("button", { name: "Add Linear" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("switch", { name: "Use linear for every agent" })).toBeChecked();
  expect(asked.find((a) => a.path.endsWith("/add"))?.body).toEqual({ name: "app.linear/linear" });
});

test("a server that needs a key asks for it in place; Escape closes Browse all", async ({ page }) => {
  await registry(page);
  await page.goto("/#/settings/extensions");
  await page.getByRole("button", { name: /^Supabase/ }).click();
  const dialog = page.getByRole("dialog", { name: "Supabase" });
  await expect(dialog.getByText("SUPABASE_ACCESS_TOKEN")).toBeVisible();
  await expect(dialog.getByPlaceholder("Paste it here, or add it to Secrets later")).toBeVisible();
  await expect(dialog.getByText(/It runs on the computer PiSpark runs on/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("button", { name: "Browse all" }).click();
  await expect(page.getByRole("dialog", { name: "Add an MCP server" }).getByRole("region", { name: "Code" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
