import { Type, type Static } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { OwnTools } from "./session-requests.js";

/**
 * `pispark_forward`: an agent asks to open a port on this computer (a dev server it started, say) to
 * the person's own devices, so they open it in their own browser on a phone or another computer.
 * PiSpark asks the person each time; their yes opens it (`core/remote/remote-access.ts`).
 */
export const FORWARD_TOOL = "pispark_forward";

const parameters = Type.Object(
  {
    port: Type.Integer({ minimum: 1, maximum: 65535, description: "The port it listens on, on this computer, such as 5173." }),
    stop: Type.Optional(Type.Boolean({ description: "true closes it again." })),
  },
  { additionalProperties: false },
);
export type ForwardRequest = Static<typeof parameters>;

export function registerForwardTool(pi: ExtensionAPI, tools?: OwnTools): void {
  pi.registerTool({
    name: FORWARD_TOOL,
    label: "Open a port to the person's devices",
    parameters,
    description:
      "Let the person open something running on this computer (a dev server, a preview) in their own browser, on their phone or another computer. Give the port; PiSpark asks the person, and answers with the address to give them. Not for another PiSpark (it has remote access of its own). It closes by itself when nothing listens on the port any more, when this session is archived, or after two hours unused; stop: true closes it now.",
    async execute(_id, request, signal) {
      signal?.throwIfAborted();
      if (!tools) throw new Error("Opening ports is not available here.");
      const text = await tools.forward(request, signal);
      return { content: [{ type: "text", text }], details: undefined };
    },
  });
}
