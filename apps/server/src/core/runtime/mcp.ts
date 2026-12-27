import { createMcpExtension, type ExtensionFactory, type LoadedMcpConfig, type McpServerConfig } from "@earendil-works/pi-coding-agent";
import type { McpCredentials } from "./pi-boundary.js";

/** What MCP servers share across sessions: where they keep their sign-ins and log, and the secrets they point to. */
export interface McpHome {
  credentials: McpCredentials;
  logPath: string;
  fill: Fill;
}

/**
 * A text with its `${NAME}` and `${NAME.field}` references to secrets filled in, in memory. One that
 * names no secret stays as written, for Pi to read from the environment as it does in `mcp.json`.
 */
export type Fill = (text: string) => string;

function fillRecord(record: unknown, fill: Fill): Record<string, string> | undefined {
  if (!record || typeof record !== "object") return undefined;
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [key, typeof value === "string" ? fill(value) : String(value)]));
}

/**
 * The agent's MCP servers as Pi's MCP extension reads them: `env`, `headers` and an OAuth client
 * secret get their secrets filled in; the rest is Pi's own `mcpServers` format, checked by Pi.
 */
export function mcpConfig(servers: Record<string, Record<string, unknown>>, fill: Fill): LoadedMcpConfig {
  return {
    servers: Object.entries(servers).map(([name, config]) => {
      const next: Record<string, unknown> = { ...config };
      if (config.env) next.env = fillRecord(config.env, fill);
      if (config.headers) next.headers = fillRecord(config.headers, fill);
      const oauth = config.oauth as Record<string, unknown> | undefined;
      if (oauth && typeof oauth.clientSecret === "string") next.oauth = { ...oauth, clientSecret: fill(oauth.clientSecret) };
      return { name, config: next as unknown as McpServerConfig, source: "agent.json", scope: "extension" as const };
    }),
    errors: [],
  };
}

/** Pi's MCP extension for one session, on its agent's servers and PiSpark's shared sign-ins. */
export function mcpExtension(servers: Record<string, Record<string, unknown>>, home: McpHome): ExtensionFactory {
  return createMcpExtension({
    // Read when the session starts and on reload, so a secret changed since is used.
    loadConfig: () => mcpConfig(servers, home.fill),
    credentials: home.credentials as never,
    logPath: home.logPath,
    // Sign-in happens in PiSpark (Settings, the agent page), never by opening a browser on the server.
    openUrl: () => {},
    // `/mcp` changes in a session stay in that session; the agent page changes the agent.
    updateConfig: () => {},
  });
}
