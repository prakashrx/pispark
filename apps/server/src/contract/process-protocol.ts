/**
 * A process a session started: a command that runs on the backend host beside the session, owned by
 * PiSpark rather than by the session, so it keeps running while the session unloads. Its output is
 * kept with the session (the newest 2 MB). When it ends its session is told, once.
 */
export interface ProcessInfo {
  id: string;
  sessionId: string;
  command: string;
  folder: string;
  title?: string;
  startedAt: string;
  state: "running" | "exited" | "stopped" | "failed";
  endedAt?: string;
  exitCode?: number;
  /** The signal that ended it, when something other than PiSpark killed it. */
  signal?: string;
  /** Why it ended besides its own exit: stopped by the person or the agent, or PiSpark stopped. */
  ended?: "stopped" | "pispark-stopped" | "timeout";
  /** A regular expression: a line of output that matches is raised with its session. */
  raiseOn?: string;
  /** Its end and what it raises wait for its session's code to take them, and wake nobody. */
  collect?: true;
  /** Output bytes so far; reading `since` a number gives what came after it. */
  written: number;
}
/** `GET /api/sessions/:id/processes/:pid/output?since=N`: output after `since`, and where it ends. */
export interface ProcessOutput {
  text: string;
  /** Where this read ended; pass it as `since` next time. */
  next: number;
  /** Older output was cut (only the newest 2 MB is kept). */
  cut?: true;
}
/** `GET /api/processes`: every process still running, with what a list needs of its session. */
export interface ProcessList {
  processes: (ProcessInfo & { session: { title?: string } })[];
}
