import type { Model, Api, ModelCost } from "@earendil-works/pi-ai";
import type { SettingsManager } from "@earendil-works/pi-coding-agent";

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
 * middle of the work once the context passes half again the budget. Pi's reserve is what it leaves
 * free of the window, so the reserve is the window less that; never below Pi's own.
 */
export function reserveTokens(window: number, cost?: ModelCost): number {
  return Math.max(16_384, window - Math.floor(contextBudget(window, cost) * 1.5));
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

/** Added to Pi's summary prompt when PiSpark compacts, on top of Pi's goal, progress and decisions. */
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
