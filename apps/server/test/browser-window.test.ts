import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Visit, launch } from "../../../plugins/extensions/browser/visit.js";
import { liveTests, session } from "./fixtures/browser.js";

const live = liveTests();

live("phone and tablet sizes are touch devices, and the page keeps its sign-ins when it becomes one", async ({ tools, origin }) => {
  await tools.run("open", { url: `${origin}/kit`, size: "desktop" });
  const device = async () =>
    (
      await tools.run("act", {
        action: "run",
        value: `[matchMedia("(pointer: coarse)").matches, navigator.maxTouchPoints > 0, devicePixelRatio, localStorage.getItem("kept")].join(" ")`,
      })
    ).text.split("\n")[1];
  await tools.run("act", { action: "run", value: `localStorage.setItem("kept", "yes")` });
  assert.equal(await device(), "false false 1 yes");
  const phone = await tools.run("look", { size: "phone", depth: 1 });
  assert.match(
    phone.text,
    /^A phone has touch and a desktop has a mouse, so the page was loaded again for its new size.*\nPage: Kit\n.*\nSize: 390×844 \(phone\)/,
  );
  assert.equal(await device(), "true true 2 yes", "touch, a phone's sharpness, and what the page had stored");
  assert.doesNotMatch(phone.text, /laid out/);
  const agent = async () => (await tools.run("act", { action: "run", value: "navigator.userAgent" })).text.split("\n")[1]!;
  assert.match(await agent(), /\(Linux; Android 10; K\).*Chrome\/.* Mobile Safari\//, "sites are told it is a phone");
  assert.match(
    (await tools.run("open", { url: `${origin}/next`, size: "phone" })).text,
    /Layout checks: the page is laid out 980 px wide, wider than the screen, so it is shown small: something is too wide, or it has no viewport meta tag/,
    "as a real phone shows a page that does not say it fits one",
  );
  await tools.run("open", { url: `${origin}/kit` });
  assert.doesNotMatch((await tools.run("look", { size: "tablet", depth: 1 })).text, /loaded again/, "a tablet is the same kind of device");
  assert.equal(tools.view()!.props!.asleep, false, "the view never saw the page go");
  await tools.run("open", { url: `${origin}/next`, size: "desktop" });
  assert.equal(await device(), "false false 1 yes");
  assert.doesNotMatch(await agent(), /Mobile/);
  assert.doesNotMatch(
    (await tools.run("look", { depth: 1 })).text,
    /loaded again/,
    "opening a page at another size is not loading it twice",
  );
});

live("a picture can be of the whole page, and can be saved to a file", async ({ tools, origin, dir }) => {
  await tools.run("open", { url: `${origin}/long` });
  const window = await tools.run("look", { depth: 1, picture: true });
  const whole = await tools.run("look", { depth: 1, picture: true, full: true });
  assert.ok(whole.image?.type === "image" && window.image?.type === "image" && whole.image.data.length > window.image.data.length * 2);
  const saved = await tools.run("look", { depth: 1, full: true, save: "shots/long.png" });
  assert.equal(saved.image, undefined, "saving a picture is not sending it");
  assert.match(saved.text, /\nPicture saved to .*shots.long\.png\.$/);
  const png = await readFile(join(dir, "shots", "long.png"));
  assert.deepEqual([...png.subarray(1, 4)], [0x50, 0x4e, 0x47], "a PNG");
  assert.ok(png.readUInt32BE(20) > 2000, "as tall as the page");
  await tools.run("look", { depth: 1, in: "li", save: "shots/item.jpg" }).then(
    () => assert.fail("several elements are not one picture"),
    () => {},
  );
  await tools.run("look", { depth: 1, in: "li:first-child", save: "shots/item.jpg" });
  assert.deepEqual([...(await readFile(join(dir, "shots", "item.jpg"))).subarray(0, 2)], [0xff, 0xd8], "a JPEG of one part");
  await assert.rejects(tools.run("look", { save: "notes.txt" }), /Save a picture as a \.png or \.jpg file\./);
});

live("sessions share one browser, each with a window of its own", async ({ tools, origin, dir }) => {
  const held = (globalThis as unknown as Record<symbol, { windows: number; browser?: Promise<{ contexts(): unknown[] }> }>)[
    Symbol.for("pispark.browser")
  ]!;
  const other = session(dir);
  await tools.run("open", { url: `${origin}/kit` });
  await tools.run("act", { action: "run", value: `localStorage.setItem("mine", "first")` });
  await other.run("open", { url: `${origin}/kit` });
  assert.equal((await held.browser!).contexts().length, 2, "one browser, two windows");
  assert.match((await other.run("act", { action: "run", value: `String(localStorage.getItem("mine"))` })).text, /returned:\nnull\n/);
  await other.end();
  assert.equal((await held.browser!).contexts().length, 1, "a session that ends takes only its own window");
  assert.match((await tools.run("look", { depth: 1 })).text, /^Page: Kit\n/);
});

live("a stop ends a call at once; the session's end closes the browser", async ({ tools }) => {
  const stop = new AbortController();
  const waiting = tools.run("act", { action: "wait", value: "words that never come" }, stop.signal);
  stop.abort();
  await assert.rejects(waiting, /^Error: Stopped\.$/);
  const folder = tools.view()!.files!;
  await tools.end();
  await assert.rejects(tools.run("look", {}), /No page is open/);
  assert.deepEqual(tools.view(), { point: "session.view", key: "browser" }, "the view goes when the browser closes");
  assert.deepEqual(
    readdirSync(folder).filter((file) => /^page-/.test(file)),
    [],
    "and its live picture with it",
  );
  assert.ok(readdirSync(folder).includes("step-1.jpg"), "the steps' pictures stay: the conversation shows them");
});

live("a first page fits the person's screen, and steps count on from an earlier run's", async ({ dir, origin }) => {
  const own = session(dir);
  const before = readdirSync(join(dir, "extensions", "browser")).filter((file) => /^step-/.test(file)).length;
  const { calls } = own.drawn.find((each) => each.point === "session.input.above")!;
  await calls!.screen!({ width: 412, height: 915 });
  const { text } = await own.run("open", { url: `${origin}/kit` });
  assert.match(text, /\nSize: 412×771\n/);
  assert.ok(own.view()!.props!.steps[0]!.picture > before, "an earlier picture is never written over");
  await calls!.screen!({ width: 1440, height: 900 });
  assert.match((await own.run("look", { depth: 1 })).text, /\nSize: 412×771\n/, "a page that is open keeps its size");
  await own.end();
});

live("an unused browser closes, and the next use starts a clean one", async ({ origin }) => {
  // At rest long enough for a slow machine to run the line after opening; the clock starts once the page has loaded.
  const visit = new Visit(launch, 1500);
  const page = await visit.open(origin);
  await page.evaluate("localStorage.setItem('kept', 'yes')");
  await new Promise((resolve) => setTimeout(resolve, 3000));
  assert.equal(visit.again(), undefined);
  const again = await visit.showing();
  assert.deepEqual(
    [again.url(), visit.again(), visit.again()],
    [`${origin}/`, "sleep", undefined],
    "it wakes where it was, and says so once",
  );
  assert.equal(await again.evaluate("localStorage.getItem('kept')"), null);
  await visit.close();
  await assert.rejects(visit.showing(), /No page is open/);
});
