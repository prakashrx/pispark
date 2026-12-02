/**
 * An app's own log: what its code says about its work, and what failed in it. An extension writes
 * with `log` below, which `pispark:api` hands it as `api.log`, or with `LogMessage`s on
 * `LOG_CHANNEL`. PiSpark keeps the last of it for each agent and shows it in App info; errors its
 * code did not catch land there too. In terminal Pi nobody listens, and nothing is kept.
 *
 * It is the app's: what it writes stays on the computer that runs PiSpark. Keep keys and tokens
 * out of it.
 */
export const LOG_CHANNEL = "pispark:log";

export const LOG_LEVELS = ["info", "warn", "error"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];
/** A line's text is cut to this many characters. */
export const MAX_LOG_TEXT = 2000;
/** A line's data, as JSON, is left out past this many characters. */
export const MAX_LOG_DATA = 4096;

export interface LogMessage {
  level: LogLevel;
  text: string;
  data?: unknown;
}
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

type Bus = { emit(channel: string, data: unknown): void };
/** Writes a line to the session's agent's log. */
export function log(bus: Bus) {
  return (level: LogLevel, text: string, data?: unknown) => bus.emit(LOG_CHANNEL, { level, text, data } satisfies LogMessage);
}
export type Log = ReturnType<typeof log>;
