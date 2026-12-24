import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { reason, told } from "../../../plugins/extensions/browser/act.js";
import { browser } from "../../../plugins/extensions/browser/index.js";
import type { PiSpark } from "../src/extension.js";
import { changed, controls, find, fit, named, near } from "../../../plugins/extensions/browser/outline.js";
import { Visit, address, cached, launch, sizeOf } from "../../../plugins/extensions/browser/visit.js";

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

const FITS = `<meta name="viewport" content="width=device-width, initial-scale=1">`;
const PAGE = `<!doctype html>${FITS}<title>Orders</title>
<main style="font:16px sans-serif"><h1>Orders</h1>
<p id="out">Nothing yet</p>
<label>Name <input id="who"></label>
<button onclick="out.textContent = 'Saved ' + who.value">Save</button>
<button onclick="out.textContent = 'Deleted first'">Delete</button>
<button onclick="out.textContent = 'Deleted second'">Delete</button>
<a href="/next" style="display:inline-block;font-size:9px">tiny</a>
<div style="width:900px">A wide block that overflows a phone</div>
<div id="cover" style="position:fixed;inset:0" hidden>Cookies</div></main>
<script>console.error("boom from the page")</script>`;
/** A page with one of everything the actions and checks meet. */
const KIT = `<!doctype html>${FITS}<title>Kit</title>
<nav><a href="/next">Elsewhere</a></nav>
<main style="font:16px sans-serif"><h1>Kit</h1>
<p id="said">Quiet</p>
<label>Note <input id="note"></label>
<label style="position:absolute;width:1px;height:1px;overflow:hidden;white-space:nowrap">Hidden label, long enough to overflow</label>
<p>Read <a href="/article">the article</a> in a line of text.</p>
<input type="file" id="file" aria-label="Photo" onchange="said.textContent = 'Chose ' + this.files[0].name">
<button onclick="said.textContent = confirm('Delete it?') ? 'Deleted' : 'Kept'">Delete</button>
<a href="/next" target="_blank" style="display:inline-block;padding:12px">New tab</a>
<button onclick="setTimeout(() => (said.textContent = 'Later'), 600)">Soon</button></main>
<script>let keys = 0; note.addEventListener("keydown", () => (said.textContent = "Keys " + ++keys))</script>`;
const PAGES: Record<string, string> = {
  "/": PAGE,
  "/kit": KIT,
  "/next": "<title>Next</title><h1>Next page</h1>",
  // An app's own main inside the page's, as PiSpark shows an app.
  "/nested": "<title>Nested</title><main><p>Frame</p><main><h1>The app</h1></main></main>",
  "/article":
    "<title>Article</title><nav>Menu words</nav><article><h1>On browsers</h1><p>First paragraph about reading.</p><p>Second paragraph about acting.</p></article>",
  // What it shows comes a moment after it loads, as an app's does.
  "/slow": `<title>Slow</title><main><p id="state">Loading…</p></main><script>fetch("/data").then((got) => got.text()).then((text) => (state.textContent = text))</script>`,
  // It leaves with a request still open.
  "/leaving": `<title>Leaving</title><p>Bye</p><script>fetch("/never")</script>`,
};
const LONG = `<!doctype html><title>Long</title><ul>${Array.from({ length: 600 }, (_, n) => `<li><a href="/item/${n}">Item number ${n}</a></li>`).join("")}</ul>`;

interface Offer {
  point: string;
  key: string;
  wide?: boolean;
  attention?: boolean;
  component?: URL;
  files?: string;
  props?: {
    url: string;
    asleep?: boolean;
    size: { width: number };
    frame: number;
    steps: { n: number; picture: number; what: string; at?: { x: number; y: number }; problems: string[] }[];
  };
  calls?: Record<string, (data: unknown) => Promise<unknown>>;
}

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

/** The tools as a session would have them, over a fake Pi. */
function session(dir: string, images = true) {
  type Result = { content: ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[] };
  const tools = new Map<
    string,
    { execute(id: string, input: object, signal: AbortSignal | undefined, update: undefined, ctx: object): Promise<Result> }
  >();
  const heard = new Map<string, (event?: object, ctx?: object) => Promise<void> | void>();
  const commands = new Map<string, { handler(args: string, ctx: object): Promise<void> }>();
  const notices: string[] = [];
  /** Every offer of the "Browser" view, oldest first, and what the extension draws in the conversation. */
  const offers: Offer[] = [];
  const drawn: Offer[] = [];
  // PiSpark's side: each placement (and each change, ask or removal of one) as an offer.
  const offer = (made: Offer) => ((made.point === "session.view" ? offers : drawn).push(made), made);
  const pispark = {
    ui: {
      place(point: string, placement: Omit<Offer, "point">) {
        const made = offer({ point, ...placement });
        return {
          update: (changes: object) => offer({ ...made, ...changes }),
          ask: () => (made.attention = true),
          remove: () => offer({ point, key: made.key }),
        };
      },
    },
  } as unknown as PiSpark;
  const pi = {
    on(event: string, handler: (event?: object, ctx?: object) => Promise<void> | void) {
      assert.ok(["session_start", "session_shutdown"].includes(event), event);
      heard.set(event, handler);
    },
    registerCommand(name: string, command: { handler(args: string, ctx: object): Promise<void> }) {
      commands.set(name, command);
    },
    registerFlag() {},
    getFlag: () => undefined,
    registerTool(tool: NonNullable<ReturnType<typeof tools.get>> & { name: string }) {
      tools.set(tool.name, tool);
    },
  } as unknown as ExtensionAPI;
  browser(pi, pispark);
  const ctx = {
    cwd: dir,
    model: { input: images ? ["text", "image"] : ["text"] },
    sessionManager: { getSessionDir: () => dir },
    ui: { notify: (text: string) => notices.push(text) },
  };
  void heard.get("session_start")?.({}, ctx);
  return {
    names: [...tools.keys()],
    /** What the session's "Browser" view was last offered as; without a component it was withdrawn. */
    view: () => offers.at(-1),
    offers,
    drawn,
    notices,
    /** A command the person types, such as `/browser`. */
    command: (name: string, args = "") => commands.get(name)!.handler(args, ctx),
    end: () => heard.get("session_shutdown")?.(),
    async run(name: "open" | "look" | "act", input: object, signal?: AbortSignal) {
      const result = await tools.get(`browser_${name}`)!.execute("call", input, signal, undefined, ctx);
      const text = result.content.find((part) => part.type === "text");
      return { text: text?.type === "text" ? text.text : "", image: result.content.find((part) => part.type === "image") };
    },
  };
}

describe("the browser tools, with this machine's browser", () => {
  let found = false;
  let server: Server;
  let origin = "";
  let dir = "";
  let tools: ReturnType<typeof session>;

  /** A test that needs a browser: skipped on a machine that has none. */
  const live = (name: string, run: () => Promise<void>) => test(name, (t) => (found ? run() : t.skip("no browser is installed here")));

  before(async () => {
    found = await launch().then(
      (started) => started.close().then(() => true),
      () => false,
    );
    if (!found) return;
    server = createServer((request, response) => {
      if (request.url === "/never") return;
      if (request.url === "/data") return void setTimeout(() => response.end("Loaded 3 orders"), 500);
      const body = request.url === "/long" ? LONG : PAGES[request.url ?? ""];
      response.writeHead(body ? 200 : 404, { "Content-Type": "text/html; charset=utf-8" }).end(body ?? "Not here");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    dir = await mkdtemp(join(tmpdir(), "pispark-browser-"));
    tools = session(dir);
  });
  after(async () => {
    if (!found) return;
    await tools.end();
    server.closeAllConnections();
    server.close();
    await rm(dir, { recursive: true, force: true });
  });

  const ref = (text: string, line: RegExp, nth = 0) =>
    [...text.matchAll(new RegExp(`${line.source}(?: \\[\\w=]+\\])*? \\[ref=(e\\d+)\\]`, "g"))][nth]?.[1];

  live("three tools, and nothing is open until one is used", async () => {
    assert.deepEqual(tools.names, ["browser_open", "browser_look", "browser_act"]);
    assert.equal(tools.view(), undefined, "no view is offered before a page is open");
    assert.deepEqual(
      tools.drawn.map((each) => [each.point, !!each.component && existsSync(each.component)]),
      [["item.tool:browser_open", true]],
      "a page the agent opens is drawn in the conversation by the extension's own component",
    );
    await assert.rejects(tools.run("look", {}), /No page is open\. Open one with browser_open\./);
    await assert.rejects(tools.run("open", { url: "file:///etc/passwd" }), /Only web addresses|web address/);
  });

  live("opening a page reads it: checks, problems, and an outline with references", async () => {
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

  live("acting by reference tells two same-named buttons apart, and the reply is what changed", async () => {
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

  live("the Browser view shows the page live and keeps each step, with where the agent pointed", async () => {
    const view = tools.view();
    assert.ok(view?.component && existsSync(view.component), "the view's component is a file of the extension");
    assert.deepEqual([view.point, view.key, view.files], ["session.view", "browser", join(dir, "extensions", "browser")]);
    assert.ok(
      tools.offers.every((offer) => offer.wide === true),
      "a page needs room: the view asks for half the screen",
    );
    assert.deepEqual(
      tools.offers.map((offer) => offer.attention ?? false).filter(Boolean),
      [true],
      "the view asks to be shown once, when the first page opens",
    );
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

  live("an action that cannot work fails and says why", async () => {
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

  live("a script runs in the page and its value comes back", async () => {
    const counted = await tools.run("act", { action: "run", value: "document.querySelectorAll('button').length" });
    assert.match(counted.text, /^The script returned:\n3\nNothing changed in the outline\.$/);
    const called = await tools.run("act", { action: "run", value: "() => ({ title: document.title })" });
    assert.match(called.text, /"title": "Orders"/);
  });

  live("looking narrows the outline, changes the size, and gives a picture only to a model that takes one", async () => {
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
  });

  live("following a link says where the page went; waiting waits for words", async () => {
    const outline = (await tools.run("look", {})).text;
    const moved = await tools.run("act", { action: "click", target: ref(outline, /link "tiny"/) });
    assert.match(moved.text, /^The page is now at http:\/\/127\.0\.0\.1:\d+\/next\. Read it with browser_look\.$/);
    assert.match((await tools.run("act", { action: "wait", value: "Next page" })).text, /Nothing changed/);
    await assert.rejects(tools.run("open", { url: `${origin}/gone`, size: "huge" }), /phone, tablet, desktop/);
    assert.match((await tools.run("open", { url: `${origin}/gone` })).text, /Problems the page reported:\n- 404: GET /);
  });

  live("an outline too large to send is saved whole, and the reply says where", async () => {
    const { text } = await tools.run("open", { url: `${origin}/long` });
    const file = /The whole of it is in (.+outline\.yml)\. Read less with find, in, depth or read\.\)$/.exec(text)?.[1];
    assert.ok(file && existsSync(file), text.slice(-300));
    assert.ok(Buffer.byteLength(text) < 8 * 1024);
    assert.match(await readFile(file, "utf8"), /Item number 599/);
    assert.match((await tools.run("look", { find: "Item number 599" })).text, /link "Item number 599"/);
  });

  live("a page is read once it has settled, and what it complains of is its own", async () => {
    const slow = await tools.run("open", { url: `${origin}/slow` });
    assert.match(slow.text, /paragraph \[ref=\w+\]: Loaded 3 orders/);
    assert.doesNotMatch(slow.text, /Loading…|still loading/);
    // Reading words leaves the page's complaints unread: they must not turn up on the page after it.
    assert.doesNotMatch((await tools.run("open", { url: `${origin}/gone`, read: "text" })).text, /Problems/);
    await tools.run("open", { url: `${origin}/leaving`, read: "text" });
    const next = await tools.run("open", { url: `${origin}/next` });
    assert.doesNotMatch(next.text, /Problems the page reported/, "neither the last page's 404 nor the request it left open");
  });

  live("a page's words, one part of it, or only its controls are read, and the same checks are told once", async () => {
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

  live("typing, a file, a dialog, a new tab and going back", async () => {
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

  live("what cannot work fails at once, a wait says what it waited for, and a script runs however it is written", async () => {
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

  live("the history keeps what was done, and a picture that did not change once", async () => {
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

  live("the person uses the page from the view and points at it, and the agent is told", async () => {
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

  live("an unused browser sleeps: the view and the line stay, and any use wakes it where it was", async () => {
    const line = () => tools.drawn.findLast((each) => each.point === "session.input.above")!;
    assert.ok(line().component && existsSync(line().component!), "one line above the reply box leads to the browser");
    assert.deepEqual(line().props, { url: `${origin}/kit`, asleep: false });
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

  live("phone and tablet sizes are touch devices, and the page keeps its sign-ins when it becomes one", async () => {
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
    assert.match(
      (await tools.run("open", { url: `${origin}/next`, size: "phone" })).text,
      /Layout checks: the page is laid out 980 px wide, wider than the screen, so it is shown small: something is too wide, or it has no viewport meta tag/,
      "as a real phone shows a page that does not say it fits one",
    );
    await tools.run("open", { url: `${origin}/kit` });
    assert.doesNotMatch(
      (await tools.run("look", { size: "tablet", depth: 1 })).text,
      /loaded again/,
      "a tablet is the same kind of device",
    );
    assert.equal(tools.view()!.props!.asleep, false, "the view never saw the page go");
    await tools.run("open", { url: `${origin}/next`, size: "desktop" });
    assert.equal(await device(), "false false 1 yes");
    assert.doesNotMatch(
      (await tools.run("look", { depth: 1 })).text,
      /loaded again/,
      "opening a page at another size is not loading it twice",
    );
  });

  live("a picture can be of the whole page, and can be saved to a file", async () => {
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

  live("sessions share one browser, each with a window of its own", async () => {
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

  live("/browser shows the view, or opens an address in it", async () => {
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

  live("a stop ends a call at once; the session's end closes the browser", async () => {
    const stop = new AbortController();
    const waiting = tools.run("act", { action: "wait", value: "words that never come" }, stop.signal);
    stop.abort();
    await assert.rejects(waiting, /^Error: Stopped\.$/);
    const folder = tools.view()!.files!;
    await tools.end();
    await assert.rejects(tools.run("look", {}), /No page is open/);
    assert.deepEqual(tools.view(), { point: "session.view", key: "browser" }, "the view goes when the browser closes");
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.deepEqual(
      readdirSync(folder).filter((file) => file.endsWith(".jpg")),
      [],
      "and its pictures with it",
    );
  });

  live("an unused browser closes, and the next use starts a clean one", async () => {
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
});
