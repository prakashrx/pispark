import { go } from "../../routes";
import type { SessionClient } from "../workspace/session-client.svelte";

/**
 * The two doors to App Builder: "New app" on Home, and "Change" on an app. Each only opens the
 * conversation the app is built in, with the agent that comes with PiSpark for it, on the view
 * that agent's extension shows the draft in. Everything about drafts is that agent's own.
 */
export const APP_BUILDER = "app-builder";
const PREVIEW = "preview";

/** Whether apps can be built here: the agent is there and can be used. */
export const canBuild = (client: SessionClient) => client.agents.items.some((agent) => agent.id === APP_BUILDER && agent.valid);

/** Opens the conversation an app is built in: a new app of that name, or the app to change. Throws when it cannot. */
export async function build(client: SessionClient, what: { name: string } | { app: string }): Promise<void> {
  go({ name: "session", id: await client.buildSession(APP_BUILDER, what), view: PREVIEW });
}
