import assert from "node:assert/strict";
import { test } from "node:test";
import { SessionRuntime } from "../src/core/runtime/session-runtime.js";
import { resolveSetup, viewAgent } from "../src/core/agents/resolve.js";
import { ToolDiscovery } from "../src/core/runtime/tool-discovery.js";
import { declaredSettings } from "../src/core/agents/extension-settings.js";
import { standardDefault, testHome } from "./fixtures/home.js";

const GREET = `export default (pi) => pi.registerTool({
  name: "greet", label: "Greet", description: "Says hello.",
  parameters: { type: "object", properties: {} },
  execute: async () => ({ content: [{ type: "text", text: "hello" }], details: undefined }),
});`;

test("an agent's tools are found by loading its extensions, grouped PiSpark first", async () => {
  const h = await testHome("pispark-tools-");
  await standardDefault(h.home);
  await h.agent("helper", { name: "Helper", off: ["tool:pispark_schedule", "tool:gone"] }, { "extensions/greet.mjs": GREET });
  const runtime = new SessionRuntime({ ...h.configuration, wakeTickMs: 0 });
  try {
    const target = { agent: "helper" };
    const discovered = await runtime.discoverTools(target);
    assert.equal(discovered?.incomplete, false);
    const view = viewAgent(runtime.agents, target, discovered);
    const row = (name: string) => view.tools.find((tool) => tool.name === name)!;

    // PiSpark: Pi's built-in tools, then PiSpark's own, found in its built-in extension.
    const core = view.tools.filter((tool) => tool.source?.kind === "core").map((tool) => tool.name);
    assert.deepEqual(core.slice(0, 2), ["read", "bash"]);
    assert.ok(core.includes("pispark_set_title") && core.includes("pispark_schedule"));
    // Pi's own built-in extensions count as core and are on unless switched off.
    assert.ok(core.includes("codemode") && core.includes("tool_search"));
    assert.equal(row("codemode").on, true);
    assert.equal(row("pispark_set_title").label, "Set session title");
    assert.equal(row("pispark_set_title").on, true);
    assert.equal(row("pispark_schedule").on, false);
    // The agent's extension, as its own group; a switch naming nothing provided comes last.
    assert.deepEqual(row("greet").source, { kind: "extension", name: "greet" });
    assert.deepEqual([row("greet").label, row("greet").on], ["Greet", true]);
    assert.equal(row("gone").source, undefined);
    assert.equal(view.tools.at(-1)!.name, "gone");

    // An agent that cannot be resolved lists nothing; its view says why.
    assert.equal(await runtime.discoverTools({ agent: "missing" }), undefined);
  } finally {
    await runtime.shutdown();
    await h.remove();
  }
});

test("tools a running session had (such as an MCP server's) are remembered for the editor", async () => {
  const h = await testHome("pispark-tools-seen-");
  await standardDefault(h.home);
  await h.agent("helper", { name: "Helper" }, { "extensions/greet.mjs": GREET });
  const runtime = new SessionRuntime({ ...h.configuration, wakeTickMs: 0 });
  const discovery = new ToolDiscovery(h.home);
  try {
    const setup = resolveSetup(runtime.agents, { agent: "helper" });
    assert.ok(!(await discovery.tools(setup)).tools.some((tool) => tool.name === "mcp__github__search"));
    discovery.remember(setup.fingerprint, setup.extensionPaths, [
      { name: "read", sourceInfo: { path: "builtin:read" } },
      { name: "greet", sourceInfo: { path: setup.extensionPaths.at(-1)! } },
      { name: "mcp__github__search", description: "Search GitHub." },
    ]);
    const tools = (await discovery.tools(setup)).tools;
    assert.deepEqual(tools.find((tool) => tool.name === "mcp__github__search")?.source, { kind: "mcp", name: "github" });
    // Known ones are not listed twice; Pi's own are not remembered.
    assert.equal(tools.filter((tool) => tool.name === "greet").length, 1);
    assert.ok(!tools.some((tool) => tool.name === "read"));
  } finally {
    await runtime.shutdown();
    await h.remove();
  }
});

test("an extension fills in a choice of its own: loaded without a session and asked when the setting is shown", async () => {
  const h = await testHome("pispark-choices-");
  await standardDefault(h.home);
  const folder = await h.agent(
    "talker",
    { name: "Talker" },
    {
      "extensions/talk/package.json": JSON.stringify({
        type: "module",
        pispark: { settings: { model: { type: "choice", label: "Model" }, mode: { type: "choice", options: [] } } },
      }),
      "extensions/talk/index.mjs": `import { extension } from "@pispark/extension";
export default extension((pi, pispark) => {
  pispark.settings.choices("model", async () => {
    const models = await pispark.models.getAvailableOfType("automatic-speech-recognition");
    return [{ value: "a/one", label: "One", group: "A" }, { bad: true }, ...models.map((m) => ({ value: m.id, label: m.name }))];
  });
});`,
    },
  );
  const discovery = new ToolDiscovery(h.home);
  const location = `${folder}/extensions/talk/index.mjs`;
  // Declared without options, the choice is the extension's to fill in; an empty list declares nothing.
  assert.deepEqual(declaredSettings(location), [{ name: "model", type: "choice", label: "Model", supplied: true }]);
  // No providers here: the models list is empty, and the extension's own options come through, checked.
  assert.deepEqual(await discovery.choices(location, "model"), [{ value: "a/one", label: "One", group: "A" }]);
  // A setting it fills nothing in for has no options.
  assert.equal(await discovery.choices(location, "other"), undefined);
});
