import type { McpServerInfo } from "../../../../server/src/contract/mcp-protocol";
import { RequestFailed, requestJson } from "../workspace/transport";

const WORDS: Record<string, string> = {
  "invalid-input": "That isn't a server PiSpark can add.",
  "not-found": "That server isn't set up any more.",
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
