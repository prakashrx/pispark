/**
 * How an app stands, asked by an extension on its session's bus: `AppMessage`s on `APP_CHANNEL`, or
 * `app` below, which `pispark:api` hands it as `api.app`.
 *
 * Asking opens the app as its icon does: its own session is found or made, and brought up to date
 * with the agent's files as they are now (it is loaded, or reloaded once it is at rest). The
 * answer comes when it has loaded or has not. It is for code that works on apps, such as one that
 * builds an app and wants to know that what it just wrote runs; any app may be asked about.
 * Nothing is claimed as a boundary: an extension runs as the person.
 */
import type { LogEntry } from "./log.js";

export const APP_CHANNEL = "pispark:app";

export interface AppRequest {
  /** The app's agent, by its id. */
  agent: string;
}
export interface AppAnswer {
  /** It is loaded, with its agent's files as they are now. */
  ok: boolean;
  /** The same in words, for an agent to read. */
  text: string;
  /** The app's own session. */
  session?: string;
  /** Its pages: the views its session offers, the home view first. */
  pages?: { key: string; title: string }[];
  /** Why it did not load, when that can be said (`SessionInfo.problem`). */
  problem?: string;
  /** What its code reported as errors since it loaded: the last five, oldest first. */
  errors?: string[];
  /** Kept loaded while no one watches, by one of its extensions, and why. */
  held?: { extension: string; reason: string };
  /** One of its extensions asked to be kept loaded, and the person has not answered yet. */
  holdAsked?: { extension: string; reason: string };
  /** The newest lines of its log (`contract/log.ts`), newest first: at most ten. */
  log?: LogEntry[];
}
export interface AppMessage {
  request: AppRequest;
  reply: (answer: AppAnswer) => void;
  /** Set by PiSpark while the event is delivered; nobody took it: not hosted by PiSpark. */
  taken?: boolean;
}

/** `app(agent)` over a session's bus (`pi.events`): sends one message and resolves with the answer. */
export function app(events: { emit(channel: string, data: unknown): void }) {
  return (agent: string) =>
    new Promise<AppAnswer>((reply) => {
      const message: AppMessage = { request: { agent }, reply };
      events.emit(APP_CHANNEL, message);
      if (!message.taken) reply({ ok: false, text: "Not available here: this session is not hosted by PiSpark." });
    });
}
export type AppCheck = ReturnType<typeof app>;
