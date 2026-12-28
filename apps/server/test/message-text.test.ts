import assert from "node:assert/strict";
import { test } from "node:test";
import { textOf } from "../src/core/runtime/message-text.js";

test("a message's text is its text parts, one per line, trimmed", () => {
  assert.equal(textOf("  hello \n"), "hello");
  const parts = [
    { type: "text", text: "\n first" },
    { type: "thinking", thinking: "hm" },
    { type: "toolCall", id: "1", name: "read", arguments: {} },
    { type: "text", text: "second \n" },
  ];
  assert.equal(textOf(parts), "first\nsecond");
});

test("content without usable text reads as empty", () => {
  for (const content of [undefined, null, 5, {}, [], [null, { type: "text" }, { type: "text", text: 5 }, { type: "image", data: "" }]])
    assert.equal(textOf(content), "");
});
