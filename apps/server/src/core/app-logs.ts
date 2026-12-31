import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LOG_LEVELS, MAX_LOG_DATA, MAX_LOG_TEXT, type LogEntry, type LogLevel } from "../contract/log.js";
import { validAgentId } from "./agents/format.js";

/** Past this size the oldest half of an agent's log goes. */
const MAX_BYTES = 256 * 1024;

/**
 * Each agent's log (`contract/log.ts`): one file per agent in `<home>/logs/apps/`, JSON lines,
 * newest last, at most about 256 KB. Read and written from disk each time, so the server and the
 * handler for stray errors can both write.
 */
export class AppLogs {
  constructor(private readonly dir: string) {}

  private file(agent: string): string {
    return join(this.dir, `${agent}.jsonl`);
  }

  /** Adds a line; a bad agent id or level writes nothing. Never throws: a log must not break what it logs. */
  write(agent: string | undefined, line: { level: LogLevel; text: string; data?: unknown; from: LogEntry["from"] }): void {
    if (!validAgentId(agent) || !LOG_LEVELS.includes(line.level)) return;
    try {
      let data: string | undefined;
      try {
        data = line.data === undefined ? undefined : JSON.stringify(line.data);
      } catch {
        data = undefined;
      }
      const entry: LogEntry = {
        at: new Date().toISOString(),
        level: line.level,
        text: String(line.text).slice(0, MAX_LOG_TEXT),
        ...(data !== undefined && data.length <= MAX_LOG_DATA ? { data: JSON.parse(data) as unknown } : {}),
        from: line.from,
      };
      mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      const file = this.file(agent);
      appendFileSync(file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
      if (statSync(file).size > MAX_BYTES) {
        const lines = readFileSync(file, "utf8").trimEnd().split("\n");
        writeFileSync(file, `${lines.slice(Math.floor(lines.length / 2)).join("\n")}\n`, { mode: 0o600 });
      }
    } catch {
      /* A full disk or a folder in use: the line is lost, the work goes on. */
    }
  }

  /** The newest lines, newest first. */
  read(agent: string, limit = 50): LogEntry[] {
    if (!validAgentId(agent)) return [];
    let text: string;
    try {
      text = readFileSync(this.file(agent), "utf8");
    } catch {
      return [];
    }
    const entries: LogEntry[] = [];
    for (const line of text.trimEnd().split("\n").reverse()) {
      if (entries.length >= limit) break;
      try {
        const entry = JSON.parse(line) as LogEntry;
        if (entry && typeof entry.at === "string" && typeof entry.text === "string" && LOG_LEVELS.includes(entry.level))
          entries.push(entry);
      } catch {
        /* A line cut short: skipped. */
      }
    }
    return entries;
  }
}
