import { randomUUID } from "node:crypto";
import {
  McpAuthRequiredError,
  McpClient,
  StdioTransport,
  StreamableHttpTransport,
  validateMcpServerConfig,
  type McpTransport,
} from "@earendil-works/pi-mcp";
import {
  completeMcpSignIn,
  createMcpAuthProvider,
  McpOAuthAuthorizationRequiredError,
  responseFromRedirectUrl,
  startMcpSignIn,
  type McpOAuthServerStore,
  type McpOAuthSettings,
} from "@earendil-works/pi-mcp/oauth";
import type { McpServerInfo, McpServerState } from "../../contract/mcp-protocol.js";
import type { SignInWhere } from "../../contract/provider-protocol.js";
import type { AgentStore } from "../agents/store.js";
import { DEFAULT_AGENT } from "../../contract/agent-protocol.js";
import { mcpConfig, type McpHome } from "./mcp.js";
import { RuntimeError } from "./errors.js";
import type { SignIns } from "../sign-in/sign-in.js";

const CLIENT = { name: "PiSpark", version: "1" };
const CHECK_MS = 15_000;
const SERVER_NAME = /^[A-Za-z0-9_-]{1,64}$/;

/** The OAuth client settings of a server's `oauth` field, as pi-mcp takes them. */
function oauthSettings(config: Record<string, unknown>): McpOAuthSettings {
  const oauth = (config.oauth ?? {}) as Record<string, unknown>;
  const text = (key: string) => (typeof oauth[key] === "string" ? (oauth[key] as string) : undefined);
  const metadata = text("authServerMetadataUrl");
  return {
    ...(text("clientId") ? { clientId: text("clientId") } : {}),
    ...(text("clientSecret") ? { clientSecret: text("clientSecret") } : {}),
    ...(text("scope") ? { scope: text("scope") } : {}),
    ...(text("clientName") ? { clientName: text("clientName") } : {}),
    // PiSpark signs in with its own address, so it registers its own client.
    clientRegistration: "dcr",
    ...(metadata ? { authServerMetadataUrl: new URL(metadata) } : {}),
  };
}
/** Why a check failed, in one short line: a server's own error page is not shown. */
function plainFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  const status = /status (\d{3})/.exec(message)?.[1];
  if (status === "404") return "Nothing answers at that address. Is it right?";
  if (status === "401" || status === "403") return "It refused the key it was given.";
  if (status) return `It answered with an error (${status}).`;
  return message.split("\n")[0]!.slice(0, 200) || "It couldn't be reached.";
}
const hasAuthorization = (config: Record<string, unknown>) =>
  !!config.headers && Object.keys(config.headers as object).some((key) => key.toLowerCase() === "authorization");

/**
 * The MCP servers set up in Settings, for every agent: each is one `mcp/<name>.json` in the shared
 * library, and is used by every agent while Default selects it. Checks a server by connecting to it
 * as a session would, and signs in to one by OAuth on PiSpark's own address: the service sends the
 * browser back to PiSpark, which finishes the sign-in itself.
 */
export class McpServers {
  private readonly states = new Map<string, McpServerState>();
  /** Sign-ins waiting for the service to send the browser back, by their OAuth `state`. */
  private readonly waiting = new Map<string, (redirect: string) => void>();

  constructor(
    private readonly agents: AgentStore,
    private readonly home: () => Promise<McpHome>,
    private readonly secret: (name: string) => string | undefined,
    private readonly signIns: SignIns,
  ) {}

  /** Servers in Settings, by name, with whether every agent uses them and what the last check found. */
  list(): McpServerInfo[] {
    const used = new Set(this.agents.read({ agent: DEFAULT_AGENT }).definition.resources?.mcp ?? []);
    return this.agents
      .libraryItems("mcp")
      .filter((item) => item.config)
      .map((item) => {
        const config = item.config!;
        return {
          name: item.name,
          ...(typeof config.description === "string" ? { description: config.description } : {}),
          ...(typeof config.url === "string" ? { url: config.url } : {}),
          ...(typeof config.command === "string" ? { command: [config.command, ...((config.args as string[]) ?? [])].join(" ") } : {}),
          exposure: config.exposure === "direct" ? "direct" : "code",
          on: used.has(`shared:${item.name}`),
          state: this.states.get(item.name) ?? { kind: "unchecked" },
        } satisfies McpServerInfo;
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Adds or replaces a server; a new one is used by every agent. Checked by pi-mcp, as Pi checks `mcp.json`. */
  save(name: string, config: Record<string, unknown>): void {
    if (!SERVER_NAME.test(name)) throw new RuntimeError("invalid-input", "A server's name is letters, digits, - and _.");
    const valid = validateMcpServerConfig(name, config);
    if (valid.kind === "invalid") throw new RuntimeError("invalid-input", valid.error);
    const fresh = !this.agents.libraryItems("mcp").some((item) => item.name === name);
    this.agents.saveLibraryMcp(name, config);
    this.states.delete(name);
    if (fresh) this.use(name, true);
  }

  async remove(name: string): Promise<void> {
    const server = this.find(name);
    if (this.list().find((s) => s.name === name)?.on) this.use(name, false);
    this.agents.removeLibraryMcp(name);
    this.states.delete(name);
    if (typeof server.url === "string") (await this.home()).credentials.remove(name, server.url);
  }

  /** How agents reach its tools: through code (Pi's default, `exposure` left out) or declared directly. */
  setExposure(name: string, exposure: "code" | "direct"): void {
    const config = { ...this.find(name) };
    if (exposure === "direct") config.exposure = "direct";
    else delete config.exposure;
    this.agents.saveLibraryMcp(name, config);
  }

  /** Every agent uses it (Default selects it), or none does unless an agent selects it itself. */
  use(name: string, on: boolean): void {
    this.find(name);
    const { revision } = this.agents.read({ agent: DEFAULT_AGENT });
    this.agents.select({ agent: DEFAULT_AGENT }, "mcp", `shared:${name}`, on, revision);
  }

  private find(name: string): Record<string, unknown> {
    const item = this.agents.libraryItems("mcp").find((i) => i.name === name && i.config);
    if (!item) throw new RuntimeError("not-found");
    return item.config!;
  }
  /** The server's config with its secrets filled in, as a session gets it. */
  private filled(name: string) {
    const server = mcpConfig({ [name]: this.find(name) }, this.secret).servers[0]!;
    return server.config as unknown as Record<string, unknown>;
  }
  private async store(name: string, url: string): Promise<McpOAuthServerStore> {
    return (await this.home()).credentials.forServer(name, url) as McpOAuthServerStore;
  }

  /** Connects to the server as a session would and lists its tools. */
  async check(name: string): Promise<McpServerState> {
    const config = this.filled(name);
    let transport: McpTransport;
    if (typeof config.url === "string") {
      const url = config.url;
      const store = await this.store(name, url);
      transport = new StreamableHttpTransport({
        url,
        headers: (config.headers as Record<string, string>) ?? {},
        openGetStream: false,
        ...(hasAuthorization(config)
          ? {}
          : {
              authProvider: createMcpAuthProvider({
                serverUrl: url,
                store,
                settings: () => oauthSettings(config),
                clientName: CLIENT.name,
                onChallenge: () => {},
              }),
            }),
      });
    } else
      transport = new StdioTransport({
        command: String(config.command),
        args: (config.args as string[]) ?? [],
        env: (config.env as Record<string, string>) ?? {},
        stderr: "pipe",
      });
    const client = new McpClient({ ...CLIENT, requestTimeoutMs: CHECK_MS });
    let state: McpServerState;
    try {
      const timer = AbortSignal.timeout(CHECK_MS);
      await Promise.race([
        client.connect(transport),
        new Promise((_, reject) => timer.addEventListener("abort", () => reject(new Error("It didn't answer in time.")))),
      ]);
      const tools = await client.listTools({ timeoutMs: CHECK_MS });
      state = { kind: "ready", tools: tools.slice(0, 256).map((tool) => tool.name) };
    } catch (error) {
      state =
        error instanceof McpAuthRequiredError || error instanceof McpOAuthAuthorizationRequiredError
          ? { kind: "sign-in" }
          : { kind: "failed", error: plainFailure(error) };
    } finally {
      await client.close().catch(() => {});
    }
    this.states.set(name, state);
    return state;
  }

  /**
   * Signs in by OAuth with `redirectUrl`, PiSpark's own callback: the person approves on the
   * service's page and the service sends the browser back to PiSpark, which finishes here.
   */
  async signIn(name: string, redirectUrl: string, where: SignInWhere) {
    const config = this.filled(name);
    if (typeof config.url !== "string") throw new RuntimeError("invalid-input");
    const serverUrl = config.url;
    const store = await this.store(name, serverUrl);
    const options = { serverUrl, store, settings: oauthSettings(config), clientName: CLIENT.name, redirectUrl };
    await this.signIns.cancelService(`mcp:${name}`);
    return this.signIns.start({
      service: `mcp:${name}`,
      method: "oauth",
      where,
      run: async (interaction) => {
        const started = await startMcpSignIn({ ...options, signal: interaction.signal });
        if (started.kind === "redirect") {
          const back = new Promise<string>((resolve, reject) => {
            this.waiting.set(started.state, resolve);
            interaction.signal.addEventListener("abort", () => reject(interaction.signal.reason), { once: true });
          });
          interaction.notify({ type: "auth_url", url: started.authorizationUrl });
          try {
            const redirect = await back;
            await completeMcpSignIn({
              ...options,
              signal: interaction.signal,
              authorization: started,
              response: responseFromRedirectUrl(redirect, started),
            });
          } finally {
            this.waiting.delete(started.state);
          }
        }
        await this.check(name).catch(() => undefined);
      },
    });
  }

  /** The service sent the browser back with this address: hand it to the sign-in waiting for its `state`. */
  callback(address: string): boolean {
    const state = new URL(address).searchParams.get("state");
    const resolve = state ? this.waiting.get(state) : undefined;
    resolve?.(address);
    return !!resolve;
  }

  async signOut(name: string): Promise<void> {
    const config = this.find(name);
    if (typeof config.url === "string") (await this.home()).credentials.remove(name, config.url);
    this.states.set(name, { kind: "unchecked" });
  }

  /**
   * Servers from what the person pasted: an address, or another client's JSON (an `mcpServers`
   * object as Claude, Cursor and Pi write it, VS Code's `servers`, servers by name, or one server).
   */
  static fromPaste(text: string, name?: string): { name: string; config: Record<string, unknown> }[] {
    const source = text.trim();
    if (/^https?:\/\//i.test(source) && !/\s/.test(source)) return [{ name: name || McpServers.nameFor(source), config: { url: source } }];
    let parsed: unknown;
    try {
      parsed = JSON.parse(source);
    } catch {
      throw new RuntimeError("invalid-input", "Paste a server's address, or its JSON from another app.");
    }
    const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
    if (!object(parsed)) throw new RuntimeError("invalid-input", "Paste a server's address, or its JSON from another app.");
    const servers = object(parsed.mcpServers) ? parsed.mcpServers : object(parsed.servers) ? parsed.servers : undefined;
    if (servers)
      return Object.entries(servers)
        .filter(([, c]) => object(c))
        .map(([n, c]) => ({ name: n, config: c as Record<string, unknown> }));
    if ("url" in parsed || "command" in parsed) {
      const fallback = typeof parsed.url === "string" ? McpServers.nameFor(parsed.url) : McpServers.nameFor(String(parsed.command));
      return [{ name: name || fallback, config: parsed }];
    }
    const entries = Object.entries(parsed).filter(([, c]) => object(c) && ("url" in c || "command" in c));
    if (!entries.length) throw new RuntimeError("invalid-input", "That JSON names no server (no url or command).");
    return entries.map(([n, c]) => ({ name: n, config: c as Record<string, unknown> }));
  }

  /** A fresh id for a server added without a name, from its address. */
  static nameFor(source: string): string {
    try {
      const host = new URL(source).hostname.replace(/^(www|mcp|api)\./, "").split(".")[0] ?? "";
      if (SERVER_NAME.test(host)) return host;
    } catch {
      /* not an address */
    }
    return `server-${randomUUID().slice(0, 6)}`;
  }
}
