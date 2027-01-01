import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { liveTests, ref, session } from "./fixtures/browser.js";

const live = liveTests();

live("four tools, and nothing is open until one is used", async ({ tools }) => {
  assert.deepEqual(tools.names, ["browser_open", "browser_look", "browser_act", "browser_hand_over"]);
  assert.equal(tools.view(), undefined, "no view is offered before a page is open");
  assert.deepEqual(
    tools.drawn.map((each) => [each.point, !!each.component && existsSync(each.component)]),
    ["item.tool:browser_open", "item.tool:browser_look", "item.tool:browser_act", "item.tool:browser_hand_over", "session.input.above"].map(
      (point) => [point, true],
    ),
  );
  assert.deepEqual(
    tools.drawn.map((each) => each.group),
    ["browser", "browser", "browser", "browser", undefined],
    "a stretch of browser calls is one thing in the conversation",
  );
  await assert.rejects(tools.run("look", {}), /No page is open\. Open one with browser_open\./);
  await assert.rejects(tools.run("open", { url: "file:///etc/passwd" }), /Only web addresses|web address/);
});

live("opening a page reads it: checks, problems, and an outline with references", async ({ tools, origin }) => {
  const { text, image } = await tools.run("open", { url: origin, size: "phone" });
  assert.match(text, /^Page: Orders\nAddress: http:\/\/127\.0\.0\.1:\d+\/\nSize: 390×844 \(phone\)\n/);
  assert.match(
    text,
    /Layout checks: the page is laid out 908 px wide, wider than the screen, so it is shown small: .*; tap targets under 24 px: .*"Name".*"tiny"/,
  );
  assert.match(text, /Problems the page reported:\n- console: boom from the page/);
  assert.match(text, /- heading "Orders" \[level=1\] \[ref=e\d+\]/);
  assert.equal(image, undefined);
});

live("acting by reference tells two same-named buttons apart, and the reply is what changed", async ({ tools }) => {
  const outline = (await tools.run("look", {})).text;
  await tools.run("act", { action: "fill", target: ref(outline, /textbox "Name"/), value: "Ada" });
  const saved = await tools.run("act", { action: "click", target: 'button "Save"' });
  assert.match(
    saved.text,
    /^What changed on the page:\n\+ paragraph \[ref=e\d+\]: Saved Ada\n- paragraph \[ref=e\d+\]: Nothing yet\nFocus is on: button "Save" \[ref=e\d+\]$/,
  );
  const second = await tools.run("act", { action: "click", target: ref(outline, /button "Delete"/, 1) });
  assert.match(second.text, /\+ paragraph \[ref=e\d+\]: Deleted second/);
  assert.match(
    (await tools.run("act", { action: "hover", target: ref(outline, /button "Save"/) })).text,
    /^Nothing changed in the outline\.$/,
  );
});

live("the Browser view shows the page live and keeps each step, with where the agent pointed", async ({ tools, origin, dir }) => {
  const view = tools.view();
  assert.ok(view?.component && existsSync(view.component), "the view's component is a file of the extension");
  assert.deepEqual([view.point, view.key, view.files], ["session.view", "browser", join(dir, "extensions", "browser")]);
  assert.ok(
    tools.offers.every((offer) => offer.wide === true),
    "a page needs room: the view asks for half the screen",
  );
  assert.ok(!tools.offers.some((offer) => offer.attention), "a page that opens never takes the screen: the person opens it");
  assert.equal(view.props?.size.width, 390);
  assert.deepEqual(
    view.props?.steps.map((step) => step.what),
    [`Opened ${origin}/`, 'Filled textbox "Name"', 'Clicked button "Save"', 'Clicked button "Delete"', 'Hovered over button "Save"'],
  );
  const [opened, , saved] = view.props!.steps;
  assert.deepEqual(opened?.problems, ["console: boom from the page"]);
  assert.ok(saved?.at && saved.at.x > 0 && saved.at.x < 390 && saved.at.y > 0, "a click is kept with where it landed");
  const files = readdirSync(view.files!);
  for (const step of view.props!.steps) assert.ok(files.includes(`step-${step.picture}.jpg`), `step ${step.n} has its picture`);
  assert.equal(view.props!.frame, 0, "nobody watches yet: no live pictures");
  await view.calls!.watching!(undefined);
  for (let waited = 0; tools.view()!.props!.frame === 0 && waited < 3000; waited += 100)
    await new Promise((resolve) => setTimeout(resolve, 100));
  const frame = tools.view()!.props!.frame;
  assert.ok(frame > 0 && readdirSync(view.files!).includes(`page-${frame}.jpg`), "once watched, the newest live picture is there");

  await view.calls!.size!("desktop");
  const watched = (await tools.run("look", {})).text;
  assert.match(watched, /^The person has the Browser view open and sees what you do\.$/m, "the agent is told someone watches");
  assert.match(watched, /Size: 1280×800 \(desktop\)/);
  assert.equal(tools.view()?.props?.size.width, 1280, "the view is told the new size");
  const before = tools.view()!.props!.frame;
  await tools.run("act", { action: "run", value: "document.body.style.background = 'teal'" });
  for (let waited = 0; tools.view()!.props!.frame === before && waited < 3000; waited += 100)
    await new Promise((resolve) => setTimeout(resolve, 100));
  assert.ok(tools.view()!.props!.frame > before, "live pictures keep coming at the new size");
  await view.calls!.size!("phone");
});

live("an action that cannot work fails and says why", async ({ tools }) => {
  const outline = (await tools.run("look", {})).text;
  await tools.run("act", { action: "run", value: "document.getElementById('cover').hidden = false" });
  await assert.rejects(
    tools.run("act", { action: "click", target: ref(outline, /button "Save"/) }),
    /intercepts pointer events.*Something covers it/s,
  );
  await tools.run("act", { action: "run", value: "document.getElementById('cover').hidden = true" });
  await assert.rejects(tools.run("act", { action: "click", target: "button" }), /Use a reference from the outline/);
  await assert.rejects(tools.run("act", { action: "click" }), /Give a target/);
});

live("a script runs in the page and its value comes back", async ({ tools }) => {
  const counted = await tools.run("act", { action: "run", value: "document.querySelectorAll('button').length" });
  assert.match(counted.text, /^The script returned:\n3\nNothing changed in the outline\.$/);
  const called = await tools.run("act", { action: "run", value: "() => ({ title: document.title })" });
  assert.match(called.text, /"title": "Orders"/);
});

live(
  "looking narrows the outline, changes the size, and gives a picture only to a model that takes one",
  async ({ tools, origin, dir }) => {
    const narrowed = await tools.run("look", { find: "delete" });
    assert.match(narrowed.text, /Outline, the 2 places holding "delete":/);
    assert.doesNotMatch(narrowed.text, /heading "Orders"/);
    const wide = await tools.run("look", { size: "desktop", scheme: "dark", picture: true });
    assert.match(wide.text, /Size: 1280×800 \(desktop\)/);
    assert.doesNotMatch(wide.text, /scrolls sideways/);
    assert.ok(wide.image?.type === "image" && wide.image.mimeType === "image/jpeg" && wide.image.data.length > 1000);

    const blind = session(dir, false);
    await blind.run("open", { url: origin });
    const seen = await blind.run("look", { picture: true });
    assert.equal(seen.image, undefined);
    assert.match(seen.text, /No picture: this session's model does not take images\./);
    await blind.end();
  },
);

live("following a link says where the page went; waiting waits for words", async ({ tools, origin }) => {
  const outline = (await tools.run("look", {})).text;
  const moved = await tools.run("act", { action: "click", target: ref(outline, /link "tiny"/) });
  assert.match(moved.text, /^The page is now at http:\/\/127\.0\.0\.1:\d+\/next\. Read it with browser_look\.$/);
  assert.match((await tools.run("act", { action: "wait", value: "Next page" })).text, /Nothing changed/);
  await assert.rejects(tools.run("open", { url: `${origin}/gone`, size: "huge" }), /phone, tablet, desktop/);
  assert.match((await tools.run("open", { url: `${origin}/gone` })).text, /Problems the page reported:\n- 404: GET /);
});

live("a dialog over the page is what is read, and opening and closing it tells only what it changed", async ({ tools, origin }) => {
  await tools.run("open", { url: `${origin}/dialog`, size: "desktop" });
  const opened = (await tools.run("act", { action: "click", target: 'button "Filters"' })).text;
  assert.match(opened, /^This opened over the page:\n- dialog "Filters" \[ref=\w+\]:\n  - button "Apply" \[ref=\w+\]/);
  assert.doesNotMatch(opened, /A drill/);
  const read = (await tools.run("look", {})).text;
  assert.match(read, /This is open over the page\./);
  assert.doesNotMatch(read, /A drill/);
  assert.match((await tools.run("look", { in: "body" })).text, /A drill/);
  const closed = (await tools.run("act", { action: "click", target: 'button "Apply"' })).text;
  assert.match(
    closed,
    /^What was open over the page closed\.\nWhat changed on the page:\n\+ paragraph \[ref=\w+\]: 3 results\n- paragraph \[ref=\w+\]: 40 results/,
  );
  assert.doesNotMatch(closed, /A drill/);
  await tools.run("act", { action: "run", value: "over.hidden = false; over.ariaModal = 'true'" });
  assert.match((await tools.run("look", {})).text, /A drill/, "a panel that leaves the page usable is not in the way, whatever it says");
});

live("on a site nobody here is building, only what the site refused is told", async ({ tools, origin }) => {
  const { text } = await tools.run("open", { url: `${origin}/refused`, checks: false });
  assert.match(text, /The site refused, so what shows may be wrong or missing:\n- 403: GET http.*\/forbidden\n/);
  assert.doesNotMatch(text, /Layout checks|noise/);
  assert.match((await tools.run("look", { checks: true })).text, /Layout checks: [^]*- console: noise/, "the rest is there when asked for");
});

live("a drag goes from one point or element to another, and a click can be at a point", async ({ tools, origin }) => {
  await tools.run("open", { url: `${origin}/canvas`, size: "desktop" });
  assert.match((await tools.run("act", { action: "drag", target: "20,30", value: "200,150" })).text, /: 20,30 to 200,150/);
  assert.match((await tools.run("act", { action: "drag", target: "#c", value: "#a" })).text, /: 150,150 to \d+,\d+/);
  await tools.run("act", { action: "click", target: "40,50" });
  assert.match((await tools.run("look", {})).text, /^Page: Clicked 40,50$/m);
  await assert.rejects(tools.run("act", { action: "drag", target: "#c", value: "#nowhere" }), /Nothing on the page matches/);
});

live("a file is saved and the reply says where, from a link or opened by its address", async ({ tools, origin, dir }) => {
  await tools.run("open", { url: `${origin}/files` });
  const clicked = (await tools.run("act", { action: "click", target: 'link "Report"' })).text;
  const file = /The page sent a file, saved to (.*)/.exec(clicked)?.[1];
  assert.equal(file, join(dir, "extensions", "browser", "report.pdf"));
  assert.match(readFileSync(file, "utf8"), /^%PDF/);
  const opened = (await tools.run("open", { url: `${origin}/report.pdf` })).text;
  assert.match(opened, /saved to .*report-2\.pdf/);
});
