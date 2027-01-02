import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { dirname, join } from "node:path";
import test from "node:test";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { compileView, viewBundle } from "../src/core/extensions/view-compiler.js";
import { SessionRuntime } from "../src/core/runtime/session-runtime.js";
import { SessionHttp } from "../src/http/session-http.js";
import { createAppServer } from "../src/http/server.js";
import { addViewExtension, testHome, viewExtension } from "./fixtures/home.js";
import { noticeText } from "./fixtures/session.js";

const eventually = async (check: () => boolean, ms = 10_000) => {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

test("view compiler: one browser module on the page's shared Svelte, addressed by content", async () => {
  const hash = await compileView(join(viewExtension, "Counter.svelte"), viewExtension);
  const code = viewBundle(hash)!;
  assert.match(hash, /^[a-f0-9]{32}$/);
  // Child components are bundled in; Svelte itself comes from the page.
  assert.match(code, /Pressed here|pressed here/);
  assert.match(code, /__pisparkSvelte\["svelte\/internal\/client"\]/);
  assert.doesNotMatch(code, /from\s*["']svelte/);
  assert.match(code, /export\s*\{[^}]*default/);
  assert.equal(await compileView(join(viewExtension, "Counter.svelte"), viewExtension), hash, "same source, same address");
  await assert.rejects(compileView(join(viewExtension, "Broken.svelte"), viewExtension), /Broken\.svelte|Expected|Unexpected/);
});

test("view compiler: an edited component's styles get a new name, so a page that has the old ones adds them", async () => {
  const folder = mkdtempSync(join(tmpdir(), "pispark-styled-"));
  const file = join(folder, "Styled.svelte");
  const styleName = async (color: string) => {
    await writeFile(file, `<p class="x">Hi</p>\n<style>.x { color: ${color}; }</style>\n`);
    return /svelte-[a-z0-9]+/.exec(viewBundle(await compileView(file, folder))!)?.[0];
  };
  const red = await styleName("red");
  assert.ok(red);
  assert.notEqual(await styleName("blue"), red);
  assert.equal(await styleName("red"), red, "the same styles keep their name");
});

test("extensions show components with Pi's bus: points, props, calls back, entries with data, failures", async () => {
  const h = await testHome("pispark-views-");
  try {
    await h.agent("default", { name: "Default" });
    await addViewExtension(h.home, "default");
    // A component outside the extension's folder is refused.
    await writeFile(join(h.home, "agents", "default", "extensions", "Outside.svelte"), "<p>no</p>");
    h.provider.automatic = true;
    const runtime = new SessionRuntime({ ...h.configuration, callTimeoutMs: 300 });
    const session = await runtime.create({ folder: await h.folder("work") });
    const views = () => runtime.session(session.id).extensions.views;
    const notices = () => noticeText(runtime, session.id);

    // Placed while the extension loaded; each shows once compiled.
    await eventually(() => views().length === 9);
    assert.deepEqual(
      views().map(({ point, key, props }) => ({ point, key, props })),
      [
        { point: "session.input.above", key: "counter", props: { count: 0 } },
        { point: "session.input.actions", key: "", props: { on: false } },
        { point: "session.title", key: "", props: { text: "fixture chip" } },
        { point: "session.status", key: "", props: { text: "Fixture footer" } },
        { point: "session.details", key: "notes", props: { text: "Fixture details panel" } },
        { point: "session.header", key: "", props: { text: "Fixture banner" } },
        { point: "item.tool:shout", key: "", props: undefined },
        { point: "item.tool:chant", key: "", props: undefined },
        { point: "item.custom:note", key: "", props: undefined },
      ],
    );
    for (const { url } of views()) {
      assert.match(url, /^\/api\/views\/[a-f0-9]{32}\.js$/);
      assert.ok(viewBundle(url.slice(11, -3)), "the browser can load it");
    }
    const counterUrl = views()[0]!.url;

    // host.call runs a function of the component's own placement and gives back its result; the
    // extension shows new props at once, reusing the compiled component.
    assert.equal(await runtime.call(session.id, "session.input.above", "counter", "add", 2), 2);
    assert.deepEqual(views()[0], { point: "session.input.above", key: "counter", url: counterUrl, props: { count: 2 } });
    const code = (expected: string, detail?: RegExp) => (error: { code?: string; detail?: string }) =>
      error.code === expected && (!detail || detail.test(error.detail ?? ""));
    // The extension's own error comes back to the component; the session is unaffected.
    await assert.rejects(runtime.call(session.id, "session.input.above", "counter", "jam"), code("extension", /The counter is jammed/));
    // A function that never answers times out; a result that is not JSON is refused.
    await assert.rejects(runtime.call(session.id, "session.input.above", "counter", "hang"), code("timeout"));
    await assert.rejects(runtime.call(session.id, "session.input.above", "counter", "notJson"), code("extension", /must be JSON/));
    // A placement reaches only its own functions: the header has no "add", the counter no "removeCounter".
    await assert.rejects(runtime.call(session.id, "session.header", "", "add", 1), code("not-found"));
    await assert.rejects(runtime.call(session.id, "session.input.above", "counter", "removeCounter"), code("not-found"));

    // A custom entry with a placed component reaches the browser with its data, even with no terminal renderer.
    await runtime.start(session.id, "/note saved").completion;
    const page = runtime.items(session.id, {});
    const note = page.items.find((item) => item.role === "entry");
    assert.deepEqual({ customType: note?.customType, details: note?.details }, { customType: "note", details: { text: "saved" } });

    // The tool call's result carries Pi's details for the tool's point.
    await runtime.start(session.id, 'tool:shout:{"word":"hi"}').completion;
    const result = runtime.items(session.id, {}).items.find((item) => item.role === "toolResult" && item.toolName === "shout");
    assert.deepEqual(result?.details, { loud: "HI" });

    // Removing: an event with no component.
    await runtime.call(session.id, "session.header", "", "removeCounter");
    assert.equal(
      views().some((v) => v.key === "counter"),
      false,
    );

    // Refused and broken components are notices, not failures of the session.
    await runtime.call(session.id, "session.header", "", "placeOutside");
    await eventually(() => notices().some((n) => /not inside an extension this session loads/.test(n)));
    await runtime.call(session.id, "session.header", "", "placeBroken");
    await eventually(() => notices().some((n) => /Broken\.svelte could not be compiled/.test(n)));
    assert.equal(
      views().some((v) => v.key === "broken"),
      false,
    );
    // A point is an item of the history or one this host's client draws; anything else is refused.
    await runtime.call(session.id, "session.header", "", "placeNowhere");
    await eventually(() => notices().some((n) => /unknown point side\.panel/.test(n)));
    // Props can't take the names of what PiSpark gives every component: the view would never see its own.
    await runtime.call(session.id, "session.header", "", "placeTakenProp");
    await eventually(() => notices().some((n) => /props can't have data: PiSpark gives every component its own data/.test(n)));
    assert.equal(runtime.session(session.id).error, undefined);
    // Fenced Markdown blocks: a family of points, one per language.
    await runtime.call(session.id, "session.header", "", "placeFence");
    await eventually(() => views().some((v) => v.point === "markdown.fence:chart"));
    await runtime.call(session.id, "session.header", "", "placeFenceWithoutLanguage");
    await eventually(() => notices().some((n) => /unknown point markdown\.fence:(?!\w)/.test(n)));

    await runtime.shutdown();
  } finally {
    await h.remove();
  }
});

test("host.line stays open both ways, only for a page of PiSpark's own, and closes with the session", async () => {
  const h = await testHome("pispark-views-line-");
  const runtime = new SessionRuntime(h.configuration);
  const server = createAppServer({ sessions: new SessionHttp(runtime) });
  try {
    await h.agent("default", { name: "Default" });
    await addViewExtension(h.home, "default");
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
    const session = await runtime.create({ folder: await h.folder("work") });
    const counter = () => runtime.session(session.id).extensions.views.find((view) => view.key === "counter");
    await eventually(() => !!counter());
    const open = (name: string, origin: string | undefined = `http://${host}`) => {
      const query = new URLSearchParams({ point: "session.input.above", key: "counter", name });
      const web = new WebSocket(`ws://${host}/api/sessions/${session.id}/line?${query}`, origin ? { origin } : {});
      const heard: unknown[] = [];
      web.on("message", (data, binary) => heard.push(binary ? [...(data as Buffer)] : JSON.parse(String(data))));
      web.on("error", () => {});
      return { web, heard, closed: new Promise<number>((resolve) => web.on("close", resolve)) };
    };
    const line = open("echo");
    await once(line.web, "open");
    line.web.send(JSON.stringify("one"));
    line.web.send(JSON.stringify({ two: 2 }));
    await eventually(() => line.heard.length === 3);
    assert.deepEqual(line.heard, [[1, 2, 3], { said: "one" }, { said: { two: 2 } }]);
    line.web.send(JSON.stringify("bye"));
    await line.closed;
    await eventually(() => (counter()!.props as { count: number }).count === 100);

    assert.equal(await open("nothing").closed, 1008, "only a line of its own placement");
    for (const origin of ["https://elsewhere.example", ""]) assert.equal(await open("echo", origin).closed, 1006, "turned away");
    const wrong = open("echo");
    await once(wrong.web, "open");
    wrong.web.send("{");
    assert.equal(await wrong.closed, 1011);

    const last = open("echo");
    await once(last.web, "open");
    await runtime.shutdown();
    await last.closed;
  } finally {
    server.closeAllConnections();
    server.close();
    await h.remove();
  }
});

test("host.call over HTTP is a plain request and response: many calls never block the session", async () => {
  const h = await testHome("pispark-views-http-");
  const runtime = new SessionRuntime({ ...h.configuration, callTimeoutMs: 300 });
  const http = new SessionHttp(runtime);
  const server = createAppServer({ sessions: http });
  try {
    await h.agent("default", { name: "Default" });
    await addViewExtension(h.home, "default");
    h.provider.automatic = true;
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${address.port}`;
    const session = await runtime.create({ folder: await h.folder("work") });
    await eventually(() => runtime.session(session.id).extensions.views.length === 9);
    const call = (body: unknown) =>
      fetch(`${base}/api/sessions/${session.id}/calls`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: base },
        body: JSON.stringify(body),
      });

    // More calls than the server keeps command receipts for: each answers and is forgotten.
    for (let i = 0; i < 300; i++) {
      const response = await call({ point: "session.input.above", key: "counter", name: "add", data: 1 });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { result: i + 1 });
    }
    // The extension's own error, and a function the placement does not have.
    const jam = await call({ point: "session.input.above", key: "counter", name: "jam" });
    assert.equal(jam.status, 200);
    assert.deepEqual(await jam.json(), { error: "extension", detail: "The counter is jammed" });
    assert.equal((await call({ point: "session.header", key: "", name: "add" })).status, 404);
    assert.equal((await call({ point: "session.input.above", key: "counter", name: "add", extra: 1 })).status, 400);

    // A whole view: its component imports a static file of the extension (it gets an address) and reads
    // files from the folder its placement named, and nothing outside it.
    await runtime.call(session.id, "session.header", "", "placePage");
    await eventually(() => runtime.session(session.id).extensions.views.some((v) => v.point === "session.view"));
    const pageView = runtime.session(session.id).extensions.views.find((v) => v.point === "session.view")!;
    const bundle = await (await fetch(`${base}${pageView.url}`)).text();
    const assetUrl = /\/api\/views\/assets\/[a-f0-9]{32}\.svg/.exec(bundle)![0];
    const asset = await fetch(`${base}${assetUrl}`);
    assert.equal(asset.status, 200);
    assert.equal(asset.headers.get("content-type"), "image/svg+xml");
    assert.match(asset.headers.get("content-security-policy")!, /sandbox/);
    assert.match(await asset.text(), /<svg/);
    assert.equal((await fetch(`${base}/api/views/assets/${"0".repeat(32)}.svg`)).status, 404);
    const file = (query: Record<string, string>) => fetch(`${base}/api/sessions/${session.id}/files?${new URLSearchParams(query)}`);
    const items = await file({ point: "session.view", key: "page", path: "items.json" });
    assert.equal(items.status, 200);
    assert.equal(items.headers.get("cache-control"), "no-store");
    assert.match(items.headers.get("content-security-policy")!, /sandbox/);
    assert.deepEqual(await items.json(), { items: ["First listing", "Second listing"] });
    // Outside the folder, the folder itself, a placement that named no folder, an unknown query.
    assert.equal((await file({ point: "session.view", key: "page", path: "../index.mjs" })).status, 404);
    assert.equal((await file({ point: "session.view", key: "page", path: "." })).status, 404);
    assert.equal((await file({ point: "session.input.above", key: "counter", path: "items.json" })).status, 404);
    assert.equal((await file({ point: "session.view", key: "page", path: "items.json", extra: "1" })).status, 400);

    // Writing: only into a folder whose placement let its component write there.
    const put = (query: Record<string, string>, body: string | Blob) =>
      fetch(`${base}/api/sessions/${session.id}/files?${new URLSearchParams(query)}`, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream", Origin: base },
        body,
      });
    // The page's folder was offered for reading.
    assert.equal((await put({ point: "session.view", key: "page", path: "new.txt" }, "x")).status, 400);
    const inbox = await h.folder("inbox");
    mkdirSync(join(inbox, "photos"));
    const place = { point: "session.view", key: "inbox", title: "Inbox" };
    const view = { ...place, files: inbox };
    // Writing needs a folder to write into: refused with a notice, and nothing is placed.
    await runtime.call(session.id, "session.header", "", "offer", { ...place, writable: true });
    await eventually(() => noticeText(runtime, session.id).some((n) => n.includes("writable needs files")));
    assert.equal((await put({ point: "session.view", key: "inbox", path: "a.txt" }, "x")).status, 404);
    await runtime.call(session.id, "session.header", "", "offer", { ...view, writable: true });
    const to = (path: string) => ({ point: "session.view", key: "inbox", path });
    // A new file, in a folder that is there.
    const first = await put(to("photos/one.bin"), new Blob([Uint8Array.from([1, 2, 3])]));
    assert.equal(first.status, 201);
    assert.deepEqual(await first.json(), { size: 3 });
    assert.deepEqual([...readFileSync(join(inbox, "photos", "one.bin"))], [1, 2, 3]);
    // Replaced whole, and read back the way the component reads.
    assert.equal((await put(to("photos/one.bin"), "second")).status, 201);
    assert.equal(await (await file(to("photos/one.bin"))).text(), "second");
    // Refused: outside the folder, the folder itself, a folder that is not there, a folder's own name, an unknown query.
    for (const path of ["../escape.txt", ".", "missing/a.txt", "photos"]) assert.equal((await put(to(path), "x")).status, 400, path);
    assert.equal((await put({ ...to("a.txt"), extra: "1" }, "x")).status, 400);
    // A link inside the folder does not lead out of it (where the system lets a test make one).
    const outside = await h.folder("outside");
    let linked = true;
    try {
      symlinkSync(outside, join(inbox, "link"), "junction");
    } catch {
      linked = false;
    }
    if (linked) assert.equal((await put(to("link/a.txt"), "x")).status, 400);
    assert.deepEqual(readdirSync(outside), []);
    assert.equal(existsSync(join(dirname(inbox), "escape.txt")), false);
    // More than the cap is refused before it is read; nothing half-written stays.
    const tooLarge = await new Promise<number>((resolve, reject) => {
      const sent = httpRequest(
        `${base}/api/sessions/${session.id}/files?${new URLSearchParams(to("big.bin"))}`,
        { method: "POST", headers: { "Content-Type": "application/octet-stream", Origin: base, "Content-Length": 200 * 1024 * 1024 } },
        (response) => resolve(response.statusCode ?? 0),
      );
      sent.on("error", reject);
      sent.write("x");
    });
    assert.equal(tooLarge, 413);
    assert.deepEqual(readdirSync(join(inbox, "photos")), ["one.bin"]);
    assert.deepEqual(readdirSync(inbox).sort(), linked ? ["link", "photos"] : ["photos"]);
    // The placement no longer lets it write: the next write is refused.
    await runtime.call(session.id, "session.header", "", "offer", view);
    assert.equal((await put(to("photos/one.bin"), "third")).status, 400);
    assert.equal(readFileSync(join(inbox, "photos", "one.bin"), "utf8"), "second");
    await runtime.call(session.id, "session.header", "", "offer", { point: "session.view", key: "inbox", component: null });

    await runtime.call(session.id, "session.header", "", "removePage");
    assert.equal(
      runtime.session(session.id).extensions.views.some((v) => v.point === "session.view"),
      false,
    );
    assert.equal((await file({ point: "session.view", key: "page", path: "items.json" })).status, 404);

    // Sending a message still works.
    const response = await fetch(`${base}/api/commands`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: base },
      body: JSON.stringify({ commandId: randomUUID(), type: "start", sessionId: session.id, text: "hello" }),
    });
    assert.equal(response.status, 202);
    assert.equal(((await response.json()) as { error?: string }).error, undefined);
    await eventually(() => runtime.session(session.id).status === "idle");
  } finally {
    await http.shutdown();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await h.remove();
  }
});

test("a host that names no points offers only the items of the history", async () => {
  const h = await testHome("pispark-views-places-");
  try {
    await h.agent("default", { name: "Default" });
    await addViewExtension(h.home, "default");
    const runtime = new SessionRuntime({ ...h.configuration, points: undefined });
    const session = await runtime.create({ folder: await h.folder("work") });
    await eventually(() => runtime.session(session.id).extensions.views.length === 3);
    assert.deepEqual(
      runtime
        .session(session.id)
        .extensions.views.map((v) => v.point)
        .sort(),
      ["item.custom:note", "item.tool:chant", "item.tool:shout"],
    );
    assert.ok(noticeText(runtime, session.id).some((n) => /unknown point session\.input\.above/.test(n)));
    await runtime.shutdown();
  } finally {
    await h.remove();
  }
});

test("session.view takes offers: a key and a title each, six at most, requests to be shown counted; commands are listed", async () => {
  const h = await testHome("pispark-views-offers-");
  try {
    await h.agent("default", { name: "Default" });
    await addViewExtension(h.home, "default");
    const runtime = new SessionRuntime(h.configuration);
    const session = await runtime.create({ folder: await h.folder("work") });
    await eventually(() => runtime.session(session.id).extensions.views.length === 9);
    const offers = () =>
      runtime
        .session(session.id)
        .extensions.views.filter((v) => v.point === "session.view")
        .map(({ key, title, attention }) => ({ key, title, attention }));
    const badges = () =>
      runtime
        .session(session.id)
        .extensions.views.filter((v) => v.point === "session.view")
        .map((v) => v.badge);
    const refused = (reason: string) => noticeText(runtime, session.id).filter((n) => n.includes(reason)).length;
    // The fixture emits whatever it is given, with a component unless told otherwise.
    const emit = (view: object) => runtime.call(session.id, "session.header", "", "offer", view as never);
    const offer = (view: object) => emit({ point: "session.view", ...view });

    // The names from before the points are refused like any unknown point: there are no aliases.
    for (const old of ["session.page", "reply.above", "reply.footer", "tool:shout", "custom:note"]) {
      await emit({ point: old });
      await eventually(() => refused(`unknown point ${old}`) === 1);
    }

    // A view needs a key and a title of 1 to 40 characters; any contribution may have a title (a
    // panel's heading), and only a view asks for attention.
    await offer({ title: "No key" });
    await eventually(() => refused("session.view needs a key") === 1);
    for (const title of [undefined, "   ", "x".repeat(41), "two\nlines", 7]) await offer({ key: "a", title });
    await eventually(() => refused("a view needs a title of 1 to 40 characters") === 5);
    await offer({ key: "a", title: "A", attention: "yes" });
    await eventually(() => refused("attention must be true or false") === 1);
    await emit({ point: "session.input.below", title: "x".repeat(41) });
    await eventually(() => refused("a title is 1 to 40 characters") === 1);
    await emit({ point: "session.input.below", attention: true });
    await eventually(() => refused("session.input.below takes no attention: only a view does") === 1);
    assert.deepEqual(offers(), []);

    // Offers stay in the order first made; the same key updates its offer in place.
    await offer({ key: "a", title: "  First  " });
    await offer({ key: "b", title: "Second" });
    await offer({ key: "a", title: "First again" });
    await eventually(() => offers().length === 2);
    assert.deepEqual(offers(), [
      { key: "a", title: "First again", attention: undefined },
      { key: "b", title: "Second", attention: undefined },
    ]);

    // A view may carry a badge: a count or a few characters. Zero and nothing show none; only a view takes one.
    await offer({ key: "a", title: "First again", badge: 2 });
    await offer({ key: "b", title: "Second", badge: " new " });
    await eventually(() => badges().join() === "2,new");
    await offer({ key: "a", title: "First again", badge: 250 });
    await offer({ key: "b", title: "Second", badge: 0 });
    await eventually(() => badges().join() === "99+,");
    for (const badge of ["nine chars", -1, 1.5, true, "two\nlines"]) await offer({ key: "a", title: "First again", badge });
    await eventually(() => refused("a badge is a count or 1 to 8 characters") === 5);
    await emit({ point: "session.input.below", badge: 1 });
    await eventually(() => refused("session.input.below takes no badge: only a view does") === 1);
    await offer({ key: "a", title: "First again" });
    await eventually(() => badges().join() === ",");

    // A view may ask for half the screen instead of a column; only a view does.
    const wide = () =>
      runtime
        .session(session.id)
        .extensions.views.filter((v) => v.point === "session.view")
        .map((v) => v.wide);
    await offer({ key: "b", title: "Second", wide: true });
    await eventually(() => wide()[1] === true);
    assert.deepEqual(wide(), [undefined, true]);
    await offer({ key: "b", title: "Second", wide: "yes" });
    await eventually(() => refused("wide must be true or false") === 1);
    await emit({ point: "session.input.below", wide: true });
    await eventually(() => refused("session.input.below takes no wide: only a view does") === 1);
    await offer({ key: "b", title: "Second" });
    await eventually(() => wide()[1] === undefined);

    // A view may rise as a sheet on a phone; only a view does.
    await offer({ key: "b", title: "Second", sheet: true });
    await eventually(() => runtime.session(session.id).extensions.views.some((v) => v.key === "b" && v.sheet === true));
    await emit({ point: "session.input.below", sheet: true });
    await eventually(() => refused("session.input.below takes no sheet: only a view does") === 1);

    // Tools may have their calls drawn together; only a tool does, and not in the activity line as well.
    await emit({ point: "item.tool:look", group: "looking" });
    await eventually(() => runtime.session(session.id).extensions.views.some((v) => v.group === "looking"));
    await emit({ point: "session.input.below", group: "looking" });
    await eventually(() => refused("session.input.below takes no group: only a tool does") === 1);
    await emit({ point: "item.tool:look", group: "looking", activity: { doing: "a", done: "b" } });
    await eventually(() => refused("a tool is in the activity line or in a group, not both") === 1);

    // A tool may keep its calls in the activity line, in words of its own; only a tool does.
    const words = () => runtime.session(session.id).extensions.views.find((v) => v.point === "item.tool:look")?.activity;
    await emit({
      point: "item.tool:look",
      activity: {
        doing: " Looking up ",
        done: "Looked up",
        object: "query",
        aside: "service",
        summary: ["looked up", "looked up {n} times"],
      },
    });
    await eventually(() => !!words());
    assert.deepEqual(words(), {
      doing: "Looking up",
      done: "Looked up",
      object: "query",
      aside: "service",
      summary: ["looked up", "looked up {n} times"],
    });
    await emit({ point: "session.input.below", activity: { doing: "a", done: "b" } });
    await eventually(() => refused("session.input.below takes no activity: only a tool does") === 1);
    for (const [activity, reason] of [
      [{ done: "Looked" }, "activity.doing is 1 to 60 characters"],
      [{ doing: "a", done: "b", object: "a b" }, "activity.object is a field's name"],
      [{ doing: "a", done: "b", summary: ["one", "many"] }, "activity.summary's second phrase says {n}"],
      [{ doing: "a", done: "b", more: 1 }, "unknown field activity.more"],
    ] as const) {
      await emit({ point: "item.tool:look", key: "other", activity });
      await eventually(() => refused(reason) === 1);
    }
    await emit({ point: "item.tool:look", component: null });
    await eventually(() => !words());

    // Each request to be shown counts once; an update that does not ask leaves the count.
    await offer({ key: "b", title: "Second", attention: true });
    await offer({ key: "b", title: "Second", attention: true });
    await offer({ key: "b", title: "Second", attention: false });
    assert.equal(offers()[1]!.attention, 2);

    // Six at most. Updating one of them is not a seventh, and removing one makes room.
    for (const key of ["c", "d", "e", "f"]) await offer({ key, title: key });
    await eventually(() => offers().length === 6);
    await offer({ key: "g", title: "Seventh" });
    await eventually(() => refused("at most 6 views at session.view") === 1);
    await offer({ key: "f", title: "Sixth" });
    await offer({ key: "b", component: null });
    await offer({ key: "g", title: "Seventh" });
    await eventually(() => offers().length === 6 && offers().at(-1)!.key === "g");
    assert.deepEqual(
      offers().map((v) => v.title),
      ["First again", "c", "d", "e", "Sixth", "Seventh"],
    );
    assert.equal(refused("at most 6 views"), 1);
    // A view offered again after it was removed starts counting anew.
    await offer({ key: "c", component: null });
    await offer({ key: "b", title: "Second", attention: true });
    await eventually(() => offers().at(-1)!.key === "b");
    assert.equal(offers().at(-1)!.attention, 1);

    // The commands extensions registered with Pi, as Pi names them; descriptions on one line.
    assert.deepEqual(runtime.session(session.id).commands, [
      { name: "own" },
      { name: "page", description: "Offer the fixture page; 'show' asks to show it" },
      { name: "note" },
    ]);
    assert.equal(runtime.session(session.id).error, undefined);

    await runtime.shutdown();
  } finally {
    await h.remove();
  }
});

test("an extension keeps its state in Pi's session: the counter survives a restart", async () => {
  const h = await testHome("pispark-views-restart-");
  const runtimes: SessionRuntime[] = [];
  const runtime = () => {
    const created = new SessionRuntime(h.configuration);
    runtimes.push(created);
    return created;
  };
  try {
    await h.agent("default", { name: "Default" });
    await addViewExtension(h.home, "default");
    h.provider.automatic = true;
    const counter = (on: SessionRuntime, id: string) =>
      (on.session(id).extensions.views.find((view) => view.key === "counter")?.props as { count?: number } | undefined)?.count;
    const first = runtime();
    const session = await first.create({ folder: await h.folder("work") });
    // Pi writes the transcript once the session has a reply.
    await first.start(session.id, "hello").completion;
    for (let i = 0; i < 10; i++) await first.call(session.id, "session.input.above", "counter", "add", 1);
    await eventually(() => counter(first, session.id) === 10, 5000);
    await first.shutdown();

    const second = runtime();
    await second.open(session.id);
    await eventually(() => counter(second, session.id) === 10, 5000);
    assert.equal(await second.call(session.id, "session.input.above", "counter", "add", 1), 11);
    // The saved state is not a session item: nothing draws "counter" entries.
    assert.equal(
      second.items(session.id, {}).items.some((item) => item.customType === "counter"),
      false,
    );
  } finally {
    await Promise.allSettled(runtimes.map((r) => r.shutdown()));
    await h.remove();
  }
});
