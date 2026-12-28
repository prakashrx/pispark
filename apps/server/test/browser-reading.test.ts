import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { liveTests } from "./fixtures/browser.js";

const live = liveTests();

live("an outline too large to send is saved whole, and the reply says where", async ({ tools, origin }) => {
  const { text } = await tools.run("open", { url: `${origin}/long` });
  const file = /The whole of it is in (.+outline\.yml)\. Read less with find, in, depth or read\.\)$/.exec(text)?.[1];
  assert.ok(file && existsSync(file), text.slice(-300));
  assert.ok(Buffer.byteLength(text) < 8 * 1024);
  assert.match(await readFile(file, "utf8"), /Item number 599/);
  assert.match((await tools.run("look", { find: "Item number 599" })).text, /link "Item number 599"/);
});

live("a page is read once it has settled, and what it complains of is its own", async ({ tools, origin }) => {
  const slow = await tools.run("open", { url: `${origin}/slow` });
  assert.match(slow.text, /paragraph \[ref=\w+\]: Loaded 3 orders/);
  assert.doesNotMatch(slow.text, /Loading…|still loading/);
  // Reading words leaves the page's complaints unread: they must not turn up on the page after it.
  assert.doesNotMatch((await tools.run("open", { url: `${origin}/gone`, read: "text" })).text, /Problems/);
  await tools.run("open", { url: `${origin}/leaving`, read: "text" });
  const next = await tools.run("open", { url: `${origin}/next` });
  assert.doesNotMatch(next.text, /Problems the page reported/, "neither the last page's 404 nor the request it left open");
});

live("a page's words, one part of it, or only its controls are read, and the same checks are told once", async ({ tools, origin }) => {
  const article = await tools.run("open", { url: `${origin}/article`, read: "text" });
  assert.equal(
    article.text,
    `Page: Article\nAddress: ${origin}/article\nText:\nOn browsers\n\nFirst paragraph about reading.\n\nSecond paragraph about acting.`,
  );
  assert.match(
    (await tools.run("look", { read: "text", find: "ACTING" })).text,
    /Text, the 1 line holding "ACTING":\nFirst paragraph about reading\.\nSecond paragraph about acting\.$/,
  );
  assert.match((await tools.run("look", { read: "text", in: "nav" })).text, /Text of nav:\nMenu words$/);
  await assert.rejects(tools.run("look", { in: "#nowhere" }), /Nothing on the page matches that target/);
  await tools.run("open", { url: `${origin}/nested` });
  assert.match((await tools.run("look", { read: "text", in: "main" })).text, /Text of main:\nThe app$/);

  const kit = await tools.run("open", { url: `${origin}/kit` });
  assert.match(kit.text, /Layout checks: tap targets under 24 px: /);
  assert.doesNotMatch(
    /^Layout checks: .*$/m.exec(kit.text)![0],
    /Hidden label|the article|text cut off/,
    "what is hidden from sight or sits in a line of text is not a fault",
  );
  const only = await tools.run("look", { read: "controls" });
  assert.match(only.text, /Layout checks: same as before\n/);
  assert.match(only.text, /Controls:\n- link "Elsewhere" \[ref=\w+\] \[cursor=pointer\]\n- textbox "Note" \[ref=\w+\]\n/);
  assert.doesNotMatch(only.text, /heading|paragraph|\/url/);
  const part = await tools.run("look", { in: "main", depth: 2 });
  assert.match(part.text, /Outline of main:\n- main \[ref=\w+\]:\n  - heading "Kit"/);
  assert.doesNotMatch(part.text, /Elsewhere/);
  assert.match(
    (await tools.run("open", { url: `${origin}/kit` })).text,
    /Layout checks: tap targets under 24 px: /,
    "opening tells them again",
  );
});

live("typing, a file, a dialog, a new tab and going back", async ({ tools, origin, dir }) => {
  assert.match((await tools.run("act", { action: "type", target: 'textbox "Note"', value: "abc" })).text, /: Keys 3/);
  await writeFile(join(dir, "photo.txt"), "a picture, say");
  assert.match((await tools.run("act", { action: "upload", target: "#file", value: "photo.txt" })).text, /: Chose photo\.txt/);
  const kept = await tools.run("act", { action: "click", target: 'button "Delete"' });
  assert.match(kept.text, /: Kept\n/);
  assert.match(kept.text, /The page asked:\n- confirm "Delete it\?": declined$/);
  const deleted = await tools.run("act", { action: "click", target: 'button "Delete"', dialog: "accept" });
  assert.match(deleted.text, /: Deleted\n[^]*- confirm "Delete it\?": accepted$/);

  const tab = await tools.run("act", { action: "click", target: 'link "New tab"' });
  assert.match(
    tab.text,
    /^A new tab opened at http:\/\/127\.0\.0\.1:\d+\/next, and the browser is on it now\. Read it with browser_look\.$/,
  );
  assert.match((await tools.run("look", {})).text, /^Page: Next\n/);
  await assert.rejects(tools.run("act", { action: "back" }), /There is no page to go back to\./);
  await tools.run("open", { url: `${origin}/kit` });
  await tools.run("act", { action: "click", target: 'link "Elsewhere"' });
  assert.match((await tools.run("act", { action: "back" })).text, /^The page is now at http:\/\/127\.0\.0\.1:\d+\/kit\./);
});

live("what cannot work fails at once, a wait says what it waited for, and a script runs however it is written", async ({ tools }) => {
  const began = Date.now();
  await assert.rejects(tools.run("act", { action: "click", target: "e9999" }), /Nothing on the page matches that target/);
  await assert.rejects(tools.run("act", { action: "click", target: 'button "Not here"' }), /Nothing on the page matches that target/);
  assert.ok(Date.now() - began < 3000, "neither waits for what a settled page does not have");
  await assert.rejects(
    tools.run("act", { action: "wait", value: "words that never come", seconds: 1 }),
    /^Error: "words that never come" did not show after 1 seconds\.$/,
  );
  // An element is waited for by its target, not by words that could be anywhere on the page.
  assert.doesNotMatch((await tools.run("act", { action: "wait", target: 'heading "Kit"' })).text, /Error/);
  await assert.rejects(
    tools.run("act", { action: "wait", target: 'button "Never"', seconds: 1 }),
    /^Error: "button "Never"" did not show after 1 seconds\.$/,
  );
  const run = async (value: string) => (await tools.run("act", { action: "run", value })).text.split("\n")[1];
  assert.deepEqual(
    [await run("(() => 4)()"), await run("const a = 2; a * 3"), await run("async () => document.title"), await run("document.title")],
    ["4", "6", "Kit", "Kit"],
  );
  await assert.rejects(tools.run("act", { action: "run", value: "nothing.here" }), /ReferenceError: nothing is not defined/);
});
