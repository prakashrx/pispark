import { isAbsolute, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { AppLogs } from "./app-logs.js";
import type { SafeLogger } from "./logger.js";

/**
 * Whose code an error that nothing caught came from. PiSpark runs every session's extensions in its own process,
 * so an extension's stray error (a rejected promise nobody awaited, a timer that throws) would otherwise stop every
 * session and app at once. An error with a frame in an extension's file is that extension's: PiSpark logs it and
 * keeps running. Any other is PiSpark's own, and its state can't be trusted after it: PiSpark stops as before.
 *
 * An extension's file is one in the data folder, in PiSpark's `plugins/` (the bundled agents), or anywhere outside
 * PiSpark's own install.
 */
export function strayErrorSource(error: unknown, folders: { app: string; data: string }): { file: string; agentId?: string } | undefined {
  const stack = error instanceof Error && typeof error.stack === "string" ? error.stack : undefined;
  if (!stack) return undefined;
  const app = inside(folders.app);
  const plugins = inside(resolve(folders.app, "plugins"));
  const data = inside(folders.data);
  for (const line of stack.split("\n")) {
    const file = frameFile(line);
    if (!file || (app(file) && !plugins(file) && !data(file))) continue;
    const agentId = /[\\/]agents[\\/]([a-z0-9][a-z0-9-]{0,47})[\\/]/.exec(file)?.[1];
    return agentId ? { file, agentId } : { file };
  }
  return undefined;
}

function inside(folder: string): (file: string) => boolean {
  const prefix = folded(resolve(folder)) + sep;
  return (file) => folded(file).startsWith(prefix);
}

/** The file of one stack line: `at fn (C:/x/index.ts:1:2)`, `at file:///x/index.js:1:2`, or nothing. */
function frameFile(line: string): string | undefined {
  const at = /^\s*at (?:.*?\()?(.+?):\d+:\d+\)?\s*$/.exec(line)?.[1];
  if (!at) return undefined;
  let file = at.startsWith("async ") ? at.slice(6) : at;
  if (file.startsWith("file:")) {
    try {
      file = fileURLToPath(file);
    } catch {
      return undefined;
    }
  }
  return isAbsolute(file) ? resolve(file) : undefined;
}

const folded = (path: string) => (process.platform === "win32" ? path.toLowerCase() : path);

/**
 * From now on, an extension's error that nothing caught is logged (`extension.failure`, with the agent) and written to
 * standard error, and the process keeps running. Any other such error is written there too and stops the process, as
 * Node would.
 */
export function catchStrayErrors(folders: { app: string; data: string }, logger: SafeLogger, logs?: AppLogs): void {
  const stray = (error: unknown) => {
    const source = strayErrorSource(error, folders);
    if (!source) {
      console.error(error);
      process.exit(1);
    }
    logger.event("extension.failure", { agentId: source.agentId, outcome: "failed", code: "extension", cause: error }, "error");
    console.error(`An extension's code failed and nothing caught it. PiSpark keeps running.\n${(error as Error).stack}`);
    // The app's own log says what failed, in its words, for the person and for whoever builds it.
    const where = (source.file.split(/[\\/]extensions[\\/]/).at(-1) ?? source.file).replaceAll("\\", "/");
    logs?.write(source.agentId, {
      level: "error",
      text: `Nothing caught this error, in ${where}: ${error instanceof Error ? error.message : String(error)}`,
      from: "failure",
    });
  };
  process.on("uncaughtException", stray);
  process.on("unhandledRejection", stray);
}
