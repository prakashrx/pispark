/** What the last check of an MCP server found. */
export type McpServerState =
  { kind: "unchecked" } | { kind: "ready"; tools: string[] } | { kind: "sign-in" } | { kind: "failed"; error: string };

/** An MCP server set up in Settings (`POST /api/mcp`). */
export interface McpServerInfo {
  name: string;
  description?: string;
  /** A remote server's address. */
  url?: string;
  /** A server PiSpark starts on this computer: its command line. */
  command?: string;
  /** How agents reach its tools: through code (Pi's codemode, the default) or directly. */
  exposure: "code" | "direct";
  /** Every agent uses it. */
  on: boolean;
  state: McpServerState;
}
