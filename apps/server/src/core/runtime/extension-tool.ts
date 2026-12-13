import { Type, type Static } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { OwnTools } from "./session-requests.js";

export const EXTENSION_TOOL = "pispark_extension";
/**
 * One object, not a union of one per action: a tool's parameters must be an object for every server
 * that speaks the OpenAI format (LM Studio refuses anything else). Each action checks what it needs.
 */
const parameters = Type.Object(
  {
    action: Type.Enum(["apply", "unload", "stage", "remove", "reload"]),
    name: Type.Optional(Type.String({ maxLength: 64, description: "The extension (apply, unload, stage, remove)." })),
    source: Type.Optional(Type.String({ minLength: 1, maxLength: 1024, description: "stage: the folder its code is in." })),
    scope: Type.Optional(Type.Enum(["session", "project"], { description: "stage: whose extension it is." })),
    revision: Type.Optional(Type.String({ pattern: "^[a-f0-9]{64}$", description: "reload: the staged revision." })),
  },
  { additionalProperties: false },
);
export type ExtensionRequest = Static<typeof parameters>;

export function registerExtensionTool(pi: ExtensionAPI, tools?: OwnTools): void {
  pi.registerTool({
    name: EXTENSION_TOOL,
    label: "Develop session extensions",
    parameters,
    description:
      "Apply the authorized draft in this session's extension-drafts/<name>, or unload an active local extension. The session reloads with the change when this turn ends and you get the outcome as a new message, so end your turn after applying. For project sources, stage and reload the exact staged revision after approval.",
    async execute(_id, request, signal) {
      signal?.throwIfAborted();
      if (!tools?.extension) throw new Error("Session extension development is not enabled.");
      const text = await tools.extension(request, signal);
      return { content: [{ type: "text", text }], details: undefined };
    },
  });
}
