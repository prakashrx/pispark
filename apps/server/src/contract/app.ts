/**
 * How an app stands, asked by an extension with `pispark.apps.status(agent)` (`contract/extension.ts`).
 *
 * Asking opens the app as its icon does: its own session is found or made, and brought up to date
 * with the agent's files as they are now (it is loaded, or reloaded once it is at rest). The
 * answer comes when it has loaded or has not. It is for code that works on apps, such as one that
 * builds an app and wants to know that what it just wrote runs; any app may be asked about.
 * Nothing is claimed as a boundary: an extension runs as the person.
 */
import type { LogEntry } from "./log.js";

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
