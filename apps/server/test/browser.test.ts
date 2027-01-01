import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reason, told } from "../../../plugins/extensions/browser/act.js";
import { changed, controls, find, fit, named, near } from "../../../plugins/extensions/browser/outline.js";
import { address, cached, sizeOf, own } from "../../../plugins/extensions/browser/visit.js";

const OUTLINE = [
  "- main [ref=e2]:",
  '  - heading "Orders" [level=1] [ref=e3]',
  "  - list [ref=e4]:",
  "    - listitem [ref=e5]:",
  '      - button "Delete" [ref=e6]',
  "    - listitem [ref=e7]:",
  '      - button "Delete" [ref=e8]',
  '  - button "Save" [ref=e9]',
].join("\n");

test("an outline is cut to a budget in whole lines, and says how many are left", () => {
  assert.deepEqual(fit(OUTLINE, 10_000), { text: OUTLINE, left: 0 });
  const cut = fit(OUTLINE, 70);
  assert.equal(cut.text, OUTLINE.split("\n").slice(0, 2).join("\n"));
  assert.equal(cut.left, 6);
});

test("finding words in an outline shows each match under what it is nested in", () => {
  const found = find(OUTLINE, "delete");
  assert.equal(found.matches, 2);
  assert.deepEqual(found.text.split("\n"), [
    "- main [ref=e2]:",
    "  - list [ref=e4]:",
    "    - listitem [ref=e5]:",
    '      - button "Delete" [ref=e6]',
    "    - listitem [ref=e7]:",
    '      - button "Delete" [ref=e8]',
  ]);
  assert.equal(find(OUTLINE, "delete", 1).text.split("\n").length, 4);
  assert.deepEqual(find(OUTLINE, "nothing like it"), { text: "", matches: 0 });
});

test("only what can be acted on is one line each; words in a text come with the lines around them", () => {
  assert.deepEqual(controls(OUTLINE).split("\n"), ['- button "Delete" [ref=e6]', '- button "Delete" [ref=e8]', '- button "Save" [ref=e9]']);
  assert.equal(controls("- generic [ref=e1] [cursor=pointer]:\n  - text: Row"), "- generic [ref=e1] [cursor=pointer]");
  assert.deepEqual(near("one\n\ntwo\nthree\nfour", "THREE"), { text: "two\nthree\nfour", matches: 1 });
  assert.deepEqual(near("one\ntwo", "nothing"), { text: "", matches: 0 });
});

test("what changed between two outlines is what appeared and what went", () => {
  const after = OUTLINE.replace('  - button "Save" [ref=e9]', "  - paragraph [ref=e10]: Saved");
  assert.equal(changed(OUTLINE, after), '+ paragraph [ref=e10]: Saved\n- button "Save" [ref=e9]');
  assert.equal(changed(OUTLINE, OUTLINE), "");
  const focused = OUTLINE.replace('button "Save" [ref=e9]', 'button "Save" [active] [ref=e9]');
  assert.equal(changed(OUTLINE, focused), 'Focus is on: button "Save" [ref=e9]');
  assert.equal(changed(focused, focused), "");
});

test("only web addresses open, and a bare host gets its scheme", () => {
  assert.equal(address("localhost:5173/orders"), "http://localhost:5173/orders");
  assert.equal(address("127.0.0.1:3100"), "http://127.0.0.1:3100/");
  assert.equal(address("example.com"), "https://example.com/");
  assert.equal(address(" https://example.com/a?b=1 "), "https://example.com/a?b=1");
  for (const refused of ["file:///etc/passwd", "chrome://settings", "javascript:alert(1)", "ftp://example.com", ""])
    assert.throws(() => address(refused), /web address/);
});

test("the Chromiums Playwright downloaded are found in its cache, newest first, whatever version it expects", async () => {
  const cache = await mkdtemp(join(tmpdir(), "pispark-playwright-"));
  const program = async (...parts: string[]) => {
    await mkdir(join(cache, ...parts.slice(0, -1)), { recursive: true });
    await writeFile(join(cache, ...parts), "");
    return join(cache, ...parts);
  };
  try {
    const older = await program("chromium-1200", "chrome-linux64", "chrome");
    const newer = await program("chromium_headless_shell-1255", "chrome-headless-shell-linux64", "chrome-headless-shell");
    await program("firefox-1572", "firefox", "firefox");
    await mkdir(join(cache, "chromium-1300", "chrome-linux64"), { recursive: true }); // a download that never finished
    assert.deepEqual(cached(cache), [newer, older]);
    assert.deepEqual(cached(join(cache, "none")), []);
  } finally {
    await rm(cache, { recursive: true, force: true });
  }
});

test("an address on this machine or its network is a page someone is building", () => {
  for (const url of [
    "http://localhost:5173",
    "http://127.0.0.1",
    "http://[::1]:3000",
    "http://oxygen:80",
    "http://192.168.1.4",
    "http://100.101.2.3",
    "https://box.tail1.ts.net",
  ])
    assert.ok(own(url), url);
  for (const url of ["https://example.com", "https://10.example.com", "http://8.8.8.8", "http://100.20.1.1"]) assert.ok(!own(url), url);
});

test("a size is a name or a width and height", () => {
  assert.deepEqual(sizeOf("phone"), { width: 390, height: 844 });
  assert.deepEqual(sizeOf("1024x768"), { width: 1024, height: 768 });
  assert.equal(sizeOf(undefined), undefined);
  assert.throws(() => sizeOf("huge"), /phone, tablet, desktop/);
});

test("a failed action says why and what to try", () => {
  const covered = [
    "locator.click: Timeout 5000ms exceeded.",
    "Call log:",
    "\u001b[2m  - waiting for locator('aria-ref=e6')\u001b[22m",
    '\u001b[2m    - <div id="cover">Cookies</div> intercepts pointer events\u001b[22m',
  ].join("\n");
  assert.equal(
    reason(new Error(covered)),
    'Timeout 5000ms exceeded. <div id="cover">Cookies</div> intercepts pointer events Something covers it. Close or move that first, then look again.',
  );
  assert.match(
    reason(new Error("locator.click: Error: strict mode violation: locator('button') resolved to 2 elements")),
    /Use a reference from the outline\.$/,
  );
  assert.match(
    reason(new Error("locator.click: Timeout 5000ms exceeded.\nCall log:\n  - waiting for locator('aria-ref=e999')")),
    /Nothing on the page matches that target/,
  );
  const disabled =
    "locator.click: Timeout 5000ms exceeded.\nCall log:\n  - waiting for locator('aria-ref=e6')\n    - locator resolved to <button disabled>Off</button>\n      - element is not enabled";
  assert.equal(
    reason(new Error(disabled)),
    "Timeout 5000ms exceeded. element is not enabled It cannot be used as it is: hidden, disabled or still moving.",
  );
  assert.equal(
    reason(new Error("page.evaluate: ReferenceError: nothing is not defined\n    at eval")),
    "ReferenceError: nothing is not defined",
  );
  assert.equal(reason(new Error("Stopped.")), "Stopped.");
});

test("a step is told as a person would say it", () => {
  assert.equal(named(OUTLINE, "e9"), 'button "Save"');
  assert.equal(named(`- 'link "Agent: Default" [ref=e4]':`, "e4"), 'link "Agent: Default"');
  assert.equal(named(OUTLINE, "e99"), undefined);
  assert.equal(told({ action: "click", target: "e9" }, OUTLINE), 'Clicked button "Save"');
  assert.equal(told({ action: "click", target: "#save" }, OUTLINE), "Clicked #save");
  assert.equal(told({ action: "press", value: "Enter" }, OUTLINE), "Pressed Enter");
  assert.equal(told({ action: "wait", value: "Saved", gone: true }, OUTLINE), 'Waited for "Saved" to go');
  assert.equal(told({ action: "wait", target: "e7", gone: true }, OUTLINE), 'Waited for "e7" to go');
  assert.equal(told({ action: "scroll" }, OUTLINE), "Scrolled down");
  assert.equal(told({ action: "type", target: "e9", value: "abc" }, OUTLINE), 'Typed in button "Save"');
  assert.equal(told({ action: "upload", target: "#file", value: "a.png" }, OUTLINE), "Chose a file for #file");
  assert.equal(told({ action: "back" }, OUTLINE), "Went back");
  assert.equal(told({ action: "wait", seconds: 2 }, OUTLINE), "Paused");
});
