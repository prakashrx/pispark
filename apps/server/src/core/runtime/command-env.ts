/**
 * What PiSpark tells only itself: the port and address it listens on, and how it was started. A
 * command an agent runs never inherits these, so a project's own server doesn't try to take
 * PiSpark's port, and an agent can't mistake PiSpark's settings for its project's.
 */
const PISPARK_ONLY = ["PORT", "HOST", "PISPARK_LAUNCHER", "PISPARK_DEV_ORIGIN"];

/** The environment for a command an agent runs: the host's, without PiSpark's own, plus the agent's own values. */
export function commandEnv(base: NodeJS.ProcessEnv, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env = { ...base };
  for (const name of PISPARK_ONLY) delete env[name];
  return { ...env, ...extra };
}
