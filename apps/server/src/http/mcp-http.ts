import type { IncomingMessage, ServerResponse } from "node:http";
import { Type, type TProperties } from "typebox";
import { body, sendJson, statusOf } from "./io.js";
import { exact, shaped } from "./shape.js";
import { RuntimeError } from "../core/runtime/errors.js";
import { McpServers } from "../core/runtime/mcp-servers.js";
import { hasDesktop } from "../core/sign-in/where.js";
import type { Admission } from "./remote-http.js";

const taking = <P extends TProperties>(properties: P) => shaped(exact(properties), () => new RuntimeError("invalid-input"));
const name = Type.String({ minLength: 1, maxLength: 64, pattern: "^[A-Za-z0-9_-]+$" });
const BODIES = {
  none: taking({}),
  named: taking({ name }),
  add: taking({ source: Type.String({ minLength: 1, maxLength: 16_384 }), name: Type.Optional(name) }),
  use: taking({ name, on: Type.Boolean() }),
  exposure: taking({ name, exposure: Type.Enum(["code", "direct"]) }),
};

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
    /** The address remote devices reach this server at, while remote access is on. */
    private readonly remoteHost: () => string | undefined,
  ) {}

  async callback(request: IncomingMessage, response: ServerResponse) {
    const host = request.headers.host ?? "localhost";
    const done = this.servers.callback(`http://${host}${request.url}`);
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
      case "/api/mcp/exposure": {
        const { name, exposure } = BODIES.exposure(input);
        servers.setExposure(name, exposure);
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
      case "/api/mcp/sign-in": {
        const { name } = BODIES.named(input);
        // The service sends the browser back to the address it reached PiSpark at.
        const remote = this.remoteHost();
        const redirect = who.local
          ? `http://${request.headers.host}/oauth/callback`
          : remote
            ? `https://${remote}/oauth/callback`
            : undefined;
        if (!redirect) throw new RuntimeError("invalid-input");
        return sendJson(response, 201, await servers.signIn(name, redirect, who.local && hasDesktop() ? "here" : "elsewhere"));
      }
      default:
        return sendJson(response, 404, { error: "not-found" });
    }
    sendJson(response, 200, { servers: servers.list() });
  }
}
