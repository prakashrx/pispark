import { createMcpExtension, type ExtensionFactory, type LoadedMcpConfig, type McpServerConfig } from "@earendil-works/pi-coding-agent";
import type { McpCredentials } from "./pi-boundary.js";

/** Where a session's MCP servers keep their sign-ins and log, shared by every session. */
export interface McpHome {
  credentials: McpCredentials;
  logPath: string;
}

const REFERENCE = /\$\{([A-Z][A-Z0-9_]{0,63})\}/g;

/**
 * A value with `${NAME}` references to secrets filled in, in memory. A name that is not a secret
 * stays as written, for Pi to read from the environment as it does in `mcp.json`.
 */
function filled(value: string, secret: (name: string) => string | undefined): string {
  return value.replace(REFERENCE, (whole, name: string) => secret(name) ?? whole);
}
function fillRecord(record: unknown, secret: (name: string) => string | undefined): Record<string, string> | undefined {
  if (!record || typeof record !== "object") return undefined;
  return Object.fromEntries(
    Object.entries(record).map(([key, value]) => [key, typeof value === "string" ? filled(value, secret) : String(value)]),
  );
}

/**
 * The agent's MCP servers as Pi's MCP extension reads them: `env`, `headers` and an OAuth client
 * secret get their secrets filled in; the rest is Pi's own `mcpServers` format, checked by Pi.
 */
export function mcpConfig(servers: Record<string, Record<string, unknown>>, secret: (name: string) => string | undefined): LoadedMcpConfig {
  return {
    servers: Object.entries(servers).map(([name, config]) => {
      const next: Record<string, unknown> = { ...config };
      if (config.env) next.env = fillRecord(config.env, secret);
      if (config.headers) next.headers = fillRecord(config.headers, secret);
      const oauth = config.oauth as Record<string, unknown> | undefined;
      if (oauth && typeof oauth.clientSecret === "string") next.oauth = { ...oauth, clientSecret: filled(oauth.clientSecret, secret) };
      return { name, config: next as unknown as McpServerConfig, source: "agent.json", scope: "extension" as const };
    }),
    errors: [],
  };
}

/** Pi's MCP extension for one session, on its agent's servers and PiSpark's shared sign-ins. */
export function mcpExtension(
  servers: Record<string, Record<string, unknown>>,
  secret: (name: string) => string | undefined,
  home: McpHome,
): ExtensionFactory {
  return createMcpExtension({
    // Read when the session starts and on reload, so a secret changed since is used.
    loadConfig: () => mcpConfig(servers, secret),
    credentials: home.credentials as never,
    logPath: home.logPath,
    // Sign-in happens in PiSpark (Settings, the agent page), never by opening a browser on the server.
    openUrl: () => {},
    // `/mcp` changes in a session stay in that session; the agent page changes the agent.
    updateConfig: () => {},
  });
}
