import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { browser } from "../../../../plugins/extensions/browser/index.js";
import { launch } from "../../../../plugins/extensions/browser/visit.js";
import type { PiSpark } from "../../src/extension.js";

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
  // A dialog over a page of many lines, which hides the page from screen readers as component libraries do.
  "/dialog": `<!doctype html>${FITS}<title>Shop</title><div id="page"><button onclick="page.ariaHidden = 'true'; over.hidden = false">Filters</button><p id="count">40 results</p>${"<p>A drill</p>".repeat(40)}</div>
<div id="over" role="dialog" aria-label="Filters" style="position:fixed;top:0;right:0" hidden><button onclick="count.textContent = '3 results'; page.ariaHidden = null; over.hidden = true">Apply</button></div>`,
  // Its own site turns away what it asks for, and it shows that as nothing found.
  "/refused": `<title>Refused</title><p id="state">…</p><script>console.error("noise"); fetch("/forbidden").then(() => (state.textContent = "No results"))</script>`,
  "/canvas": `<!doctype html>${FITS}<title>Canvas</title><style>body{margin:0}</style><canvas id="c" width="300" height="300"></canvas><p id="drawn">Empty</p><div id="a" style="width:80px;height:40px">A</div>
<script>let from; c.onmousedown = (e) => (from = [e.x, e.y]); onmouseup = (e) => from && (drawn.textContent = from + " to " + [e.x, e.y]); c.onclick = (e) => (document.title = "Clicked " + [e.x, e.y])</script>`,
  "/files": `<title>Files</title><a href="/report.pdf">Report</a>`,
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
  group?: string;
  props?: {
    url: string;
    title?: string;
    doing?: string;
    asleep?: boolean;
    size: { width: number };
    frame: number;
    steps: { n: number; picture: number; what: string; at?: { x: number; y: number }; problems: string[] }[];
  };
  calls?: Record<string, (data: unknown) => Promise<unknown>>;
}

/** The tools as a session would have them, over a fake Pi. */
export function session(dir: string, images = true) {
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

/** What a live test works with: a session's tools, the test pages' address and the session's folder. */
interface Live {
  tools: ReturnType<typeof session>;
  origin: string;
  dir: string;
}

/**
 * Tests with this machine's browser, over one session and the pages above. A file's tests run in order and
 * share the open page; each file has a browser of its own, so files run side by side and none takes long.
 */
export function liveTests() {
  let live: Live | undefined;
  let server: Server;

  before(async () => {
    const found = await launch().then(
      (started) => started.close().then(() => true),
      () => false,
    );
    if (!found) return;
    server = createServer((request, response) => {
      if (request.url === "/never") return;
      if (request.url === "/data") return void setTimeout(() => response.end("Loaded 3 orders"), 500);
      if (request.url === "/forbidden") return void response.writeHead(403).end();
      if (request.url === "/report.pdf")
        return void response
          .writeHead(200, { "Content-Type": "application/pdf", "Content-Disposition": "attachment" })
          .end("%PDF-1.4 test");
      const body = request.url === "/long" ? LONG : PAGES[request.url ?? ""];
      response.writeHead(body ? 200 : 404, { "Content-Type": "text/html; charset=utf-8" }).end(body ?? "Not here");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const dir = await mkdtemp(join(tmpdir(), "pispark-browser-"));
    live = { tools: session(dir), origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, dir };
  });
  after(async () => {
    if (!live) return;
    await live.tools.end();
    server.closeAllConnections();
    server.close();
    await rm(live.dir, { recursive: true, force: true });
  });

  /** A test that needs a browser: skipped on a machine that has none. */
  return (name: string, run: (live: Live) => Promise<void>) =>
    test(name, (t) => (live ? run(live) : t.skip("no browser is installed here")));
}

/** The reference of the nth line of an outline that matches. */
export const ref = (text: string, line: RegExp, nth = 0) =>
  [...text.matchAll(new RegExp(`${line.source}(?: \\[\\w=]+\\])*? \\[ref=(e\\d+)\\]`, "g"))][nth]?.[1];
