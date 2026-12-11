/**
 * An app's own log: what its code says about its work, and what failed in it. An extension writes
 * with `pispark.log` (`contract/extension.ts`). PiSpark keeps the last of it for each agent and
 * shows it in App info; errors its code did not catch land there too.
 *
 * It is the app's: what it writes stays on the computer that runs PiSpark. Keep keys and tokens
 * out of it.
 */

export const LOG_LEVELS = ["info", "warn", "error"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];
/** A line's text is cut to this many characters. */
export const MAX_LOG_TEXT = 2000;
/** A line's data, as JSON, is left out past this many characters. */
export const MAX_LOG_DATA = 4096;

/** One line of an app's log. */
export interface LogEntry {
  /** When (ISO time). */
  at: string;
  level: LogLevel;
  text: string;
  data?: unknown;
  /** Written by the app's code, or a failure PiSpark caught in it. */
  from: "app" | "failure";
}
