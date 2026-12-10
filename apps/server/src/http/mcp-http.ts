import type { IncomingMessage, ServerResponse } from "node:http";
import { Type, type TProperties } from "typebox";
import { body, sendJson, statusOf } from "./io.js";
import { exact, shaped } from "./shape.js";
import { RuntimeError } from "../core/runtime/errors.js";
import { McpServers } from "../core/runtime/mcp-servers.js";
import type { McpRegistry } from "../core/runtime/mcp-registry.js";
import type { SiteIcon } from "../core/runtime/site-icons.js";
import { hasDesktop } from "../core/sign-in/where.js";
import type { Admission } from "./remote-http.js";

const taking = <P extends TProperties>(properties: P) => shaped(exact(properties), () => new RuntimeError("invalid-input"));
const name = Type.String({ minLength: 1, maxLength: 64, pattern: "^[A-Za-z0-9_-]+$" });
const BODIES = {
  none: taking({}),
  named: taking({ name }),
  add: taking({ source: Type.String({ minLength: 1, maxLength: 16_384 }), name: Type.Optional(name) }),
  use: taking({ name, on: Type.Boolean() }),
  search: taking({ query: Type.String({ maxLength: 200 }), cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 400 })) }),
  entry: taking({ name: Type.String({ minLength: 3, maxLength: 200, pattern: "^[A-Za-z0-9.-]+/[A-Za-z0-9._-]+$" }) }),
};

/** The address the browser reached PiSpark at (admitted, so ours): the remote address is served over HTTPS. */
const origin = (request: IncomingMessage, who: Admission) => `${who.local ? "http" : "https"}://${request.headers.host}`;

/** The page the service sends the browser back to: says how it went, in plain words. */
const page = (done: boolean) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>PiSpark</title>` +
  `<body style="font:15px system-ui;display:grid;place-items:center;height:90vh;color:#333"><p>${
    done ? "Signed in. You can close this tab and go back to PiSpark." : "This sign-in has ended. Start it again in PiSpark."
  }</p>`;

/**
 * `/api/mcp/*`: the MCP servers set up in Settings (list, add by pasting, use, check, sign in and
 * out, remove), and `/oauth/callback`, where a service sends the browser back after a sign-in.
 * Invoked only inside SessionHttp's guard. A sign-in's steps are read through the shared sign-in
 * routes (`/api/providers/auth/observe|cancel`), which answer for any sign-in by its own token.
 */
export class McpHttp {
  constructor(
    readonly servers: McpServers,
    readonly registry: McpRegistry,
  ) {}

  async callback(request: IncomingMessage, response: ServerResponse, who: Admission) {
    const done = this.servers.callback(`${origin(request, who)}${request.url}`);
    response.writeHead(done ? 200 : 410, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    response.end(page(done));
  }

  async handle(request: IncomingMessage, response: ServerResponse, path: string, who: Admission) {
    try {
      await this.answer(request, response, path, who);
    } catch (error) {
      // A refusal says why in words the page shows (what was wrong with a pasted server).
      if (!(error instanceof RuntimeError)) throw error;
      sendJson(response, statusOf(error), { error: error.code, ...(error.detail ? { detail: error.detail } : {}) });
    }
  }

  private async answer(request: IncomingMessage, response: ServerResponse, path: string, who: Admission) {
    if (request.method === "GET") return this.icon(response, path);
    if (request.method !== "POST") return sendJson(response, 405, { error: "method" });
    const input = await body(request);
    const servers = this.servers;
    switch (path) {
      case "/api/mcp":
        BODIES.none(input);
        break;
      case "/api/mcp/add": {
        const { source, name } = BODIES.add(input);
        for (const server of McpServers.fromPaste(source, name)) servers.save(server.name, server.config);
        break;
      }
      case "/api/mcp/use": {
        const { name, on } = BODIES.use(input);
        servers.use(name, on);
        break;
      }
      case "/api/mcp/check":
        await servers.check(BODIES.named(input).name);
        break;
      case "/api/mcp/remove":
        await servers.remove(BODIES.named(input).name);
        break;
      case "/api/mcp/sign-out":
        await servers.signOut(BODIES.named(input).name);
        break;
      case "/api/mcp/registry": {
        const { query, cursor } = BODIES.search(input);
        return sendJson(response, 200, await this.registry.search(query.trim(), cursor));
      }
      case "/api/mcp/registry/picks":
        BODIES.none(input);
        return sendJson(response, 200, { groups: await this.registry.picks() });
      case "/api/mcp/registry/add": {
        const addition = await this.registry.addition(BODIES.entry(input).name);
        servers.save(addition.name, addition.config);
        return sendJson(response, 200, { servers: servers.list(), added: addition.name });
      }
      case "/api/mcp/sign-in": {
        const { name } = BODIES.named(input);
        // The service sends the browser back to the address it reached PiSpark at (admitted, so ours).
        const redirect = `${origin(request, who)}/oauth/callback`;
        return sendJson(response, 201, await servers.signIn(name, redirect, who.local && hasDesktop() ? "here" : "elsewhere"));
      }
      default:
        return sendJson(response, 404, { error: "not-found" });
    }
    sendJson(response, 200, { servers: servers.list() });
  }

  /**
   * `GET /api/mcp/icon/<server>` and `/api/mcp/registry/icon/<registry name>`: a server's icon, read
   * from the web by this server and kept. Third-party pictures are served so they can't run anything.
   */
  private async icon(response: ServerResponse, path: string) {
    const server = /^\/api\/mcp\/icon\/([A-Za-z0-9_-]{1,64})$/.exec(path)?.[1];
    const entry = /^\/api\/mcp\/registry\/icon\/([A-Za-z0-9.-]+)\/([A-Za-z0-9._-]+)$/.exec(path);
    let icon: SiteIcon | undefined;
    if (server) {
      const info = this.servers.list().find((s) => s.name === server);
      icon = info ? await this.registry.serverIcon(info) : undefined;
    } else if (entry) icon = await this.registry.icon(`${entry[1]}/${entry[2]}`);
    else return sendJson(response, 404, { error: "not-found" });
    // No icon is ordinary (the page shows the initial instead), so it isn't an error.
    if (!icon) {
      response.writeHead(204, { "cache-control": "private, max-age=3600" });
      return response.end();
    }
    response.writeHead(200, {
      "content-type": icon.type,
      "content-length": icon.body.length,
      "cache-control": "private, max-age=86400",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "x-content-type-options": "nosniff",
    });
    response.end(icon.body);
  }
}
