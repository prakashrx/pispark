import { randomUUID } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

/** Every PiSpark folder comes from one data root. Nothing is read from terminal Pi. */
export interface HomePaths {
  root: string;
  sessions: string;
  agents: string;
  /** `apps/<agent id>/`: the place of an app agent that has no folder of its own. */
  apps: string;
  /** `keys/<agent id>.json`: what each agent's code keeps private, such as a sign-in's token. */
  keys: string;
  /** `secrets/`: PiSpark's own secrets, encrypted, and the key beside them. */
  secrets: string;
  providers: string;
  logs: string;
  /** PiSpark's own settings file. */
  settings: string;
  /** Remote access: the address PiSpark accepts and the paired devices. */
  remote: string;
}

export function homePaths(root: string): HomePaths {
  const base = resolve(root);
  return {
    root: base,
    sessions: join(base, "sessions"),
    agents: join(base, "agents"),
    apps: join(base, "apps"),
    keys: join(base, "keys"),
    secrets: join(base, "secrets"),
    providers: join(base, "providers"),
    logs: join(base, "logs"),
    settings: join(base, "settings.json"),
    remote: join(base, "remote.json"),
  };
}

/** `PISPARK_HOME`, with a leading `~` expanded, or `~/.pispark`. */
export function resolveHome(value = process.env.PISPARK_HOME): string {
  const input = value?.trim() || join(homedir(), ".pispark");
  const expanded = /^~(?=$|[\\/])/.test(input) ? join(homedir(), input.slice(1)) : input;
  if (!isAbsolute(expanded)) throw new Error("PISPARK_HOME must be an absolute path (or start with ~).");
  return resolve(expanded);
}

/**
 * The layout of the data folder this PiSpark reads and writes, recorded in `home.json`. A change to
 * the layout raises it and migrates forward at start. A PiSpark that finds a newer layout than it
 * knows (after going back to an older version) refuses to start rather than misread it.
 */
export const HOME_FORMAT = 2;

export function prepareHome(root: string): HomePaths {
  const paths = homePaths(root);
  mkdirSync(paths.root, { recursive: true, mode: 0o700 });
  const file = join(paths.root, "home.json");
  let format: unknown;
  try {
    format = (JSON.parse(readFileSync(file, "utf8")) as { format?: unknown }).format;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      throw new Error(`${file} cannot be read. It records the layout of this data folder.`);
  }
  if (format !== undefined && (!Number.isInteger(format) || (format as number) < 1))
    throw new Error(`${file} names no layout this PiSpark knows.`);
  if ((format as number) > HOME_FORMAT)
    throw new Error(
      `${paths.root} was written by a newer PiSpark (data layout ${format}; this version reads up to ${HOME_FORMAT}). Update PiSpark, or point PISPARK_HOME at another folder.`,
    );
  // Layout 1 (agents and sessions under their old names) is no longer read.
  if (format === 1 || (format === undefined && ["personas", "chats"].some((old) => existsSync(join(paths.root, old)))))
    throw new Error(
      `${paths.root} was written by an older PiSpark (data layout 1), which this version no longer reads. Point PISPARK_HOME at another folder.`,
    );
  for (const dir of [paths.sessions, paths.agents, paths.providers]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (format !== HOME_FORMAT) writeFileSync(file, JSON.stringify({ format: HOME_FORMAT }, null, 2) + "\n");
  return paths;
}

/**
 * One server per data root. A lock left by a process that no longer exists is replaced.
 * Returns the release function.
 */
export function lockHome(paths: HomePaths): () => void {
  const lock = join(paths.root, "pispark.lock");
  const token = randomUUID();
  const acquire = () => {
    const fd = openSync(lock, "wx", 0o600);
    try {
      writeFileSync(fd, JSON.stringify({ pid: process.pid, token }));
    } finally {
      closeSync(fd);
    }
  };
  const ownerAlive = () => {
    try {
      const { pid } = JSON.parse(readFileSync(lock, "utf8")) as { pid: number };
      if (!Number.isSafeInteger(pid) || pid < 1) return false;
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "EPERM";
    }
  };
  try {
    acquire();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    if (ownerAlive()) throw new Error(`Another PiSpark server is using ${paths.root}. Stop it or set PISPARK_HOME to another folder.`);
    unlinkSync(lock);
    acquire();
  }
  return () => {
    try {
      const owner = JSON.parse(readFileSync(lock, "utf8")) as { token: string };
      if (owner.token === token) unlinkSync(lock);
    } catch {
      /* Already gone. */
    }
  };
}
