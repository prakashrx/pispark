import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { reason, told } from "../../../plugins/extensions/browser/act.js";
import browser from "../../../plugins/extensions/browser/index.js";
import { changed, find, fit, named } from "../../../plugins/extensions/browser/outline.js";
import { Visit, address, launch, sizeOf } from "../../../plugins/extensions/browser/visit.js";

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

const PAGE = `<!doctype html><title>Orders</title>
<main style="font:16px sans-serif"><h1>Orders</h1>
<p id="out">Nothing yet</p>
<label>Name <input id="who"></label>
<button onclick="out.textContent = 'Saved ' + who.value">Save</button>
<button onclick="out.textContent = 'Deleted first'">Delete</button>
<button onclick="out.textContent = 'Deleted second'">Delete</button>
<a href="/next" style="font-size:9px">tiny</a>
<div style="width:900px">A wide block that overflows a phone</div>
<div id="cover" style="position:fixed;inset:0" hidden>Cookies</div></main>
<script>console.error("boom from the page")</script>`;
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
    size: { width: number };
    frame: number;
    steps: { n: number; what: string; at?: { x: number; y: number }; problems: string[] }[];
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
  assert.equal(told({ action: "scroll" }, OUTLINE), "Scrolled down");
});

/** The tools as a session would have them, over a fake Pi. */
function session(dir: string, images = true) {
  type Result = { content: ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[] };
  const tools = new Map<
    string,
    { execute(id: string, input: object, signal: AbortSignal | undefined, update: undefined, ctx: object): Promise<Result> }
  >();
  const heard = new Map<string, () => Promise<void> | void>();
  /** Every offer of the "Browser" view, oldest first, and what the extension draws in the conversation. */
  const offers: Offer[] = [];
  const drawn: Offer[] = [];
  const pi = {
    events: {
      emit(channel: string, offer: Offer) {
        assert.equal(channel, "pispark:view");
        (offer.point === "session.view" ? offers : drawn).push(offer);
      },
    },
    on(event: string, handler: () => Promise<void> | void) {
      assert.ok(["session_start", "session_shutdown"].includes(event), event);
      heard.set(event, handler);
    },
    registerTool(tool: NonNullable<ReturnType<typeof tools.get>> & { name: string }) {
      tools.set(tool.name, tool);
    },
  } as unknown as ExtensionAPI;
  browser(pi);
  void heard.get("session_start")?.();
  const ctx = { model: { input: images ? ["text", "image"] : ["text"] }, sessionManager: { getSessionDir: () => dir } };
  return {
    names: [...tools.keys()],
    /** What the session's "Browser" view was last offered as; without a component it was withdrawn. */
    view: () => offers.at(-1),
    offers,
    drawn,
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
      const body =
        request.url === "/long"
          ? LONG
          : request.url === "/next"
            ? "<title>Next</title><h1>Next page</h1>"
            : request.url === "/"
              ? PAGE
              : undefined;
      response.writeHead(body ? 200 : 404, { "Content-Type": "text/html" }).end(body ?? "Not here");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    dir = await mkdtemp(join(tmpdir(), "pispark-browser-"));
    tools = session(dir);
  });
  after(async () => {
    if (!found) return;
    await tools.end();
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
    assert.match(text, /Layout checks: the page scrolls sideways; tap targets under 24 px: .*"tiny"/);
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
    for (const step of view.props!.steps) assert.ok(files.includes(`step-${step.n}.jpg`), `step ${step.n} has its picture`);
    assert.ok(view.props!.frame > 0 && files.includes(`page-${view.props!.frame}.jpg`), "the newest live picture is there");

    await view.calls!.size!("desktop");
    assert.match((await tools.run("look", {})).text, /Size: 1280×800 \(desktop\)/);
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
    assert.match(narrowed.text, /Outline, the 3 places holding "delete":/);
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
    const file = /The whole outline is in (.+outline\.yml)\. Read less with find or depth\.\)$/.exec(text)?.[1];
    assert.ok(file && existsSync(file), text.slice(-300));
    assert.ok(Buffer.byteLength(text) < 8 * 1024);
    assert.match(await readFile(file, "utf8"), /Item number 599/);
    assert.match((await tools.run("look", { find: "Item number 599" })).text, /link "Item number 599"/);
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
    await assert.rejects(visit.showing(), /No page is open/);
    const again = await visit.open(origin);
    assert.equal(await again.evaluate("localStorage.getItem('kept')"), null);
    await visit.close();
  });
});
