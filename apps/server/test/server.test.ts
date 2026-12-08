import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { request, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { brotliCompressSync, brotliDecompressSync, gunzipSync, gzipSync } from "node:zlib";
import { SafeLogger } from "../src/core/logger.js";
import { createAppServer } from "../src/http/server.js";
import type { SessionHttp } from "../src/http/session-http.js";

async function listen(t: TestContext, server: Server): Promise<string> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(
    () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  );
  const address = server.address();
  assert(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

// The HTTP client's path option preserves malicious paths that fetch would normalize.
function rawGet(base: string, path: string) {
  return new Promise<{ status: number | undefined; body: string }>((resolve, reject) => {
    const req = request(base, { path }, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => {
        body += chunk;
      });
      response.on("end", () => resolve({ status: response.statusCode, body }));
      response.on("error", reject);
    });
    req.on("error", reject);
    req.end();
  });
}

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "pispark-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const webRoot = join(directory, "web");
  await mkdir(join(webRoot, "assets"), { recursive: true });
  await writeFile(join(webRoot, "index.html"), "<!doctype html><title>PiSpark</title>");
  await writeFile(join(webRoot, "assets", "app.js"), 'console.log("starter");');
  await writeFile(join(directory, "private.js"), "PRIVATE");
  return { directory, webRoot };
}

test("GET /api/health returns real service health", async (t) => {
  const base = await listen(t, createAppServer());
  const response = await fetch(`${base}/api/health`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /application\/json/);
  assert.deepEqual(await response.json(), { status: "ok", service: "pispark" });
  const post = await fetch(`${base}/api/health`, { method: "POST" });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get("allow"), "GET");
});

test("unknown API and asset paths return 404, never the app entry", async (t) => {
  const { webRoot } = await fixture(t);
  const base = await listen(t, createAppServer({ webRoot }));
  for (const path of ["/api", "/api/missing", "/assets/missing.js"]) {
    const response = await fetch(`${base}${path}`);
    assert.equal(response.status, 404, path);
    assert.match(response.headers.get("content-type") ?? "", /application\/json/);
  }
});

test("serves the SPA entry for frontend GET routes only", async (t) => {
  const { webRoot } = await fixture(t);
  const base = await listen(t, createAppServer({ webRoot }));
  for (const path of ["/missing", "/sessions/example?view=details", "/index.html"]) {
    const response = await fetch(`${base}${path}`);
    assert.equal(response.status, 200, path);
    assert.match(response.headers.get("content-type") ?? "", /text\/html/);
    assert.equal(await response.text(), "<!doctype html><title>PiSpark</title>");
  }
  assert.equal((await fetch(`${base}/missing`, { method: "HEAD" })).status, 404);
  assert.equal((await fetch(`${base}/missing`, { method: "POST" })).status, 405);
});

test("SPA fallback returns 404 when the entry is unavailable", async (t) => {
  const { webRoot } = await fixture(t);
  await rm(join(webRoot, "index.html"));
  const base = await listen(t, createAppServer({ webRoot }));
  assert.equal((await fetch(`${base}/sessions/example`)).status, 404);
});

test("serves built HTML and assets with types, HEAD, and method boundaries", async (t) => {
  const { webRoot } = await fixture(t);
  const base = await listen(t, createAppServer({ webRoot }));
  const html = await fetch(base);
  assert.equal(html.status, 200);
  assert.match(html.headers.get("content-type") ?? "", /text\/html/);
  assert.match(await html.text(), /PiSpark/);
  const asset = await fetch(`${base}/assets/app.js?v=1`);
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get("content-type") ?? "", /text\/javascript/);
  assert.equal(asset.headers.get("x-content-type-options"), "nosniff");
  const head = await fetch(base, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  assert(Number(head.headers.get("content-length")) > 0);
  assert.equal((await fetch(base, { method: "POST" })).status, 405);
});

test("build files go compressed when the browser takes it, and are kept for good; the entry is read fresh", async (t) => {
  const { webRoot } = await fixture(t);
  const source = "console.log('" + "x".repeat(4000) + "');";
  await writeFile(join(webRoot, "assets", "big.js"), source);
  await writeFile(join(webRoot, "assets", "big.js.br"), brotliCompressSync(source));
  await writeFile(join(webRoot, "assets", "big.js.gz"), gzipSync(source));
  const base = await listen(t, createAppServer({ webRoot }));
  const get = (path: string, encoding?: string) =>
    new Promise<{ headers: Record<string, string | string[] | undefined>; body: Buffer }>((resolve, reject) => {
      const req = request(base, { path, headers: encoding ? { "Accept-Encoding": encoding } : {} }, (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => resolve({ headers: response.headers, body: Buffer.concat(chunks) }));
      });
      req.on("error", reject);
      req.end();
    });
  const br = await get("/assets/big.js", "gzip, deflate, br");
  assert.equal(br.headers["content-encoding"], "br");
  assert.equal(brotliDecompressSync(br.body).toString(), source);
  assert.match(String(br.headers["cache-control"]), /immutable/);
  assert.equal(br.headers.vary, "Accept-Encoding");
  const gz = await get("/assets/big.js", "gzip");
  assert.equal(gz.headers["content-encoding"], "gzip");
  assert.equal(gunzipSync(gz.body).toString(), source);
  const plain = await get("/assets/big.js");
  assert.equal(plain.headers["content-encoding"], undefined);
  assert.equal(plain.body.toString(), source);
  // A file without compressed copies goes as it is.
  assert.equal((await get("/assets/app.js", "br")).headers["content-encoding"], undefined);
  // The entry names the current build files: never kept.
  assert.equal((await get("/", "br")).headers["cache-control"], "no-store");
});

test("rejects raw/encoded traversal, hidden files, backslashes and malformed paths", async (t) => {
  const { webRoot } = await fixture(t);
  const base = await listen(t, createAppServer({ webRoot }));
  for (const path of [
    "/assets/../../private.js",
    "/assets/%2e%2e/%2e%2e/private.js",
    "/assets/..%2f..%2fprivate.js",
    "/assets/%5c..%5cprivate.js",
    "/.env",
    "/assets/.env",
    "/assets/%00.js",
    "/assets/%zz.js",
  ]) {
    const response = await rawGet(base, path);
    assert.equal(response.status, 400, path);
    assert(!response.body.includes("PRIVATE"));
  }
});

test("does not follow asset directory symlinks outside the build root", async (t) => {
  const { directory, webRoot } = await fixture(t);
  // Windows directory junctions need no elevated symlink privilege.
  await symlink(directory, join(webRoot, "assets", "outside"), process.platform === "win32" ? "junction" : "dir");
  const base = await listen(t, createAppServer({ webRoot }));
  const response = await fetch(`${base}/assets/outside/private.js`);
  assert.equal(response.status, 404);
  assert(!(await response.text()).includes("PRIVATE"));
});

test("health works without a frontend build", async (t) => {
  const base = await listen(t, createAppServer());
  assert.equal((await fetch(base)).status, 404);
  assert.equal((await fetch(`${base}/api/health`)).status, 200);
});

test("a request that breaks is answered 500 and logged by its shape, not by what broke", async (t) => {
  const lines: string[] = [];
  const logger = new SafeLogger({ sink: async (line) => void lines.push(line) });
  const sessions = {
    handle: async () => {
      throw new RangeError("SECRET");
    },
  } as unknown as SessionHttp;
  const base = await listen(t, createAppServer({ sessions, logger }));
  const response = await fetch(`${base}/api/sessions/3f2b8c1e-9a4d-4e6f-8b1a-2c3d4e5f6a7b/items?limit=2`);
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: "execution" });
  await logger.close();
  const { timestamp, ...record } = JSON.parse(lines[0]!);
  assert.deepEqual(record, {
    level: "error",
    event: "http.failure",
    outcome: "failed",
    code: "execution",
    method: "GET",
    route: "/api/sessions/:id/items",
    status: 500,
    error: "RangeError",
  });
});

test("GET /api/health names this start, so another program on the port can be told apart", async (t) => {
  const base = await listen(t, createAppServer({ instance: "start-1" }));
  assert.deepEqual(await (await fetch(`${base}/api/health`)).json(), { status: "ok", service: "pispark", instance: "start-1" });
});
