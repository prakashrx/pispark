import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { Choice, PiSpark } from "../src/contract/extension.js";
import webResearch from "../../../plugins/extensions/web-research/index.js";

type Answer = { content: [{ text: string }]; details?: { service?: string; skipped?: { why: string }[]; sources?: { url: string }[] } };

/** A session with web-research loaded: its tools, its settings, what it placed and the choices it gives. */
function session(settings: Record<string, string> = {}) {
  const tools = new Map<
    string,
    { execute(id: string, input: object, signal?: AbortSignal, update?: undefined, ctx?: object): Promise<Answer> }
  >();
  const handlers = new Map<string, () => void>();
  const flags = new Map<string, string | undefined>();
  const placed = new Map<string, { activity?: object }>();
  const notices: string[] = [];
  const ctx = { ui: { notify: (message: string, kind: string) => notices.push(`${kind}: ${message}`) } };
  let choices: (() => Choice[]) | undefined;
  const pispark = {
    ui: { place: (point: string, placement: { activity?: object }) => placed.set(point, placement) },
    settings: { choices: (_setting: string, list: () => Choice[]) => (choices = list) },
  } as unknown as PiSpark;
  const pi = {
    registerFlag: (name: string) => flags.set(name, settings[name]),
    getFlag: (name: string) => flags.get(name),
    on: (event: string, handler: () => void) => handlers.set(event, handler),
    registerTool: (tool: { name: string } & NonNullable<ReturnType<typeof tools.get>>) => tools.set(tool.name, tool),
    events: { emit: (_name: string, take: (given: unknown) => void) => take(pispark) },
  } as unknown as ExtensionAPI;
  webResearch(pi);
  handlers.get("session_start")?.();
  return {
    flags,
    placed,
    notices,
    choices: () => choices!(),
    newRun: () => handlers.get("agent_start")?.(),
    run: (name: "search" | "read", input: object) => tools.get(`web_${name}`)!.execute("call", input, undefined, undefined, ctx),
  };
}

/** Each service's answer by its address, and the addresses asked, in order. */
function services(t: TestContext, answers: Record<string, (body: Record<string, unknown>) => Response>) {
  const asked: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    const at = Object.keys(answers).find((prefix) => url.startsWith(prefix));
    asked.push(at ?? url);
    assert.ok(at, `unexpected request to ${url}`);
    assert.equal(options.redirect, "error");
    return answers[at]!(options.body ? JSON.parse(String(options.body)) : {});
  });
  return asked;
}

const TAVILY = "https://api.tavily.com/search";
const EXA = "https://api.exa.ai/search";
const BRAVE = "https://api.search.brave.com/res/v1/web/search";
const pages = (n: number, from = "example.com") =>
  Array.from({ length: n }, (_, i) => ({ url: `https://${from}/${i}`, title: `Page ${i}`, content: "text ".repeat(20) }));

test("searches and reads stay in the activity line, in their own words; Search with offers Auto and each service by name", () => {
  const s = session();
  assert.deepEqual(s.placed.get("item.tool:web_search")?.activity, {
    doing: "Searching the web for",
    done: "Searched",
    object: "query",
    aside: "service",
    summary: ["searched the web", "searched the web {n} times"],
  });
  assert.equal((s.placed.get("item.tool:web_read")?.activity as { done: string }).done, "Read");
  assert.deepEqual(
    s.choices().map((c) => c.label),
    ["Auto", "Tavily", "Exa", "Brave", "Parallel", "Serper", "SearXNG"],
  );
});

test("without a service the tools say where to add a key; a key added while the session is open is used at once", async (t) => {
  const s = session();
  await assert.rejects(s.run("search", { query: "widgets" }), /add a key for one in Settings › Extensions & MCP › web-research/);
  const asked = services(t, { [BRAVE]: () => Response.json({ web: { results: pages(2) } }) });
  s.flags.set("brave-api-key", "brave-key");
  const found = await s.run("search", { query: "widgets" });
  assert.deepEqual(asked, [BRAVE]);
  assert.equal(found.details?.service, "Brave");
  // Brave only searches: reading needs one that reads pages.
  await assert.rejects(s.run("read", { url: "https://example.com/0", focus: "price" }), /needs a service that reads pages/);
});

test("Auto tries the services in order; a chosen one goes first", async (t) => {
  const asked = services(t, {
    [TAVILY]: () => Response.json({ results: pages(1, "tavily.example") }),
    [EXA]: () => Response.json({ results: pages(1, "exa.example") }),
  });
  const auto = session({ "tavily-api-key": "t", "exa-api-key": "e" });
  assert.equal((await auto.run("search", { query: "one" })).details?.service, "Tavily");
  const chosen = session({ "tavily-api-key": "t", "exa-api-key": "e", service: "exa" });
  assert.equal((await chosen.run("search", { query: "one" })).details?.service, "Exa");
  assert.deepEqual(asked, [TAVILY, EXA]);
});

test("a busy service is passed over for the next, says so, and rests before it is tried again", async (t) => {
  let busy = true;
  const asked = services(t, {
    [TAVILY]: () => (busy ? new Response("", { status: 429 }) : Response.json({ results: pages(1) })),
    [EXA]: () => Response.json({ results: pages(1, "exa.example") }),
  });
  const s = session({ "tavily-api-key": "t", "exa-api-key": "e" });
  const first = await s.run("search", { query: "one" });
  assert.equal(first.details?.service, "Exa");
  assert.deepEqual(
    first.details?.skipped?.map((x) => x.why),
    ["Tavily is busy."],
  );
  busy = false;
  // Resting: the next search goes straight to Exa.
  assert.equal((await s.run("search", { query: "two" })).details?.service, "Exa");
  assert.deepEqual(asked, [TAVILY, EXA, EXA]);
});

test("when every service fails, the search fails with each one's reason", async (t) => {
  services(t, {
    [TAVILY]: () => new Response("", { status: 401 }),
    [EXA]: () => new Response("", { status: 500 }),
  });
  const s = session({ "tavily-api-key": "t", "exa-api-key": "e" });
  await assert.rejects(s.run("search", { query: "one" }), /Tavily refused its key\. Exa answered with an error \(HTTP 500\)\./);
});

test("search that stops until the person acts is told once, and again after it worked; the agent reads the same directions", async (t) => {
  let status = 432;
  services(t, {
    [TAVILY]: () => (status === 200 ? Response.json({ results: pages(1) }) : new Response("", { status })),
    "https://api.tavily.com/extract": () => new Response("", { status }),
  });
  const s = session({ "tavily-api-key": "t" });
  const credit = "Tavily is out of credit. Add credit, or another service's key, in Settings › Extensions & MCP › web-research.";
  await assert.rejects(s.run("search", { query: "one" }), { message: credit });
  await assert.rejects(s.run("search", { query: "two" }), { message: credit });
  await assert.rejects(s.run("read", { url: "https://example.com/a", focus: "price" }), { message: credit });
  assert.deepEqual(s.notices, [`warning: Web search isn't working: ${credit}`]);
  status = 200;
  await s.run("search", { query: "three" });
  status = 401;
  await assert.rejects(s.run("search", { query: "four" }));
  assert.deepEqual(s.notices.slice(1), [
    "warning: Web search isn't working: Tavily refused its key. Replace the key, or add another service's, in Settings › Extensions & MCP › web-research.",
  ]);
});

test("a service that is only busy isn't told, until it stops too; the one still resting is named with it", async (t) => {
  let exa = 429;
  services(t, { [TAVILY]: () => new Response("", { status: 432 }), [EXA]: () => new Response("", { status: exa }) });
  const s = session({ "tavily-api-key": "t", "exa-api-key": "e" });
  await assert.rejects(s.run("search", { query: "one" }), { message: "Tavily is out of credit. Exa is busy." });
  assert.deepEqual(s.notices, []);
  exa = 401;
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 61_000 });
  await assert.rejects(s.run("search", { query: "two" }));
  assert.equal(s.notices.length, 1);
  assert.match(s.notices[0]!, /Tavily is out of credit\. Exa refused its key\. Add credit/);
});

test("when only reading stops, the warning says reading", async (t) => {
  services(t, {
    "https://api.tavily.com/extract": () => new Response("", { status: 432 }),
    [BRAVE]: () => Response.json({ web: { results: pages(1) } }),
  });
  const s = session({ "tavily-api-key": "t", "brave-api-key": "b", service: "brave" });
  await assert.rejects(s.run("read", { url: "https://example.com/a", focus: "price" }));
  await s.run("search", { query: "one" });
  await assert.rejects(s.run("read", { url: "https://example.com/a", focus: "price" }));
  assert.equal(s.notices.length, 1);
  assert.match(s.notices[0]!, /^warning: Reading web pages isn't working: Tavily is out of credit\./);
});

test("a search gives distinct public sources, five at most, and lists them for the conversation", async (t) => {
  services(t, {
    [TAVILY]: () =>
      Response.json({
        results: [
          { url: "https://user:secret@example.com/", title: "Credentials" },
          { url: "http://127.0.0.1/", title: "Local" },
          ...pages(8),
        ],
      }),
  });
  const found = await session({ "tavily-api-key": "t" }).run("search", { query: "widgets" });
  assert.equal(found.content[0].text.match(/https:\/\//g)?.length, 5);
  assert.deepEqual(
    found.details?.sources?.map((s) => s.url),
    pages(5).map((p) => p.url),
  );
});

test("reading a page uses a service that reads, skipping one that only searches, even when it is chosen", async (t) => {
  const asked = services(t, {
    "https://api.exa.ai/contents": (body) => {
      assert.deepEqual(body.urls, ["https://example.com/a"]);
      return Response.json({ results: [{ url: "https://example.com/a", highlights: ["The price is $5.", "Per month."] }] });
    },
  });
  const s = session({ "brave-api-key": "b", "exa-api-key": "e", service: "brave" });
  const read = await s.run("read", { url: "https://example.com/a", focus: "price" });
  assert.match(read.content[0].text, /^Source: https:\/\/example\.com\/a\nRelevant passages:\nThe price is \$5\.\n\nPer month\.$/);
  assert.equal(read.details?.service, "Exa");
  assert.deepEqual(asked, ["https://api.exa.ai/contents"]);
});

test("a run of research may make 25 requests; the next run starts afresh", async (t) => {
  services(t, { [TAVILY]: () => Response.json({ results: pages(1) }) });
  const s = session({ "tavily-api-key": "t" });
  for (let i = 0; i < 25; i++) assert.match((await s.run("search", { query: `q${i}` })).content[0].text, /Page 0/);
  assert.match((await s.run("search", { query: "one more" })).content[0].text, /budget for this run is used/);
  s.newRun();
  assert.match((await s.run("search", { query: "one more" })).content[0].text, /Page 0/);
});
