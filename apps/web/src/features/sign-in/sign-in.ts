import type { AuthView } from "../../../../server/src/contract/provider-protocol";

/**
 * A sign-in running on the server, as the sign-in screen sees it: the steps it has sent so far,
 * and a way to answer the one it waits on. Providers have one (`AuthClient`); MCP servers will too.
 */
export interface SignInFlow {
  readonly view?: AuthView;
  readonly busy: boolean;
  readonly error: string;
  respond(prompt: string, value: string): Promise<void>;
}
