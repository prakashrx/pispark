import type { McpServerInfo, RegistryServer } from "../../../../server/src/contract/mcp-protocol";
import { theComputer } from "../../lib/where";
import { RequestFailed, requestJson } from "../workspace/transport";

const WORDS: Record<string, string> = {
  "invalid-input": "That isn't a server PiSpark can add.",
  "not-found": "That server isn't set up any more.",
  unavailable: "The MCP Registry can't be reached right now.",
};

/** One request to `/api/mcp`; most answer with the servers as they are now. */
export async function mcpRequest<T = { servers: McpServerInfo[] }>(operation: string, input: object = {}): Promise<T> {
  try {
    return await requestJson<T>(`/api/mcp${operation ? `/${operation}` : ""}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
  } catch (error) {
    if (error instanceof RequestFailed) throw new Error(error.detail ?? WORDS[error.code ?? ""] ?? "That didn't work. Try again.");
    throw error;
  }
}

/** A server's state in a few words, never by colour alone. */
export function stateWords(server: McpServerInfo): string {
  const state = server.state;
  if (state.kind === "ready") return `${state.tools.length} tool${state.tools.length === 1 ? "" : "s"}`;
  if (state.kind === "sign-in") return "Needs you to sign in";
  if (state.kind === "failed") return state.error;
  return "Checking…";
}

/** Where a server's icon is read from: this server reads it from the web and keeps it. */
export const serverIcon = (server: McpServerInfo) => (server.url ? `/api/mcp/icon/${encodeURIComponent(server.name)}` : undefined);
export const registryIcon = (name: string) => `/api/mcp/registry/icon/${name.split("/").map(encodeURIComponent).join("/")}`;

/** How a registry server runs, in a few words. */
export function runsWords(server: RegistryServer): string {
  if (server.runs === "hosted") return "Hosted";
  return `Runs on ${theComputer()} · ${server.runs === "npm" ? "npm" : "Python"}`;
}

/** A server in Settings whose name or address holds `words` (already lower case). */
export const serverMatches = (server: McpServerInfo, words: string) =>
  !words || `${server.name} ${server.url ?? server.command ?? ""} ${server.description ?? ""}`.toLowerCase().includes(words);
