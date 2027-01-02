import { createServer, type Server, type ServerResponse } from "node:http";
import { readFile, realpath, stat } from "node:fs/promises";
import { extname, resolve } from "node:path";

import type { SessionHttp } from "./session-http.js";
import { silentLogger, type SafeLogger } from "../core/logger.js";
import { isInside } from "../core/files.js";
import { logFailure, sendJson } from "./io.js";

const contentTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json",
};
/** Files at the root of the built web app that are served as they are (the PWA's manifest, worker and icons). */
const ROOT_FILES = new Set(["/favicon.svg", "/manifest.webmanifest", "/sw.js", "/icon-192.png", "/icon-512.png", "/icon-maskable-512.png"]);

/**
 * The encoding to answer a static file with: the build writes a Brotli and a gzip copy beside each
 * larger file (`<file>.br`, `<file>.gz`).
 */
function encodingFor(accepted: string | string[] | undefined): { suffix: string; name: string }[] {
  const header = String(accepted ?? "");
  const ways: { suffix: string; name: string }[] = [];
  if (/\bbr\b/.test(header)) ways.push({ suffix: ".br", name: "br" });
  if (/\bgzip\b/.test(header)) ways.push({ suffix: ".gz", name: "gzip" });
  return ways;
}

async function serveStatic(path: string, webRoot: string, response: ServerResponse, head: boolean, accepted?: string | string[]) {
  // Only the built entry, icon, and assets are served directly.
  if (path !== "/" && !ROOT_FILES.has(path) && !path.startsWith("/assets/")) return false;
  const file = resolve(webRoot, path === "/" ? "index.html" : `.${path}`);
  if (!isInside(webRoot, file)) return false;
  const contentType = contentTypes[extname(file)];
  if (!contentType) return false;

  try {
    const [root, canonicalFile] = await Promise.all([realpath(webRoot), realpath(file)]);
    // Containment must hold after resolving symlinks as well as before.
    if (!isInside(root, canonicalFile) || !(await stat(canonicalFile)).isFile()) return false;
    let body: Buffer | undefined;
    let encoding: string | undefined;
    for (const way of encodingFor(accepted)) {
      body = await readFile(canonicalFile + way.suffix).catch(() => undefined);
      if (body) {
        encoding = way.name;
        break;
      }
    }
    body ??= await readFile(canonicalFile);
    response.writeHead(200, {
      "Content-Type": contentType,
      "Content-Length": body.length,
      Vary: "Accept-Encoding",
      ...(encoding ? { "Content-Encoding": encoding } : {}),
      // Build files are named by their content: they never change, so a browser keeps them.
      ...(path.startsWith("/assets/") ? { "Cache-Control": "public, max-age=31536000, immutable" } : {}),
    });
    response.end(head ? undefined : body);
    return true;
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return false;
    throw error;
  }
}

export function createAppServer({
  webRoot,
  sessions,
  logger = silentLogger,
  instance,
}: {
  webRoot?: string;
  sessions?: SessionHttp;
  logger?: SafeLogger;
  /** Made at each start and given in `/api/health`, so the server and its launcher can tell it answered, not another program. */
  instance?: string;
} = {}): Server {
  const root = webRoot ? resolve(webRoot) : undefined;
  const server = createServer(async (request, response) => {
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Cache-Control", "no-store");
    try {
      let path: string;
      try {
        // Read the raw path, not a URL-normalized path which could hide traversal segments.
        path = decodeURIComponent((request.url ?? "/").split("?")[0] ?? "/");
      } catch {
        sendJson(response, 400, { error: "invalid-input" });
        return;
      }
      if (!path.startsWith("/") || /[\\\0]/.test(path) || path.split("/").some((part) => part.startsWith("."))) {
        sendJson(response, 400, { error: "invalid-input" });
        return;
      }
      // A service returns the browser to /oauth/callback after a sign-in PiSpark started.
      if (path === "/api" || path.startsWith("/api/") || path === "/oauth/callback") {
        if (sessions && path !== "/api/health") {
          await sessions.handle(request, response);
        } else if (path !== "/api/health") {
          sendJson(response, 404, { error: "not-found" });
        } else if (request.method === "GET") {
          sendJson(response, 200, { status: "ok", service: "pispark", ...(instance ? { instance } : {}) });
        } else {
          response.setHeader("Allow", "GET");
          sendJson(response, 405, { error: "invalid-input" });
        }
        return;
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        response.setHeader("Allow", "GET, HEAD");
        sendJson(response, 405, { error: "invalid-input" });
        return;
      }
      const accepted = request.headers["accept-encoding"];
      if (root && (await serveStatic(path, root, response, request.method === "HEAD", accepted))) return;
      // SPA fallback for non-asset, non-API GET requests.
      if (
        root &&
        request.method === "GET" &&
        !path.startsWith("/api/") &&
        !path.startsWith("/assets/") &&
        (await serveStatic("/", root, response, false, accepted))
      )
        return;
      sendJson(response, 404, { error: "not-found" });
    } catch (error) {
      // Request errors can contain provider/tool secrets: the logger keeps only what kind of error it was.
      logFailure(logger, request, error, { status: 500, code: "execution" });
      if (response.headersSent) response.end();
      else sendJson(response, 500, { error: "execution" });
    }
  });
  server.on("upgrade", (request, socket, head) => {
    socket.on("error", () => socket.destroy());
    if (sessions) sessions.upgrade(request, socket, head);
    else socket.destroy();
  });
  return server;
}
