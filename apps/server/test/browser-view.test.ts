import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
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
  const [field, button, said] = [await tools.middle("#note"), await tools.middle("button"), await tools.middle("#said")];
  const line = tools.line();
  await line.tap(field);
  line.say({ on: "type", text: "hi" });
  line.say({ on: "press", text: "Backspace" });
  line.say({ on: "press", text: "Tab" });
  assert.throws(() => line.say({ on: "touchStart", x: "left" }), /Give a point/);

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
  const [before, yours] = tools.view()!.props!.steps.slice(-2);
  assert.match(before!.what, /^Opened /);
  assert.equal(yours!.what, "You used the page", "all they did in one go is one step");
  await calls.watching!(undefined);
  const told = await tools.run("look", { depth: 1 });
  assert.match(
    told.text,
    // Told again only if the view went quiet since an earlier test watched it, which depends on how fast this machine is.
    /^(The person has the Browser view open and sees what you do\.\n)?Since you last looked, the person: clicked textbox "Note"; typed; opened http:\/\/127\.0\.0\.1:\d+\/next; went back\.\nPage: Kit\n/,
  );
  assert.equal((told.details!.yours as { picture: number }).picture, yours!.picture, "the conversation shows it before this call");
  assert.doesNotMatch((await tools.run("look", { depth: 1 })).text, /the person/i, "told once");
});

live("a field says what the phone's keyboard says, which may correct what it wrote", async ({ tools, origin }) => {
  await tools.run("open", { url: `${origin}/fields` });
  const line = tools.line();
  const says = async (selector: string, want: string) => {
    for (let tries = 0; ; tries++) {
      const { text } = await tools.run("act", { action: "run", value: `document.querySelector("${selector}").value` });
      if (text.includes(`returned:\n${want}\n`)) return;
      if (tries > 20) assert.fail(`${selector} should say ${JSON.stringify(want)}: ${text}`);
      await setTimeout(50);
    }
  };
  const { field } = await line.tap(await tools.middle("#text"));
  assert.deepEqual([field?.value, field?.lines, typeof field?.caret], ["hello", false, "number"]);
  for (const text of ["hello t", "hello te", "hello teh", "hello the ", "help the "]) line.say({ on: "write", text });
  await says("#text", "help the ");
  assert.equal((await line.tap(await tools.middle("#email"))).field?.type, "email");
  for (const text of ["a@b", "a@b.co", "a@c.co"]) line.say({ on: "write", text });
  await says("#email", "a@c.co");
  assert.equal((await line.tap(await tools.middle("#lines"))).field?.lines, true);
  line.say({ on: "write", text: "one\ntwo" });
  await says("#lines", "one\ntwo");
  line.closed();
  // The typing is told once it rests.
  await tools.run("act", { action: "wait", seconds: 1 });
  await tools.run("open", { url: `${origin}/kit` });
});

live("an unused browser sleeps: the view stays, and any use wakes it where it was", async ({ tools, origin }) => {
  assert.equal(tools.view()!.props!.url, `${origin}/kit`);
  // The live picture is written a moment after the page is watched.
  while (!tools.view()!.props!.frame) await setTimeout(20);
  const steps = tools.view()!.props!.steps.length;
  await tools.view()!.calls!.sleep!(undefined);
  const asleep = tools.view()!;
  assert.ok(asleep.component && asleep.props?.asleep, "the view stays while the browser sleeps");
  assert.equal(asleep.props.steps.length, steps, "with its steps");
  assert.ok(readdirSync(asleep.files!).includes(`page-${asleep.props.frame}.jpg`), "and the page as it last looked");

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
  assert.equal(tools.view()!.props!.steps.at(-1)!.what, "You used the page");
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
