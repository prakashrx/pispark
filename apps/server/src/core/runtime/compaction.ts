import type { Model, Api, ModelCost, ToolResultMessage } from "@earendil-works/pi-ai";
import { compact, type ExtensionAPI, type SettingsManager } from "@earendil-works/pi-coding-agent";

/**
 * PiSpark's choices for Pi's compaction. Pi does the work (where to cut, the summary, the
 * transcript); PiSpark picks the moment, how much recent conversation stays word for word, and
 * what the summary must not lose.
 */

/** Pi's own default for the recent conversation kept word for word. */
const PI_KEEP_RECENT = 20_000;
/**
 * The most a session's context holds between the person's messages, whatever the model's window.
 * Every step reads the whole context again, and a model works less well in a very long one: past
 * this, old tool results are cleared and then the conversation compacted.
 */
export const CONTEXT_LIMIT = 200_000;
/**
 * The most it holds in a long run that gets no message. Higher than between messages: compacting in
 * the middle of the work loses more, and waiting until here costs about the same.
 */
const MID_RUN_LIMIT = 400_000;
/** Recent conversation kept word for word when a session compacts. */
export const KEEP_RECENT = 40_000;

/** The window that is worth filling: the model's, or the input tokens where its price rises. */
function usableWindow(window: number, cost?: ModelCost): number {
  return Math.min(window, ...(cost?.tiers ?? []).map((t) => t.inputTokensAbove));
}

/**
 * Tokens a session's context may reach between the person's messages before old tool results are
 * cleared and then, if that isn't enough, it is compacted: `CONTEXT_LIMIT`, or 70% of the usable
 * window when that is less.
 */
export function contextBudget(window: number, cost?: ModelCost): number {
  return Math.min(CONTEXT_LIMIT, Math.floor(usableWindow(window, cost) * 0.7));
}

/** Recent conversation kept word for word: `KEEP_RECENT`, or half the budget in a small window. */
export function keepRecentTokens(window: number, cost?: ModelCost): number {
  return Math.min(KEEP_RECENT, Math.floor(contextBudget(window, cost) / 2));
}

/**
 * Pi's own threshold, for a long run that gets no message from the person: Pi compacts in the
 * middle of the work past `MID_RUN_LIMIT`, or the usable window when that is less. Pi's reserve is
 * what it leaves free of the window, so the reserve is the window less that; never below Pi's own.
 */
export function reserveTokens(window: number, cost?: ModelCost): number {
  return Math.max(16_384, window - Math.min(MID_RUN_LIMIT, usableWindow(window, cost)));
}

/** Pi's per-model compaction settings for a catalog, keyed as Pi reads them. */
export function compactionOverrides(models: readonly Model<Api>[]): Record<string, { keepRecentTokens: number; reserveTokens: number }> {
  return Object.fromEntries(
    models.map((m) => [
      `${m.provider}/${m.id}`,
      { keepRecentTokens: keepRecentTokens(m.contextWindow, m.cost), reserveTokens: reserveTokens(m.contextWindow, m.cost) },
    ]),
  );
}

/** Added to Pi's summary prompt, on top of Pi's goal, progress and decisions. */
export const SUMMARY_FOCUS =
  "Also keep the user's requests in their own words (the latest one exactly), approaches that were tried and rejected and why, and errors that are not resolved yet with their exact message.";

/** The summary's instructions: PiSpark's focus, and the person's own words on what to keep when they gave some. */
export function summaryFocus(words?: string): string {
  const focus = words?.trim();
  return focus ? `${SUMMARY_FOCUS}\n\nThe user asked that the summary keep: ${focus}` : SUMMARY_FOCUS;
}

/**
 * For one compaction that keeps less: only Pi's own default of the recent conversation, word for
 * word. Pi reads the amount from the session's settings, so it is set there and the returned
 * function puts it back.
 */
export function keepingLess(settings: SettingsManager, model: { provider: string; id: string } | undefined): () => void {
  if (!model) return () => {};
  const key = `${model.provider}/${model.id}`;
  const before = settings.getCompactionSettings(model).keepRecentTokens;
  const keep = (keepRecentTokens: number) => settings.applyOverrides({ compaction: { modelOverrides: { [key]: { keepRecentTokens } } } });
  keep(PI_KEEP_RECENT);
  return () => keep(before);
}

/** Pi's summary sees this much of each tool result, from its start. */
const SUMMARY_RESULT = 2_000;

/**
 * A message as the summary should see it: a long tool result as its start and its end, in the
 * length Pi passes on. An error or a test's outcome is usually at the end, which Pi would cut.
 */
export function bothEnds<T extends { role: string }>(message: T | (T & ToolResultMessage)): T {
  if (message.role !== "toolResult" || !("content" in message)) return message;
  const text = message.content.map((block) => (block.type === "text" ? block.text : "")).join("");
  if (text.length <= SUMMARY_RESULT) return message;
  const end = SUMMARY_RESULT / 2;
  const start = end - 100;
  const shown = `${text.slice(0, start)}\n[... ${text.length - start - end} characters left out ...]\n${text.slice(-end)}`;
  return { ...message, content: [{ type: "text", text: shown }] };
}

/**
 * What PiSpark adds to every summary Pi writes: both ends of long tool results, the files read and
 * changed since the start, and for the compactions Pi starts by itself, in the middle of a run, the
 * same focus as the ones PiSpark asks for. Pi takes no instructions for those, so its own `compact`
 * is called here with them. If that fails, Pi goes on and summarizes its own way.
 */
export function guideSummaries(pi: ExtensionAPI): void {
  pi.on("session_before_compact", async ({ preparation, branchEntries, reason, signal }, ctx) => {
    // Pi summarizes from this same preparation, also when nothing is returned.
    preparation.messagesToSummarize = preparation.messagesToSummarize.map(bothEnds);
    preparation.turnPrefixMessages = preparation.turnPrefixMessages.map(bothEnds);
    // Pi carries the files read and changed over from its own last compaction, not from one made here.
    const last = branchEntries.findLast((entry) => entry.type === "compaction");
    if (last?.fromHook) {
      const files = last.details as { readFiles?: string[]; modifiedFiles?: string[] } | undefined;
      for (const file of files?.readFiles ?? []) preparation.fileOps.read.add(file);
      for (const file of files?.modifiedFiles ?? []) preparation.fileOps.edited.add(file);
    }
    if (reason === "manual" || !ctx.model) return undefined;
    const stream: Parameters<typeof compact>[7] = (model, context, options) => ctx.modelRegistry.streamSimple(model, context, options);
    try {
      const compaction = await compact(preparation, ctx.model, undefined, undefined, SUMMARY_FOCUS, signal, pi.getThinkingLevel(), stream);
      return { compaction };
    } catch {
      return undefined;
    }
  });
}
