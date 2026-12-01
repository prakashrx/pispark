import type { RuntimeErrorCode, SessionInfo } from "../../../../server/src/contract/protocol";
import { validSessionTitle } from "../../../../server/src/contract/session-title";
import type { Route } from "../../routes";

export type CommandUncertaintyKind = "acceptance-unknown" | "settlement-unknown";
export function commandUncertainty(kind: CommandUncertaintyKind | undefined, hasSession: boolean): string {
  const target = hasSession ? "this session" : "your sessions";
  if (kind === "acceptance-unknown") return `We couldn’t confirm whether that action went through. Check ${target} before trying again.`;
  if (kind === "settlement-unknown") return `That action may still be running. Check ${target} before trying again.`;
  return "";
}

/** What each of the server's codes for a refused or failed command means, in words: every code has its own. */
const COMMAND_ERRORS: Record<RuntimeErrorCode, string> = {
  "invalid-input": "The server didn’t accept that request.",
  limit: "That’s more than the server accepts: too large, or too many at once.",
  resources: "The agent’s skills or extensions couldn’t be loaded. Check it under Agents.",
  owned: "That session is already open.",
  "sdk-version": "This PiSpark doesn’t match its Pi version. Update PiSpark.",
  unsupported: "That isn’t available here.",
  extension: "An extension couldn’t do that.",
  configuration: "The session configuration couldn’t be applied.",
  credentials: "The provider couldn’t authorize this request. Check its sign-in under Settings.",
  "model-unavailable": "The selected model is unavailable for this session.",
  folder: "That working folder doesn’t exist on the server.",
  agent: "That agent can’t be used: it is missing or can’t be resolved. Check it under Agents.",
  busy: "The session is busy. Try again when it has finished.",
  "not-found": "That session isn’t open on the server.",
  storage: "Couldn’t read or save on the server.",
  "usage-limit": "The provider reported a usage limit for this connection.",
  "compaction-cancelled": "Context compaction was cancelled.",
  "nothing-to-compact": "There are no earlier messages Pi can summarize yet.",
  execution: "The run failed on the server.",
  timeout: "The server took too long to answer.",
  closed: "The server is shutting down.",
  "read-only": "This session can only be read: its model, agent or folder can’t be used.",
};
export const commandError = (code: string): string =>
  Object.hasOwn(COMMAND_ERRORS, code) ? COMMAND_ERRORS[code as RuntimeErrorCode] : `The server could not do that (${code}).`;

/** Last segment of a host path, for compact labels: "D:\\dev\\pispark" → "pispark". */
export function folderName(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  return parts.at(-1) ?? path;
}

/** A duration as people say it: "8s", "1m 42s", "2h 5m". */
export function elapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** Sessions by when they last did something: Today, Yesterday, This week, Older; empty groups left out. */
export function dateGroups<T extends { lastActivity: string }>(sessions: T[], now = new Date()): { label: string; items: T[] }[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const week = new Date(today);
  week.setDate(week.getDate() - 7);
  const groups = [
    { label: "Today", from: today, items: [] as T[] },
    { label: "Yesterday", from: yesterday, items: [] as T[] },
    { label: "This week", from: week, items: [] as T[] },
    { label: "Older", from: new Date(0), items: [] as T[] },
  ];
  for (const session of sessions) {
    const active = new Date(session.lastActivity);
    (groups.find((group) => active >= group.from) ?? groups.at(-1)!).items.push(session);
  }
  return groups.filter((group) => group.items.length).map(({ label, items }) => ({ label, items }));
}

/** An app's session with no title of its own goes by the app's name. */
/**
 * Where a session is opened: an app's own session is the app, so it opens as the app.
 */
export const sessionRoute = (session: Pick<SessionInfo, "id" | "app" | "agent">): Route =>
  session.app && session.agent ? { name: "app", id: session.agent.id } : { name: "session", id: session.id };
/**
 * The sessions a person is told about. A draft of an app is not among them, nor is what it
 * started: it is looked at where it is built, and says nothing anywhere else.
 */
export function toldAbout<T extends Pick<SessionInfo, "id" | "parent" | "agent">>(sessions: T[]): T[] {
  const drafts = new Set(sessions.filter((session) => session.agent?.draft).map((session) => session.id));
  return drafts.size ? sessions.filter((session) => !drafts.has(session.id) && !drafts.has(session.parent ?? "")) : sessions;
}
export const goesByApp = (session: SessionInfo): boolean => !!session.agent?.home && !validSessionTitle(session.title);
export function sessionName(session?: SessionInfo): string {
  if (!session) return "This session";
  if (validSessionTitle(session.title)) return session.title;
  if (goesByApp(session)) return session.agent.name;
  if (session.hasHistory === false) return "New session";
  return "Untitled session";
}

/** A session's state, one of the shared status marks (design language §3.1); "" when idle. */
export type SessionState = "needs-you" | "failed" | "interrupted" | "working" | "queued" | "opening" | "stopping" | "";
/** The words for each state, the same everywhere: list, header, details, notifications. */
export const STATE_WORDS: Record<Exclude<SessionState, "">, string> = {
  "needs-you": "Needs you",
  failed: "Failed",
  interrupted: "Interrupted",
  working: "Working",
  queued: "Queued",
  opening: "Opening",
  stopping: "Stopping",
};
type StateFields = Pick<SessionInfo, "status" | "interrupted" | "waiting" | "queued" | "raised">;
export function sessionState(session?: StateFields): SessionState {
  const status = session?.status;
  // It needs you when an extension's question waits, or when it raised something with you. A
  // question is not always asked during a run: an extension's own code asks one too (an app's does).
  if (session?.waiting || session?.raised) return "needs-you";
  if (session?.queued || status === "queued") return "queued";
  if (status === "cancelling" || status === "stopping") return "stopping";
  if (status === "running") return "working";
  if (status === "starting") return "opening";
  if (status === "error") return "failed";
  // PiSpark stopped in the middle of a run (a restart): nothing failed, and Continue picks it up.
  if (session?.interrupted) return "interrupted";
  return "";
}
/**
 * A session's mark speaks for the sessions it started, which have no rows of their own: it needs
 * you when one of them does, and it is working while any of them still has its ask open.
 */
export function parentState(session: StateFields, children: Pick<SessionInfo, keyof StateFields | "ask">[]): SessionState {
  const own = sessionState(session);
  if (own === "needs-you" || children.some((child) => sessionState(child) === "needs-you")) return "needs-you";
  if (own) return own;
  return children.some((child) => child.ask && ["working", "waiting", "asked"].includes(child.ask.state)) ? "working" : "";
}
/** A session's state in words; empty when there is nothing to say. */
export function sessionStatus(session?: StateFields): string {
  const state = sessionState(session);
  return state ? STATE_WORDS[state] : "";
}
/** A session is put away only while nothing runs, waits or is queued in it. */
export const canArchive = (session: Pick<SessionInfo, "status" | "waiting" | "queued">): boolean =>
  ["idle", "error", "unloaded", "read-only"].includes(session.status) && !session.waiting && !session.queued;
/** Of several sessions' states, the one a person most needs to see. */
const FOREMOST: SessionState[] = ["needs-you", "failed", "interrupted", "working", "queued", "opening", "stopping"];
export function foremostState(states: SessionState[]): SessionState {
  return FOREMOST.find((state) => states.includes(state)) ?? "";
}

/** When a session started: "12 Nov, 9:34 pm", with the year when it is not this year's. */
export function sessionStarted(session: SessionInfo): string {
  const date = new Date(session.createdAt);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
  });
}

/** A model's name from the providers' catalog, or its id when the catalog doesn't list it. */
/** Thinking levels in words. */
export const THINKING_WORDS: Record<string, string> = {
  off: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};
/** "400k", "1.2M": a context window's size, short. */
export function tokensShort(tokens: number): string {
  if (tokens >= 1_000_000) return `${Math.round(tokens / 100_000) / 10}M`.replace(".0M", "M");
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}k`;
  return String(tokens);
}
/** "38% of 400k", or the window alone while it isn't measured (right after a summary). */
export function contextText(context: { percent: number | null; window: number }): string {
  return context.percent === null
    ? `${tokensShort(context.window)} window`
    : `${Math.round(context.percent)}% of ${tokensShort(context.window)}`;
}
export function modelName(
  providers: { id: string; models: { id: string; name: string }[] }[],
  model?: { provider: string; id: string },
): string | undefined {
  if (!model) return undefined;
  return providers.find((p) => p.id === model.provider)?.models.find((m) => m.id === model.id)?.name ?? model.id;
}
