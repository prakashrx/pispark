import assert from "node:assert/strict";
import test from "node:test";
import { headline } from "../src/core/extensions/extension-ui.js";
import { styledLines, tidy, webTheme } from "../src/core/extensions/styled-text.js";
import { SessionRuntime } from "../src/core/runtime/session-runtime.js";
import { testHome } from "./fixtures/home.js";

test("styled text: Pi theme colors become PiSpark roles; raw colors, links and layout survive", () => {
  const t = webTheme;
  assert.deepEqual(styledLines(`${t.fg("accent", "a")} ${t.bold(t.fg("error", "b"))}`), [
    [{ text: "a", fg: "accent" }, { text: " " }, { text: "b", fg: "danger", bold: true }],
  ]);
  assert.deepEqual(styledLines(t.bg("selectedBg", t.fg("dim", "x"))), [[{ text: "x", fg: "subtle", bg: "selected" }]]);
  assert.deepEqual(styledLines("\x1b[31mred\x1b[0m \x1b[38;2;16;32;48mrgb\x1b[39m\x1b[38;5;196m!"), [
    [{ text: "red", fg: "danger" }, { text: " " }, { text: "rgb", fg: "#102030" }, { text: "!", fg: "#ff0000" }],
  ]);
  assert.deepEqual(styledLines("\x1b]8;;https://pi.dev\x07site\x1b]8;;\x07\x1b[2K x\ty\x1b_pi:c\x07"), [
    [{ text: "site", link: "https://pi.dev" }, { text: " x	y" }],
  ]);
  assert.deepEqual(styledLines("\x1b]8;;javascript:alert(1)\x07no\x1b]8;;\x07"), [[{ text: "no" }]]);
  assert.deepEqual(tidy(styledLines(["", "  one   ", "    two", ""])), [[{ text: "one" }], [{ text: "  two" }]]);
  assert.equal(styledLines("x".repeat(1000))[0]![0]!.text.length, 400);
  assert.equal(styledLines("\n".repeat(1000)).length, 200);
});

test("a question's headline: its first line with text, trimmed, without a closing colon, at most 120 characters", () => {
  assert.equal(headline("\n  Delete 3 files?\nThey go to the bin."), "Delete 3 files?");
  assert.equal(headline("  Dangerous command :\r\nrm -rf build"), "Dangerous command");
  assert.equal(headline("Time: 3:00"), "Time: 3:00");
  assert.equal(headline("x".repeat(130)), `${"x".repeat(119)}…`);
  assert.equal(headline("x".repeat(120)), "x".repeat(120));
  assert.equal(headline(" \n "), "");
});

const RENDERING = `
import { Text } from "@earendil-works/pi-tui";
export default function (pi) {
  pi.registerTool({
    name: "shout",
    label: "Shout",
    description: "Shout a word",
    parameters: { type: "object", properties: { word: { type: "string" } }, required: ["word"] },
    async execute(_id, params) {
      return { content: [{ type: "text", text: params.word.toUpperCase() }], details: {} };
    },
    renderCall: (args, theme) => new Text(theme.bold("shout ") + theme.fg("accent", args.word), 0, 0),
    renderResult: (result, _options, theme) => new Text(theme.fg("success", result.content[0].text), 0, 0),
  });
  pi.registerMessageRenderer("card", (message, _options, theme) =>
    new Text(theme.fg("accent", "[card]") + " " + message.content, 0, 0));
  pi.registerEntryRenderer("note", (entry, _options, theme) =>
    new Text(theme.fg("muted", "note: " + entry.data.text), 1, 1));
  pi.registerCommand("note", { handler: async (args) => pi.appendEntry("note", { text: args.trim() }) });
  pi.registerCommand("card", {
    handler: async (args) => {
      pi.sendMessage({ customType: "card", content: args.trim(), display: true });
      pi.sendMessage({ customType: "secret", content: "not for display", display: false });
    },
  });
}
`;

test("extension renderers draw tool calls and results, custom messages and entries without a terminal", async () => {
  const h = await testHome("pispark-render-");
  try {
    await h.agent("default", { name: "Default" }, { "extensions/render.mjs": RENDERING });
    h.provider.automatic = true;
    const runtime = new SessionRuntime(h.configuration);
    const session = await runtime.create({ folder: await h.folder("work") });
    await runtime.start(session.id, 'tool:shout:{"word":"hi"}').completion;
    await runtime.start(session.id, "/note saved").completion;
    await runtime.start(session.id, "/card shown").completion;
    const { items, head } = runtime.items(session.id, {});
    const tool = items.find((m) => m.role === "toolResult");
    assert.deepEqual(tool?.rendered, {
      call: [
        [
          { text: "shout ", bold: true },
          { text: "hi", fg: "accent" },
        ],
      ],
      body: [[{ text: "HI", fg: "success" }]],
    });
    // Entries are items in the order Pi appended them; messages marked display: false stay hidden.
    assert.deepEqual(
      items.map((m) => m.role),
      ["user", "assistant", "toolResult", "assistant", "entry", "custom"],
    );
    const [entry, custom] = items.slice(-2);
    assert.deepEqual(entry!.rendered?.body, [[{ text: "note: saved", fg: "muted" }]]);
    assert.deepEqual(custom!.rendered?.body, [[{ text: "[card]", fg: "accent" }, { text: " shown" }]]);
    assert.equal(typeof head, "string"); // the session's last entry, shown or not
    assert(items.every((m) => m.id && m.key));
    await runtime.shutdown();
  } finally {
    await h.remove();
  }
});
