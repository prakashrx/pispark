import type { IncomingMessage, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { McpHttp } from "./mcp-http.js";
import { McpServers } from "../core/runtime/mcp-servers.js";
import { McpRegistry } from "../core/runtime/mcp-registry.js";
import { SignIns } from "../core/sign-in/sign-in.js";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import { listFolder } from "../core/runtime/folders.js";
import { Type, type Static } from "typebox";
import { UUID } from "../contract/ids.js";
import { validEvents, type AppNotifications, type NotificationState } from "../contract/notification-protocol.js";
import type { CallRequest, Catalog, LiveFollow } from "../contract/protocol.js";
import type { ScheduleInput } from "../contract/schedule-protocol.js";
import type { Json } from "../contract/stream-ops.js";
import { CallError } from "../core/extensions/views.js";
import { HostLink } from "../core/host-link.js";
import { correlated, requestId, silentLogger, type SafeLogger } from "../core/logger.js";
import type { RemoteAccess } from "../core/remote/remote-access.js";
import { type SessionRuntime, RuntimeError } from "../core/runtime/session-runtime.js";
import { AgentHttp } from "./agent-http.js";
import { Commands, validCommand } from "./commands.js";
import { attentionOf } from "../contract/attention.js";
import { HOST_CONTRACT, hostApps, nowSummary, type ServerNow } from "../contract/host-bridge.js";
import { validAgentId } from "../core/agents/format.js";
import { listAgents } from "../core/agents/resolve.js";
import { HostHttp } from "./host-http.js";
import { body, failure, isLoopbackHost, logFailure, routeShape, sendJson, statusOf } from "./io.js";
import { Lines } from "./lines.js";
import { LiveStreams, MAX_FOLLOWED } from "./live-streams.js";
import { exact, shaped, Uuid, type Same } from "./shape.js";
import { Notifications } from "./notifications.js";
import type { ProviderHttp } from "./provider-http.js";
import { SecretsHttp } from "./secrets-http.js";
import { validEndpoint } from "./push.js";
import { RemoteHttp, type Admission } from "./remote-http.js";
import { SessionFiles } from "./session-files.js";
import { WorkspaceLive, listedForChanges } from "./workspace-live.js";

/**
 * Whether a proxy forwarded the request: proxies (Tailscale Serve, nginx, Caddy) mark what they forward,
 * and nginx left as it comes speaks HTTP/1.0 to the server behind it, which no browser does. Without
 * this, a proxy that passes neither the address nor a mark would make the internet look like this computer.
 */
function forwarded(request: IncomingMessage): boolean {
  const headers = request.headers;
  return (
    request.httpVersion === "1.0" ||
    ["x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip", "forwarded", "via", "tailscale-user-login"].some(
      (name) => headers[name] !== undefined,
    )
  );
}

/** A history page may carry one large item. */
const ITEMS_FRAME = 1024 * 1024;

const word = (pattern: string) => Type.String({ pattern });
/** An extension component's call: which placement, which of its functions, and optional JSON data (the body limit bounds it). */
const CallShape = exact({
  point: word("^[\\w.:-]{1,80}$"),
  key: word("^[\\w.:-]{0,64}$"),
  name: word("^[\\w.:-]{1,80}$"),
  data: Type.Optional(Type.Unsafe<Json>(Type.Unknown())),
});
true satisfies Same<Static<typeof CallShape>, CallRequest>;
const validCall = shaped(CallShape);

/** What a device says about its notifications; its push endpoint is checked after (`validEndpoint`). */
const endpoint = Type.String();
const validNotify = {
  state: shaped(exact({ endpoint: Type.Optional(endpoint) })),
  subscribe: shaped(exact({ endpoint, events: Type.Array(Type.String()) })),
  endpoint: shaped(exact({ endpoint })),
  presence: shaped(exact({ page: word("^[\\w-]{1,64}$"), visible: Type.Boolean() })),
  apps: shaped(exact({ agent: Type.Optional(Type.String()), muted: Type.Optional(Type.Boolean()) })),
};
/** The sessions a page follows on its live stream: each once, at most 16. */
const FollowShape = exact({
  rev: Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
  sessions: Type.Array(Uuid, { maxItems: MAX_FOLLOWED, uniqueItems: true }),
});
true satisfies Same<Static<typeof FollowShape>, LiveFollow>;
const validFollow = shaped(FollowShape);
/** A routine switched on or off. */
const validSwitch = shaped(exact({ on: Type.Boolean() }));

/**
 * The HTTP API: who may ask (admission), and which route answers. Commands, live streams and the
 * bytes a session serves have modules of their own; the agent, provider, host and remote APIs too.
 */
export class SessionHttp {
  private requests = 0;
  private closed = false;
  private readonly agents: AgentHttp;
  private readonly host: HostHttp;
  private readonly remote?: RemoteHttp;
  private readonly commands: Commands;
  private readonly files: SessionFiles;
  private readonly live: LiveStreams;
  private readonly lines: Lines;
  private readonly workspace: WorkspaceLive;
  private readonly notifications: Notifications;
  private readonly secrets: SecretsHttp;
  private readonly mcp: McpHttp;
  private readonly untouch: () => void;
  private stopNotifying?: () => void;

  constructor(
    readonly runtime: SessionRuntime,
    private readonly developmentOrigin?: string,
    private readonly providers?: ProviderHttp,
    private readonly logger: SafeLogger = silentLogger,
    host?: HostHttp,
    remote?: RemoteAccess,
  ) {
    // Every server answers /api/host; one the launcher did not start is simply not managed.
    this.host =
      host ??
      new HostHttp(
        new HostLink(
          () => runtime.runningWork(),
          () => {},
        ),
        runtime.dataFolder,
        () => runtime.runningWork(),
        () => runtime.address,
        () => runtime.serverName(),
      );
    this.agents = new AgentHttp(
      runtime.agents,
      (target) => runtime.discoverTools(target),
      (extension, setting, agent) => runtime.choices(extension, setting, agent),
    );
    this.remote =
      remote &&
      new RemoteHttp(
        remote,
        (device) => this.endRemote(device),
        () => runtime.serverName(),
      );
    this.commands = new Commands(runtime, this.logger);
    this.secrets = new SecretsHttp(runtime.secrets, this.logger);
    const mcpServers = new McpServers(runtime.agents, () => runtime.mcp(), providers?.auth.flows ?? new SignIns());
    this.mcp = new McpHttp(
      mcpServers,
      new McpRegistry(
        () => mcpServers.list(),
        (name) => runtime.secrets.field(name) !== undefined,
      ),
    );
    this.files = new SessionFiles(runtime);
    this.workspace = new WorkspaceLive({
      sessions: () => [listedForChanges(this.runtime.list()), this.runtime.archivedCount(), this.runtime.unreadableSessions],
      // Which agents there are and what each is (an app or not): an app made or removed shows without a reload.
      agents: () => this.runtime.agentsListed().map(({ id, name, home, valid }) => [id, name, home, valid]),
      schedules: () => this.runtime.listSchedules(),
      routines: () => this.runtime.listRoutines(),
      processes: () => this.runtime.runningProcesses(),
      host: () => this.host.changes(),
    });
    this.lines = new Lines(this.runtime);
    this.live = new LiveStreams(runtime, this.workspace, this.logger);
    this.untouch = runtime.onTouched(() => this.workspace.poke());
    this.notifications = new Notifications(join(runtime.dataFolder, "notifications"), () => this.runtime.list());
    this.watchForNotifications();
  }

  async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    return correlated({ requestId: requestId() }, () => this.handleRequest(request, response));
  }

  /** A component's open line (`host.line`): let in as any request is, and only from a page of PiSpark's own. */
  upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
    const who = this.admit(request);
    if (!who || !request.headers.origin) return void socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    if (!who.local && !who.device) return void socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
    if (this.closed) return void socket.end("HTTP/1.1 503 Service Unavailable\r\n\r\n");
    this.lines.open(request, socket, head);
  }

  async shutdown() {
    this.closed = true;
    this.lines.close();
    this.untouch();
    this.workspace.close();
    this.live.endAll();
    // Both owners begin cleanup even if the other throws or never settles.
    const results = await Promise.allSettled([
      Promise.resolve().then(() => this.providers?.shutdown()),
      Promise.resolve().then(() => this.runtime.shutdown()),
    ]);
    const failed = results.find((r) => r.status === "rejected");
    if (failed?.status === "rejected") throw failed.reason;
  }

  /**
   * Only requests on a loopback socket, for a loopback Host, or for an address remote access accepts
   * (Tailscale's while it is on, the owner's own behind their proxy). Same-origin only.
   *
   * A loopback Host may name any port: an SSH tunnel (`ssh -L 3300:127.0.0.1:3000`) reaches this
   * server as `127.0.0.1:3300`. The Host check is there against DNS rebinding, which a literal
   * loopback name already rules out; other pages on this computer are still refused by the Origin check.
   */
  private admit(request: IncomingMessage): Admission | undefined {
    const socket = request.socket.localAddress;
    if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(socket ?? "")) return;
    const host = request.headers.host;
    const local = !!host && isLoopbackHost(host);
    if (!host || (!local && !this.remote?.accepts(host))) return;
    // A forwarded request is never this computer, even if a proxy rewrote its Host to a loopback one.
    if (local && forwarded(request)) return;
    const origin = request.headers.origin;
    if (origin && origin !== (local ? `http://${host}` : `https://${host}`) && !(local && origin === this.developmentOrigin)) return;
    // The one page another site may send the browser to: where a service returns after a sign-in
    // PiSpark started. It only finishes that sign-in, matched by its one-time state.
    const callback = request.method === "GET" && request.url?.startsWith("/oauth/callback?");
    if (request.headers["sec-fetch-site"] === "cross-site" && !callback) return;
    // Non-browser clients may omit Origin. Browser mutations must carry it.
    if (request.method !== "GET" && request.method !== "HEAD" && request.headers["sec-fetch-site"] && !origin) return;
    if (local) return { local: true };
    const device = this.remote!.device(request);
    return { local: false, ...(device ? { device } : {}) };
  }

  private async handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const who = this.admit(request);
    if (!who) {
      this.logger.event("http.reject", { outcome: "rejected", code: "forbidden" });
      sendJson(response, 403, { error: "forbidden" });
      return;
    }
    if (this.closed || this.requests >= 32) {
      this.logger.event("http.reject", { outcome: "rejected", code: this.closed ? "closed" : "limit", route: routeShape(request.url) });
      sendJson(response, 503, { error: "limit" });
      return;
    }
    this.requests++;
    try {
      await this.route(request, response, who);
    } catch (error) {
      logFailure(this.logger, request, error);
      if (response.headersSent || response.destroyed) response.destroy();
      else sendJson(response, statusOf(error), { error: failure(error) });
    } finally {
      this.requests--;
    }
  }

  private async route(request: IncomingMessage, response: ServerResponse, who: Admission): Promise<void> {
    const url = new URL(request.url!, "http://localhost");
    const path = url.pathname;
    const method = request.method;
    const plain = !url.search;
    const device = who.local ? undefined : who.device?.id;
    const remotePath = path === "/api/remote" || path.startsWith("/api/remote/");
    // A service returning from a sign-in PiSpark started: matched by its one-time state, not by device,
    // since the browser it lands in may not send the pairing cookie (or never paired: the phone app).
    if (path === "/oauth/callback" && method === "GET") return this.mcp.callback(request, response, who);
    // A device at the remote address that hasn't paired may only ask what it is, and pair.
    if (!who.local && !who.device && !(remotePath && ["/api/remote/me", "/api/remote/pair"].includes(path)))
      return sendJson(response, 401, { error: "unpaired" });
    if (remotePath && this.remote && plain) return this.remote.handle(request, response, path, who);
    if ((path === "/api/mcp" || path.startsWith("/api/mcp/")) && plain) return this.mcp.handle(request, response, path, who);
    if (/^\/api\/(agents|examples)(\/|$)|^\/api\/extensions\//.test(path)) return this.agents.handle(request, response);
    if (path.startsWith("/api/notifications/") && plain && method === "POST")
      return this.notify(path, request, response, device ?? "local");
    if (path === "/api/live" && plain && method === "GET") return this.live.open(response, device);
    const stream = /^\/api\/live\/([\w-]+)$/.exec(path);
    if (stream && UUID.test(stream[1]!) && plain && method === "POST") {
      this.live.follow(stream[1]!, validFollow(await body(request)), device);
      return sendJson(response, 200, {});
    }
    if (path === "/api/host" && plain) return this.host.handle(request, response);
    if (path === "/api/host/notes" && plain && method === "GET") return this.host.notes(response);
    if (path.startsWith("/api/providers") && this.providers) return this.providers.handle(request, response, who.local);
    if ((path === "/api/secrets" || path.startsWith("/api/secrets/")) && plain) return this.secrets.handle(request, response, path);
    if (path === "/api/settings" && plain && (method === "GET" || method === "POST"))
      return sendJson(response, 200, method === "GET" ? this.runtime.settings() : this.runtime.updateSettings(await body(request)));
    if (await this.background(request, response, path, url)) return;

    if (method === "POST" && path === "/api/commands" && plain)
      return sendJson(response, 202, await this.commands.answer(validCommand(await body(request))));
    if (method === "GET" && /^\/api\/receipts\/[\w-]+$/.test(path) && plain) {
      const receipt = this.commands.receipt(path.split("/").at(-1)!);
      return sendJson(response, receipt ? 200 : 404, receipt ?? { error: "unknown-receipt" });
    }
    const appData = /^\/api\/apps\/([^/]+)\/data$/.exec(path);
    if (appData && method === "GET" && plain) return sendJson(response, 200, await this.runtime.appData(appData[1]!));
    const appDelete = /^\/api\/apps\/([^/]+)\/delete$/.exec(path);
    if (appDelete && method === "POST" && plain) return sendJson(response, 200, (await this.runtime.deleteApp(appDelete[1]!), {}));
    const appLog = /^\/api\/apps\/([^/]+)\/log$/.exec(path);
    if (appLog && method === "GET" && plain) return sendJson(response, 200, this.runtime.appLog(appLog[1]!));
    if (method === "GET" && path === "/api/catalog" && plain)
      return sendJson(response, 200, {
        home: homedir(),
        recentFolders: this.runtime.recentFolders(),
        folder: this.runtime.defaultFolder(),
        separator: sep,
      } satisfies Catalog);
    // What one folder on the host holds, by name, for completing a path as it is typed (`&files`: its files too).
    if (method === "GET" && path === "/api/folders") {
      const asked = url.searchParams.get("path");
      if (asked === null || asked.length > 4096 || ![...url.searchParams.keys()].every((k) => k === "path" || k === "files"))
        return sendJson(response, 400, { error: "invalid-input" });
      return sendJson(response, 200, await listFolder(asked, url.searchParams.has("files")), 512 * 1024);
    }
    if (method === "GET" && path === "/api/sessions" && (plain || url.search === "?archived")) {
      // The sessions in use, or (`?archived`) the ones put away; the newest 256 either way.
      const sessions = (plain ? this.runtime.list() : this.runtime.archived()).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      return sendJson(response, 200, {
        sessions: sessions.slice(-256),
        truncated: sessions.length > 256,
        unreadable: this.runtime.unreadableSessions,
        archived: this.runtime.archivedCount(),
      });
    }
    const view = /^\/api\/views\/([a-f0-9]{32})\.js$/.exec(path);
    if (method === "GET" && view && plain) return this.files.component(view[1]!, response);
    const asset = /^\/api\/views\/assets\/([a-f0-9]{32}\.[a-z0-9]{2,5})$/.exec(path);
    if (method === "GET" && asset && plain) return this.files.asset(asset[1]!, response);
    await this.session(request, response, url);
  }

  /** `/api/sessions/<id>/…`: one session, its files, its history. Its live document comes on the page's stream. */
  private async session(request: IncomingMessage, response: ServerResponse, url: URL): Promise<void> {
    const path = url.pathname;
    const method = request.method;
    const plain = !url.search;
    const sub = /^\/api\/sessions\/([\w-]+)(\/.*)?$/.exec(path);
    const id = sub && UUID.test(sub[1]!) ? sub[1]! : undefined;
    const rest = sub?.[2] ?? "";
    if (id && method === "GET" && rest === "/files") return this.files.file(id, url.searchParams, response);
    if (id && method === "POST" && rest === "/files")
      return this.upload(request, response, () => this.files.put(id, url.searchParams, request));
    // The session's files: what the person attached and what the agent made (its artifacts).
    if (id && rest === "/attachments" && plain) {
      if (method === "GET") return sendJson(response, 200, { files: this.runtime.files(id) });
      if (method === "POST") return this.upload(request, response, () => this.files.attach(id, request));
    }
    const attachment = /^\/attachments\/([^/]+(?:\/[^/]+)*)$/.exec(rest);
    if (id && method === "GET" && attachment && plain) return this.files.attachment(id, attachment[1]!, response);
    if (id && method === "POST" && rest === "/calls" && plain) return this.call(id, validCall(await body(request)), response);
    if (id && method === "GET" && rest === "" && plain) return sendJson(response, 200, this.runtime.session(id));
    const match = /^\/items(?:\/([\w-]{1,64})\/parts\/(\d{1,3}))?$/.exec(rest);
    if (!id || method !== "GET" || !match) return sendJson(response, 404, { error: "not-found" });
    const [, itemId, part] = match;
    if (itemId) return this.files.part(id, itemId, Number(part), url.searchParams, response);
    return sendJson(response, 200, this.runtime.items(id, historyQuery(url.searchParams)), ITEMS_FRAME);
  }

  /** Stores a request's raw body as a file and answers what was stored. A refusal is logged like any failed request. */
  private async upload(request: IncomingMessage, response: ServerResponse, store: () => Promise<unknown>): Promise<void> {
    try {
      sendJson(response, 201, await store());
    } catch (error) {
      // A refused upload is not read further; the connection closes with the answer.
      response.setHeader("Connection", "close");
      const code = failure(error);
      const status = code === "limit" ? 413 : statusOf(error);
      logFailure(this.logger, request, error, { status, code });
      sendJson(response, status, { error: code });
    }
  }

  /** Schedules, background processes and routines. True when one of their routes answered. */
  private async background(request: IncomingMessage, response: ServerResponse, path: string, url: URL): Promise<boolean> {
    const method = request.method;
    const plain = !url.search;
    // Schedules: every one (`GET`), add one (`POST`), change, run now or remove one (`POST`).
    if (path === "/api/schedules" && plain && (method === "GET" || method === "POST")) {
      if (method === "GET") sendJson(response, 200, this.runtime.listSchedules(), 1024 * 1024);
      else sendJson(response, 201, this.runtime.addSchedule((await body(request)) as ScheduleInput));
      return true;
    }
    const schedule = /^\/api\/schedules\/([\w-]+)(?:\/(run|remove))?$/.exec(path);
    if (schedule && method === "POST" && UUID.test(schedule[1]!) && plain) {
      const [, id, action] = schedule;
      if (action === "run") {
        await this.runtime.runSchedule(id!);
        sendJson(response, 202, {});
      } else if (action === "remove") {
        this.runtime.removeSchedule(id!);
        sendJson(response, 200, {});
      } else sendJson(response, 200, this.runtime.updateSchedule(id!, (await body(request)) as ScheduleInput));
      return true;
    }
    // Processes: every one still running; a session's; one's output after a point; stop one.
    if (path === "/api/processes" && plain && method === "GET") {
      sendJson(response, 200, this.runtime.runningProcesses(), 1024 * 1024);
      return true;
    }
    const processes = /^\/api\/sessions\/([\w-]+)\/processes(?:\/([\w-]+)\/(output|stop))?$/.exec(path);
    if (processes && UUID.test(processes[1]!)) {
      const [, sessionId, id, action] = processes;
      if (!action && method === "GET" && plain) {
        sendJson(response, 200, { processes: this.runtime.listProcesses(sessionId!) });
        return true;
      }
      if (action === "output" && method === "GET") {
        if ([...url.searchParams.keys()].some((key) => key !== "since")) throw new RuntimeError("invalid-input");
        sendJson(response, 200, this.runtime.processOutput(sessionId!, id!, Number(url.searchParams.get("since") ?? "0")), 1024 * 1024);
        return true;
      }
      if (action === "stop" && method === "POST" && plain) {
        this.runtime.stopProcess(sessionId!, id!);
        sendJson(response, 202, {});
        return true;
      }
    }
    // What is for the person, for a host showing this server off screen: read only, it empties nothing.
    if (path === "/api/now" && plain && method === "GET") {
      const sessions = this.runtime.list();
      const attention = attentionOf(
        { sessions, schedules: this.runtime.listSchedules().schedules, routines: this.runtime.listRoutines().routines },
        Date.now(),
      );
      sendJson(response, 200, {
        v: HOST_CONTRACT,
        ...this.host.identity(),
        ...nowSummary(attention),
        apps: hostApps(listAgents(this.runtime.agents), sessions),
        muted: this.notifications.mutedApps(),
      } satisfies ServerNow);
      return true;
    }
    // Routines agents offer: every one (`GET`), switch one on or off (`POST {on}`), run one now.
    if (path === "/api/routines" && plain && method === "GET") {
      sendJson(response, 200, this.runtime.listRoutines(), 1024 * 1024);
      return true;
    }
    const routine = /^\/api\/routines\/([^/]+)\/([^/]+)(?:\/(run))?$/.exec(path);
    if (routine && method === "POST" && plain) {
      const [, agent, id, action] = routine;
      if (action === "run") {
        await this.runtime.runRoutine(agent!, id!);
        sendJson(response, 202, {});
      } else sendJson(response, 200, this.runtime.setRoutine(agent!, id!, validSwitch(await body(request)).on));
      return true;
    }
    return false;
  }

  /**
   * An extension component's `host.call(name, data)`: a plain request and response. The result, or
   * the extension's own error message; nothing is retained once it answers.
   */
  private async call(id: string, call: CallRequest, response: ServerResponse) {
    try {
      const result = await this.runtime.call(id, call.point, call.key, call.name, call.data);
      sendJson(response, 200, result === undefined ? {} : { result });
    } catch (error) {
      // The extension's own error is an answer like a result: the component shows it.
      if (!(error instanceof CallError)) throw error;
      if (!response.headersSent && !response.destroyed) sendJson(response, 200, { error: failure(error), detail: error.detail });
    }
  }

  /** The session list is watched for notifications only while some device is subscribed. */
  private watchForNotifications() {
    if (this.notifications.active && !this.stopNotifying) {
      this.notifications.sessionsChanged();
      this.stopNotifying = this.workspace.listen((areas) => {
        if (areas.includes("sessions")) this.notifications.sessionsChanged();
      });
    } else if (!this.notifications.active && this.stopNotifying) {
      this.stopNotifying();
      this.stopNotifying = undefined;
    }
  }

  /** `/api/notifications/*`: this device's notifications (design set 9). All POST, with the device's push endpoint. */
  private async notify(path: string, request: IncomingMessage, response: ServerResponse, device: string) {
    const input = await body(request, 8192);
    const known = <T extends string | undefined>(endpoint: T): T => {
      if (endpoint !== undefined && !validEndpoint(endpoint)) throw new RuntimeError("invalid-input");
      return endpoint;
    };
    switch (path) {
      case "/api/notifications/state": {
        const state = this.notifications.state(device, known(validNotify.state(input).endpoint));
        return sendJson(response, 200, { publicKey: this.notifications.keys.publicKey, ...state } satisfies NotificationState);
      }
      case "/api/notifications/subscribe": {
        const { endpoint, events } = validNotify.subscribe(input);
        if (!validEvents(events)) throw new RuntimeError("invalid-input");
        this.notifications.subscribe(device, known(endpoint), events);
        this.watchForNotifications();
        return sendJson(response, 200, {});
      }
      case "/api/notifications/unsubscribe":
        this.notifications.unsubscribe(device, known(validNotify.endpoint(input).endpoint));
        this.watchForNotifications();
        return sendJson(response, 200, {});
      case "/api/notifications/test":
        return sendJson(response, 200, { sent: await this.notifications.test(device, known(validNotify.endpoint(input).endpoint)) });
      case "/api/notifications/pending":
        return sendJson(response, 200, { notifications: this.notifications.take(device, known(validNotify.endpoint(input).endpoint)) });
      case "/api/notifications/apps": {
        // Whose news never notifies is the person's, on every device; it needs no subscription.
        const { agent, muted } = validNotify.apps(input);
        if ((agent === undefined) !== (muted === undefined) || (agent !== undefined && !validAgentId(agent)))
          throw new RuntimeError("invalid-input");
        if (agent !== undefined && muted !== undefined) this.notifications.muteApp(agent, muted);
        return sendJson(response, 200, { muted: this.notifications.mutedApps() } satisfies AppNotifications);
      }
      case "/api/notifications/presence": {
        const { page, visible } = validNotify.presence(input);
        this.notifications.present(device, page, visible);
        return sendJson(response, 200, {});
      }
    }
    sendJson(response, 404, { error: "not-found" });
  }

  /** Ends the live streams of one paired device, or of every remote device; a removed device is told nothing more. */
  private endRemote(device?: string) {
    this.live.endRemote(device);
    if (device !== undefined) {
      this.notifications.forgetDevice(device);
      this.watchForNotifications();
    }
  }
}

/** A history page's query: `before` or `after` an item, and how many. */
function historyQuery(query: URLSearchParams): { before?: string; after?: string; limit?: number } {
  const { before, after, limit } = Object.fromEntries(query);
  const token = /^[\w-]{1,64}$/;
  if (
    [...query.keys()].some((key) => !["before", "after", "limit"].includes(key)) ||
    (before !== undefined && (!token.test(before) || after !== undefined)) ||
    (after !== undefined && !token.test(after)) ||
    (limit !== undefined && !/^\d{1,3}$/.test(limit))
  )
    throw new RuntimeError("invalid-input");
  return { before, after, limit: limit === undefined ? undefined : Number(limit) };
}
