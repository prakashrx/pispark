import type { Choice } from "../contract/extension.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { body, logFailure, sendJson, statusOf } from "./io.js";
import { correlated } from "../core/logger.js";
import { Type, type Static, type TProperties } from "typebox";
import { ITEM_TYPES, type DiscoveredTool, type AgentTarget, type ItemTarget, type ResourceReference } from "../contract/agent-protocol.js";
import type { AgentStore } from "../core/agents/store.js";
import { AgentError, parseResource } from "../core/agents/format.js";
import { catalogIcon, checkCycles, extensionCatalog, listAgents, setExtensionValue, viewAgent } from "../core/agents/resolve.js";
import type { Icon } from "../core/agents/icon.js";
import { RuntimeError } from "../core/runtime/errors.js";
import { exact, shaped, type Same } from "./shape.js";

const MAXIMUM = 512 * 1024;
const target = Type.Union([exact({ agent: Type.String() }), exact({ session: Type.String() })]);
true satisfies Same<Static<typeof target>, AgentTarget>;
/** A layer, or `{library: "shared" | "bundled"}` for a file that lives in a library. */
const itemTarget = Type.Union([...target.anyOf, exact({ library: Type.Enum(["shared", "bundled"]) })]);
true satisfies Same<Static<typeof itemTarget>, ItemTarget>;
const type = Type.Enum(ITEM_TYPES);
const revision = Type.String({ pattern: "^[a-f0-9]{64}$" });
/** The revision a change was made against; empty for a layer that has none yet. */
const expectedRevision = Type.Union([revision, Type.Literal("")]);
const name = Type.String();
const path = Type.String();

/** What each operation takes: exactly these keys, each of its kind. What the values mean is the store's to check. */
const operation = <P extends TProperties>(properties: P) => shaped(exact(properties), () => new AgentError("invalid-input"));
const OPERATIONS = {
  read: operation({ target }),
  resources: operation({ target, type }),
  "resource/select": operation({ target, type, reference: Type.String(), on: Type.Boolean(), expectedRevision }),
  "resource/copy": operation({ target, type, name, from: itemTarget, expectedRevision }),
  "resource/promote": operation({ target, type, name, expectedRevision: revision }),
  create: operation({ name, description: Type.Optional(Type.String()), base: Type.Optional(Type.Array(Type.String())) }),
  save: operation({ target, expectedRevision, definition: Type.Unknown() }),
  delete: operation({ id: Type.String() }),
  "file/read": operation({ target: itemTarget, path }),
  "file/write": operation({ target: itemTarget, path, expectedRevision: Type.Union([revision, Type.Null()]), text: Type.String() }),
  "file/delete": operation({ target, path, expectedRevision: revision }),
  extensions: operation({}),
  "extension/setting": operation({
    extension: name,
    name,
    value: Type.Union([Type.String({ maxLength: 4096 }), Type.Number(), Type.Boolean(), Type.Null()]),
  }),
};

/**
 * GET /api/agents, GET /api/agents/<id>/icon, GET /api/extensions/<name>/icon and
 * GET /api/extensions/<name>/choices/<setting>[?agent=<id>] (the options an extension gives a choice of its own), then POST /api/agents/{read,create,save,delete,resources,resource/select,
 * resource/promote,file/read,file/write,file/delete,extensions,extension/setting}. A target is `{ agent: id }` or
 * `{ session: id }` (a session's own layer); file/read and file/write also take
 * `{ library: "shared" | "bundled" }`.
 *
 * Examples: GET /api/examples (the ones PiSpark ships), GET /api/examples/<id>/icon, and
 * POST /api/examples/<id>/add, which answers `{ agent }`, the person's own copy.
 */
export class AgentHttp {
  constructor(
    readonly store: AgentStore,
    /** The tools an agent's extensions register, found without a session. */
    private readonly tools?: (target: AgentTarget) => Promise<{ tools: DiscoveredTool[]; incomplete: boolean } | undefined>,
    /** The options an extension gives one of its choice settings, found without a session. */
    private readonly choices?: (extension: string, setting: string, agent?: string) => Promise<Choice[] | undefined>,
  ) {}
  private async sendChoices(request: IncomingMessage, response: ServerResponse, extension: string, setting: string) {
    const agent = new URL(request.url!, "http://localhost").searchParams.get("agent") ?? undefined;
    if (agent !== undefined && !/^[a-z0-9-]{1,48}$/.test(agent)) return sendJson(response, 400, { error: "invalid-input" });
    try {
      const found = await this.choices?.(extension, setting, agent);
      if (!found) return sendJson(response, 404, { error: "not-found" });
      sendJson(response, 200, { choices: found }, MAXIMUM);
    } catch (error) {
      logFailure(this.store.logger, request, error, { status: 502, code: "extension" });
      sendJson(response, 502, { error: "choices-failed" });
    }
  }

  async handle(request: IncomingMessage, response: ServerResponse) {
    const pathname = new URL(request.url!, "http://localhost").pathname;
    const agentIcon = request.method === "GET" && /^\/api\/agents\/([a-z0-9-]{1,48})\/icon$/.exec(pathname);
    if (agentIcon) return void this.icon(response, this.store.icon(agentIcon[1]!));
    const exampleIcon = request.method === "GET" && /^\/api\/examples\/([a-z0-9-]{1,48})\/icon$/.exec(pathname);
    if (exampleIcon) return void this.icon(response, this.store.exampleIcon(exampleIcon[1]!));
    const extensionIcon = request.method === "GET" && /^\/api\/extensions\/([A-Za-z0-9][A-Za-z0-9._-]{0,63})\/icon$/.exec(pathname);
    if (extensionIcon) return void this.icon(response, catalogIcon(this.store, extensionIcon[1]!));
    const choices =
      request.method === "GET" && /^\/api\/extensions\/([A-Za-z0-9][A-Za-z0-9._-]{0,63})\/choices\/([a-z][a-z0-9-]{0,63})$/.exec(pathname);
    if (choices) return void this.sendChoices(request, response, choices[1]!, choices[2]!);
    if (pathname.startsWith("/api/extensions/")) return sendJson(response, 404, { error: "not-found" });
    const requestId = randomUUID(),
      started = Date.now();
    await correlated({ requestId }, async () => {
      const url = new URL(request.url!, "http://localhost");
      const path = url.pathname;
      try {
        let result: unknown;
        const addExample = /^\/api\/examples\/([a-z0-9-]{1,48})\/add$/.exec(path);
        if (request.method === "GET" && path === "/api/agents" && !url.search) result = { agents: listAgents(this.store) };
        else if (request.method === "GET" && path === "/api/examples" && !url.search) result = { examples: this.store.examples() };
        else if (request.method === "POST" && addExample && !url.search) result = { agent: this.store.addExample(addExample[1]!) };
        else {
          if (request.method !== "POST" || url.search) throw new AgentError("not-found", 404);
          const value = await body(request, MAXIMUM);
          switch (path.slice("/api/agents/".length)) {
            case "read": {
              const viewed = OPERATIONS.read(value).target;
              // Listing an agent's tools loads its extensions; a failure leaves the list as switched.
              const discovered = await this.tools?.(viewed).catch(() => undefined);
              result = viewAgent(this.store, viewed, discovered);
              break;
            }
            case "extensions": {
              OPERATIONS.extensions(value);
              result = { extensions: extensionCatalog(this.store) };
              break;
            }
            case "extension/setting": {
              const i = OPERATIONS["extension/setting"](value);
              setExtensionValue(this.store, i.extension, i.name, i.value);
              result = { extensions: extensionCatalog(this.store) };
              break;
            }
            case "resources": {
              const i = OPERATIONS.resources(value);
              result = { resources: this.store.available(i.target, i.type) };
              break;
            }
            case "resource/select": {
              const i = OPERATIONS["resource/select"](value);
              if (!parseResource(i.reference)) throw new AgentError("invalid-input");
              result = this.store.select(i.target, i.type, i.reference as ResourceReference, i.on, i.expectedRevision);
              break;
            }
            case "resource/copy": {
              const i = OPERATIONS["resource/copy"](value);
              result = this.store.copyIn(i.target, i.type, i.name, i.from, i.expectedRevision);
              break;
            }
            case "resource/promote": {
              const i = OPERATIONS["resource/promote"](value);
              result = this.store.promote(i.target, i.type, i.name, i.expectedRevision);
              break;
            }
            case "create":
              result = this.store.create(OPERATIONS.create(value));
              break;
            case "save": {
              const i = OPERATIONS.save(value);
              result = this.store.save(i.target, i.expectedRevision, i.definition, (definition) =>
                checkCycles(this.store, i.target, definition),
              );
              break;
            }
            case "delete":
              this.store.remove(OPERATIONS.delete(value).id);
              result = {};
              break;
            case "file/read": {
              const i = OPERATIONS["file/read"](value);
              result = this.store.readFile(i.target, i.path);
              break;
            }
            case "file/write": {
              const i = OPERATIONS["file/write"](value);
              result = this.store.writeFile(i.target, i.path, i.expectedRevision, i.text);
              break;
            }
            case "file/delete": {
              const i = OPERATIONS["file/delete"](value);
              this.store.deleteFile(i.target, i.path, i.expectedRevision);
              result = {};
              break;
            }
            default:
              throw new AgentError("not-found", 404);
          }
        }
        // Encode before headers: an oversized response fails truthfully.
        sendJson(response, 200, result, MAXIMUM);
      } catch (error) {
        const known = error instanceof AgentError || error instanceof RuntimeError;
        const code = known ? error.code : "storage";
        const status = error instanceof AgentError ? error.status : error instanceof RuntimeError ? statusOf(error) : 500;
        logFailure(this.store.logger, request, error, { status, code, durationMs: Date.now() - started });
        sendJson(
          response,
          status,
          {
            error: code,
            requestId,
            ...(error instanceof AgentError && error.detail ? { detail: error.detail } : {}),
          },
          MAXIMUM,
        );
      }
    });
  }
  /**
   * An agent's or an extension's icon, from its folder. Served so it can't run anything (an SVG is a document); kept
   * for long, since its address changes with it. None is ordinary: the page shows the initial.
   */
  private icon(response: ServerResponse, icon: Icon | undefined) {
    let bytes: Buffer | undefined;
    try {
      bytes = icon && readFileSync(icon.file);
    } catch {
      bytes = undefined;
    }
    if (!icon || !bytes) {
      response.writeHead(404, { "cache-control": "no-store" });
      return response.end();
    }
    response.writeHead(200, {
      "content-type": icon.type,
      "content-length": bytes.length,
      "cache-control": "private, max-age=31536000, immutable",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      "x-content-type-options": "nosniff",
    });
    response.end(bytes);
  }
}
