/** What the last check of an MCP server found. */
export type McpServerState =
  { kind: "unchecked" } | { kind: "ready"; tools: string[] } | { kind: "sign-in" } | { kind: "failed"; error: string };

/** A key a registry server needs before it works, kept in Secrets under `name`. */
export interface RegistryNeed {
  name: string;
  description?: string;
  /** It works without it (a hosted server that can also sign in); the key is used when there is one. */
  optional?: boolean;
}

/** A server in the official MCP Registry, as PiSpark offers it (`POST /api/mcp/registry`). */
export interface RegistryServer {
  /** The registry's name for it, such as `app.linear/linear`. */
  name: string;
  title: string;
  description: string;
  version: string;
  /** Who published it: a domain the registry checked they own (`linear.app`), or a GitHub account (`github.com/alice`). */
  publisher: string;
  /** The registry checked that the publisher owns that domain. */
  verified: boolean;
  /** Hosted at an address, or run on the computer PiSpark runs on, from npm or from PyPI. */
  runs: "hosted" | "npm" | "python";
  /** A hosted server's address, or the package it runs. */
  where: string;
  website?: string;
  source?: string;
  /** Keys it needs before it works. */
  needs: RegistryNeed[];
  /** Why PiSpark can't add it, when it can't. */
  unavailable?: string;
  /** The name of the server in Settings it already is, when it has been added. */
  added?: string;
}

/** PiSpark's picks from the registry, in groups (`POST /api/mcp/registry/picks`). */
export interface RegistryGroup {
  title: string;
  servers: RegistryServer[];
}

/** An MCP server set up in Settings (`POST /api/mcp`). */
export interface McpServerInfo {
  name: string;
  description?: string;
  /** A remote server's address. */
  url?: string;
  /** A server PiSpark starts on this computer: its command line. */
  command?: string;
  /** Every agent uses it. */
  on: boolean;
  state: McpServerState;
}
