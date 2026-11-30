import { expect, test } from "vitest";
import { askForReplyBox } from "./reply-box.svelte";

test("one message box on screen: the first to ask has it, a session's own screen comes first, and the next takes over", () => {
  const first = askForReplyBox();
  const second = askForReplyBox();
  expect([first.given, second.given]).toEqual([true, false]);
  // A session's screen shows its reply box: a conversation placed beside it has none.
  const screen = askForReplyBox(true);
  expect([screen.given, first.given, second.given]).toEqual([true, false, false]);
  screen.release();
  expect([first.given, second.given]).toEqual([true, false]);
  // The one that had it leaves: the next has it. Leaving twice changes nothing.
  first.release();
  first.release();
  expect([first.given, second.given]).toEqual([false, true]);
  second.release();
  expect(askForReplyBox().given).toBe(true);
});
