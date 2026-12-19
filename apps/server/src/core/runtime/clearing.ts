import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";
import { estimateTokens, type AgentSession, type ContextEditableContent } from "@earendil-works/pi-coding-agent";

/**
 * Clearing old tool results, as Anthropic's context editing does: in what the model sees, the tool
 * results, tool inputs and thinking older than the last few tool uses become a short note. The
 * conversation itself (what the person said, what the agent said) stays word for word. It is done
 * with Pi's context edits, so the session's history and what PiSpark shows don't change; only the
 * model's view does. PiSpark picks the moment: before a message is sent, when the prompt cache has
 * expired anyway or the context is past its budget (`session.ts`).
 */

/** Tool uses kept whole, the newest. */
export const KEEP_TOOL_USES = 20;
/** The fewest tokens worth clearing: less isn't worth changing the start of the conversation. */
export const CLEAR_AT_LEAST = 10_000;
/** A tool input's text up to this length stays (a path, a short command); a longer one is cleared. */
const SHORT = 200;
/** How long a prompt cache lives when the model doesn't say: five minutes, as most providers keep one. */
const CACHE_LIFETIME_MS = 5 * 60_000;

/**
 * Whether the model's prompt cache has expired: its lifetime has passed since the last request,
 * counting the ones Pi sends to keep it warm.
 */
export function cacheExpired(session: AgentSession, now = Date.now()): boolean {
  const lifetime = (session.model?.promptCache?.short ?? CACHE_LIFETIME_MS / 1000) * 1000;
  const branch = session.sessionManager.getBranch();
  for (let i = branch.length - 1; i >= 0; i--) {
    const entry = branch[i]!;
    if (entry.type === "usage" || (entry.type === "message" && entry.message.role === "assistant"))
      return now - Date.parse(entry.timestamp) > lifetime;
  }
  return true;
}

/** A tool input with each long text cleared, the rest kept: a path or a short command still says what it did. */
function shortInput(value: unknown): unknown {
  if (typeof value === "string") return value.length > SHORT ? `[${value.length} characters cleared]` : value;
  if (Array.isArray(value)) return value.map(shortInput);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shortInput(item)]));
  return value;
}

/** What the model sees of a cleared tool result: what it was, and how to have it again. */
function note(toolName: string, input: unknown, pictures: number): string {
  const call = `${toolName}${input === undefined ? "" : ` ${JSON.stringify(input)}`}`;
  const what = pictures ? `${pictures === 1 ? "a picture" : `${pictures} pictures`} from ${call}` : `the result of ${call}`;
  return `[Cleared to save space: ${what}. Run it again if you need it.]`;
}

/**
 * Clears the tool results, tool inputs and thinking older than the last `KEEP_TOOL_USES` tool uses
 * that were not cleared already, when that frees at least `CLEAR_AT_LEAST` tokens. Returns the
 * tokens it freed, or 0.
 */
export function clearOldToolResults(session: AgentSession): number {
  const manager = session.sessionManager;
  const edited = new Set(manager.getBranch().flatMap((entry) => (entry.type === "context_edit" ? [entry.targetId] : [])));
  const entries = manager.buildSessionProjection().entries;
  const inputs = new Map<string, unknown>();
  for (const { messages } of entries)
    for (const message of messages)
      if (message.role === "assistant")
        for (const block of message.content) if (block.type === "toolCall") inputs.set(block.id, shortInput(block.arguments));

  // Where the old part ends: before the last tool uses kept whole.
  let kept = 0;
  let end = entries.length;
  while (end > 0 && kept < KEEP_TOOL_USES) if (entries[--end]!.messages.some((m) => m.role === "toolResult")) kept++;
  if (kept < KEEP_TOOL_USES) return 0;

  const edits: { id: string; content: ContextEditableContent; freed: number }[] = [];
  const edit = (id: string, before: AssistantMessage | ToolResultMessage, after: AssistantMessage | ToolResultMessage) => {
    const freed = estimateTokens(before) - estimateTokens(after);
    if (freed > 0) edits.push({ id, content: after.content, freed });
  };
  for (const { sourceEntry, messages } of entries.slice(0, end)) {
    const [message] = messages;
    if (sourceEntry.type !== "message" || edited.has(sourceEntry.id) || messages.length !== 1 || !message) continue;
    if (message.role === "toolResult") {
      const pictures = message.content.filter((block) => block.type === "image").length;
      edit(sourceEntry.id, message, {
        ...message,
        content: [{ type: "text", text: note(message.toolName, inputs.get(message.toolCallId), pictures) }],
      });
    } else if (message.role === "assistant") {
      const content = message.content.flatMap((block): AssistantMessage["content"] =>
        block.type === "thinking"
          ? []
          : block.type === "toolCall"
            ? [{ ...block, arguments: shortInput(block.arguments) as typeof block.arguments }]
            : [block],
      );
      edit(sourceEntry.id, message, { ...message, content });
    }
  }
  const freed = edits.reduce((sum, edit) => sum + edit.freed, 0);
  if (freed < CLEAR_AT_LEAST) return 0;
  for (const edit of edits) manager.appendContextEdit(edit.id, { content: edit.content });
  session.refreshContext();
  return freed;
}
