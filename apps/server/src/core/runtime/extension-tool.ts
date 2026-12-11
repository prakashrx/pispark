import { Type, type Static } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { OwnTools } from "./session-requests.js";

export const EXTENSION_TOOL = "pispark_extension";
const name = Type.String({ maxLength: 64 });
const parameters = Type.Union([
  Type.Object({ action: Type.Literal("apply"), name }, { additionalProperties: false }),
  Type.Object({ action: Type.Literal("unload"), name }, { additionalProperties: false }),
  Type.Object(
    {
      action: Type.Literal("stage"),
      name: Type.String({ maxLength: 64 }),
      source: Type.String({ minLength: 1, maxLength: 1024 }),
      scope: Type.Optional(Type.Union([Type.Literal("session"), Type.Literal("project")])),
    },
    { additionalProperties: false },
  ),
  Type.Object({ action: Type.Literal("remove"), name: Type.String({ maxLength: 64 }) }, { additionalProperties: false }),
  Type.Object({ action: Type.Literal("reload"), revision: Type.String({ pattern: "^[a-f0-9]{64}$" }) }, { additionalProperties: false }),
]);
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
