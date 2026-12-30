import { createReadStream } from "node:fs";
import { WOKEN_ENTRY } from "../../contract/wake-protocol.js";
import { textOf } from "./message-text.js";

/** What the person or the agent said in a session: tool calls, their output and system text left out. */
export interface Said {
  who: "person" | "agent" | "message";
  at: string;
  text: string;
}

const CHUNK = 256 * 1024;
const NEWLINE = 0x0a;
/** How Pi begins a tool result's line. Quotes inside a text are escaped, so no text can hold this. */
const TOOL_RESULT = '"message":{"role":"toolResult"';
const LINE_START = 300;

/**
 * What a session said, oldest first, read from Pi's transcript without loading the session. A
 * transcript can be over a hundred megabytes, so it is read a piece at a time and the server
 * answers others in between. Most of it is tool output, which is passed over without being parsed.
 */
export async function* readSaid(path: string): AsyncGenerator<Said> {
  for await (const line of linesOf(path)) {
    if (line.toString("latin1", 0, LINE_START).includes(TOOL_RESULT)) continue;
    const said = saidIn(line.toString("utf8"));
    if (said) yield said;
  }
}

/** The file's lines, undecoded; none when it can't be read. */
async function* linesOf(path: string): AsyncGenerator<Buffer> {
  // The start of a line whose end is in a later piece.
  let begun: Buffer[] = [];
  try {
    for await (const chunk of createReadStream(path, { highWaterMark: CHUNK }) as AsyncIterable<Buffer>) {
      let from = 0;
      for (let end = chunk.indexOf(NEWLINE); end >= 0; end = chunk.indexOf(NEWLINE, from)) {
        const rest = chunk.subarray(from, end);
        yield begun.length ? Buffer.concat([...begun, rest]) : rest;
        begun = [];
        from = end + 1;
      }
      if (from < chunk.length) begun.push(chunk.subarray(from));
    }
  } catch {
    return;
  }
  if (begun.length) yield Buffer.concat(begun);
}

function saidIn(line: string): Said | undefined {
  let entry: { type?: string; timestamp?: string; customType?: string; content?: unknown; message?: { role?: string; content?: unknown } };
  try {
    entry = JSON.parse(line);
  } catch {
    return undefined;
  }
  const at = entry.timestamp ?? "";
  const as = (who: Said["who"], content: unknown): Said | undefined => {
    const text = textOf(content);
    return text ? { who, at, text } : undefined;
  };
  if (entry.type === "message" && entry.message?.role === "user") return as("person", entry.message.content);
  if (entry.type === "message" && entry.message?.role === "assistant") return as("agent", entry.message.content);
  if (entry.type === "custom_message" && entry.customType === WOKEN_ENTRY) return as("message", entry.content);
  return undefined;
}
