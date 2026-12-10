import { go } from "../../routes";
import { layout } from "../../shell/layout.svelte";
import type { SessionInfo } from "../../../../server/src/contract/protocol";
import type { SessionClient } from "../workspace/session-client.svelte";

/**
 * The two doors to App Builder: "New app" on Apps, and "Change" on an app. Each only opens the
 * conversation the app is built in, with the agent that comes with PiSpark for it, with the view
 * that agent's extension shows the app in beside it. On a phone a view is a screen of its own,
 * without the reply box, so there the conversation opens: the person says what to build or change
 * first, and the view comes forward when the work is done. Versions are that agent's own.
 */
export const APP_BUILDER = "app-builder";
const PREVIEW = "preview";

/** Whether apps can be built here: the agent is there and can be used. */
export const canBuild = (client: SessionClient) => client.agents.items.some((agent) => agent.id === APP_BUILDER && agent.valid);

/** Opens the conversation an app is built in: a new app of that name, or the app to change. Throws when it cannot. */
export async function build(client: SessionClient, what: { name: string } | { app: string }): Promise<void> {
  const id = await client.buildSession(APP_BUILDER, what);
  go(layout.size === "compact" ? { name: "session", id } : { name: "session", id, view: PREVIEW });
}

/** Whether a session is a conversation an app is built in. */
export const isBuild = (session: SessionInfo) => session.agent?.id === APP_BUILDER;

/** The conversations apps are being built in, most recently active first: Apps lists them, the session list does not. */
export const buildSessions = (sessions: SessionInfo[]) =>
  sessions.filter(isBuild).sort((a, b) => b.lastActivity.localeCompare(a.lastActivity));
