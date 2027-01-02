import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { QUIET_MS, Turns } from "../../../plugins/extensions/browser/turns.js";
import { liveTests } from "./fixtures/browser.js";

const live = liveTests();

test("the agent waits while the person uses the page, and for as long as it is paused", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const turns = new Turns();
  const told: string[] = [];
  turns.onChange = () => told.push(turns.now);
  let free = false;
  const wait = () => {
    free = false;
    void turns.free().then(() => (free = true));
  };
  const now = async () => {
    for (let n = 0; n < 5; n++) await Promise.resolve();
    return free;
  };
  wait();
  assert.equal(await now(), true, "nobody is there");

  turns.hold();
  wait();
  assert.equal(await now(), false, "a finger is down");
  turns.release();
  assert.equal(await now(), true);
  assert.deepEqual(told, [], "a scroll is not a turn");

  turns.used();
  wait();
  t.mock.timers.tick(QUIET_MS - 1);
  turns.used();
  t.mock.timers.tick(QUIET_MS - 1);
  assert.equal(await now(), false, "each use starts the quiet anew");
  t.mock.timers.tick(1);
  assert.equal(await now(), true);

  turns.pause(true);
  wait();
  turns.used();
  turns.leave();
  assert.equal(await now(), false, "paused, even when they have left");
  turns.pause(false);
  assert.equal(await now(), true);
  assert.deepEqual(told, ["person", "agent", "paused", "agent"]);
});

live("the person's touch holds the agent, which does not act on a page it has not seen", async ({ tools, origin }) => {
  await tools.run("open", { url: `${origin}/kit` });
  const line = tools.line();
  const [note, button] = [await tools.middle("#note"), await tools.middle("button")];
  line.say({ on: "touchStart", ...button });
  line.say({ on: "touchCancel", ...button });
  await line.tap(note);
  line.say({ on: "type", text: "hi" });
  await setTimeout(100);
  assert.equal(tools.view()!.props!.turn, "person");
  let acted = false;
  const acting = tools.run("act", { action: "fill", target: "#note", value: "mine" }).finally(() => (acted = true));
  await setTimeout(1_500);
  assert.equal(acted, false);
  line.closed();
  const { text, details } = await acting;
  assert.match(text, /^Not done: the person used the page first\.[^]*clicked textbox "Note"; typed\.[^]*textbox "Note"[^\n]*: hi/);
  assert.ok(details!.yours && !details!.step);

  const again = await tools.run("act", { action: "fill", target: "#note", value: "mine" });
  assert.match(again.text, /textbox "Note"[^\n]*: mine/, "then it goes on");
  const { pointer } = tools.view()!.props!;
  assert.deepEqual(pointer, { x: Math.round(note.x), y: Math.round(note.y) }, "its pointer went there");
});

live("paused, the agent waits until it may carry on, and a stop ends the wait", async ({ tools }) => {
  const { pause } = tools.view()!.calls!;
  await pause!(true);
  assert.equal(tools.view()!.props!.turn, "paused");
  const stop = new AbortController();
  const stopped = assert.rejects(tools.run("look", {}, stop.signal), /Stopped/);
  stop.abort();
  await stopped;
  const looking = tools.run("look", {});
  await pause!(false);
  assert.match((await looking).text, /Page: Kit/);
  await pause!(true);
  void tools.hear("agent_start");
  assert.equal(tools.view()!.props!.turn, "agent", "a pause ends with the work it was for");
});
