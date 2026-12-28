import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { setTimeout } from "node:timers/promises";
import { liveTests, session } from "./fixtures/browser.js";

const live = liveTests();

live("the history keeps what was done, and a picture that did not change once", async ({ tools, origin }) => {
  await tools.run("open", { url: `${origin}/kit` });
  const steps = () => tools.view()!.props!.steps;
  // The list keeps the newest thirty, so steps are told apart by their number, not by how many there are.
  const before = steps().at(-1)!.n;
  await tools.run("act", { action: "wait", seconds: 1 });
  await tools.run("act", { action: "run", value: "1 + 1" });
  assert.equal(steps().at(-1)!.n, before, "a pause and a script that changed nothing are not steps");
  await tools.run("act", { action: "click", target: 'button "Soon"' });
  await tools.run("act", { action: "wait", value: "Later" });
  await tools.run("look", { size: "phone" });
  await tools.run("look", { size: "phone" });
  assert.deepEqual(
    steps()
      .filter((step) => step.n > before)
      .map((step) => step.what),
    ['Clicked button "Soon"', 'Waited for "Later"', "Sized to 390×844 (phone)"],
  );
  await tools.run("act", { action: "scroll", value: "top" });
  await tools.run("act", { action: "scroll", value: "top" });
  const [first, second] = steps().slice(-2);
  assert.ok(first && second && first.n !== second.n && first.picture === second.picture, "two steps that look the same share a picture");
  assert.ok(readdirSync(tools.view()!.files!).includes(`step-${second.picture}.jpg`));
  await tools.run("look", { size: "desktop" });
});

live("the person uses the page from the view and points at it, and the agent is told", async ({ tools, origin }) => {
  await tools.run("open", { url: `${origin}/kit` });
  const calls = tools.view()!.calls!;
  const middle = async (selector: string) =>
    JSON.parse(
      (
        await tools.run("act", {
          action: "run",
          value: `JSON.stringify((({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 }))(document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect()))`,
        })
      ).text.split("\n")[1]!,
    ) as { x: number; y: number };
  const [field, button, said] = [await middle("#note"), await middle("button"), await middle("#said")];
  await calls.click!(field);
  await calls.type!("hi");
  await calls.press!("Backspace");
  await assert.rejects(calls.press!("Tab"), /stays with PiSpark/);
  await assert.rejects(calls.click!({ x: "left" }), /Give a point/);

  const pointed = (await calls.point!(button)) as { name: string; words: string; box: { x: number; width: number } };
  assert.equal(pointed.name, 'button "Delete"');
  assert.match(pointed.words, /^\[button "Delete" · body > main > button:nth-of-type\(1\) · 127\.0\.0\.1:\d+\/kit\]$/);
  assert.ok(pointed.box.x < button.x && pointed.box.x + pointed.box.width > button.x, "with where it is, to draw a box around it");
  assert.match(
    ((await calls.point!(said)) as { words: string }).words,
    /^\[paragraph "Keys \d" · #said · /,
    "what has no name of its own is told by its words",
  );

  await calls.go!(`${origin}/next`);
  await calls.back!(undefined);
  await assert.rejects(calls.go!("file:///etc/passwd"), /Only web addresses/);
  assert.deepEqual(
    tools
      .view()!
      .props!.steps.slice(-5)
      .map((step) => step.what),
    ['You clicked textbox "Note"', "You typed", "You pressed Backspace", `You opened ${origin}/next`, "You went back"],
  );
  await calls.watching!(undefined);
  const told = await tools.run("look", { depth: 1 });
  assert.match(
    told.text,
    // Told again only if the view went quiet since an earlier test watched it, which depends on how fast this machine is.
    /^(The person has the Browser view open and sees what you do\.\n)?Since you last looked, the person: clicked textbox "Note"; typed; pressed Backspace; opened http:\/\/127\.0\.0\.1:\d+\/next; went back\.\nPage: Kit\n/,
  );
  assert.doesNotMatch((await tools.run("look", { depth: 1 })).text, /the person/i, "told once");
});

live("an unused browser sleeps: the view and the line stay, and any use wakes it where it was", async ({ tools, origin }) => {
  const line = () => tools.drawn.findLast((each) => each.point === "session.input.above")!;
  assert.ok(line().component && existsSync(line().component!), "one line above the reply box leads to the browser");
  assert.deepEqual(line().props, { url: `${origin}/kit`, asleep: false });
  // The live picture is written a moment after the page is watched.
  while (!tools.view()!.props!.frame) await setTimeout(20);
  const steps = tools.view()!.props!.steps.length;
  await tools.view()!.calls!.sleep!(undefined);
  const asleep = tools.view()!;
  assert.ok(asleep.component && asleep.props?.asleep, "the view stays while the browser sleeps");
  assert.equal(asleep.props.steps.length, steps, "with its steps");
  assert.ok(readdirSync(asleep.files!).includes(`page-${asleep.props.frame}.jpg`), "and the page as it last looked");
  assert.deepEqual(line().props, { url: `${origin}/kit`, asleep: true });

  const woken = await tools.run("look", { depth: 1 });
  assert.match(woken.text, /^The browser had gone to sleep and opened this page again: anything unsaved in it is gone\.\nPage: Kit\n/);
  assert.equal(tools.view()!.props!.asleep, false);
  await tools.view()!.calls!.sleep!(undefined);
  await tools.view()!.calls!.size!("phone");
  assert.deepEqual([tools.view()!.props!.asleep, tools.view()!.props!.size.width], [false, 390], "the person's use wakes it too");
  await tools.view()!.calls!.size!("desktop");
});

live("/browser shows the view, or opens an address in it", async ({ tools, origin, dir }) => {
  const shown = () => tools.offers.filter((offer) => offer.attention).length;
  const before = shown();
  await tools.command("browser");
  assert.equal(shown(), before + 1, "the view asks to be put on screen");
  await tools.command("browser", ` ${origin}/article `);
  assert.equal(tools.view()!.props!.url, `${origin}/article`);
  assert.equal(tools.view()!.props!.steps.at(-1)!.what, `You opened ${origin}/article`);
  await tools.command("browser", "not a web address at all");
  assert.match(tools.notices.at(-1)!, /Give a web address/);

  const fresh = session(dir);
  await fresh.command("browser");
  assert.match(fresh.notices.at(-1)!, /No page is open yet\. Give an address: \/browser localhost:5173/);
  await fresh.run("open", { url: `${origin}/next` });
  await assert.rejects(fresh.run("act", { action: "back" }), /There is no page to go back to\./);
  assert.match((await fresh.run("look", { depth: 1 })).text, /^Page: Next\n/, "the first page has nothing before it, and stays");
  await fresh.end();
});
