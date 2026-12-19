import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

/** One question to the app's own model, answered in text: for the steps that need judgement, not tools. */
export async function ask(ctx: ExtensionContext, prompt: string, signal: AbortSignal): Promise<string> {
  if (!ctx.model) throw new Error("This app has no model. Choose one on its agent's page.");
  const reply = await ctx.modelRegistry.complete(
    ctx.model,
    { messages: [{ role: "user", content: [{ type: "text", text: prompt }], timestamp: Date.now() }] },
    { signal },
  );
  const text = reply.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");
  if (!text.trim()) throw new Error(reply.errorMessage ?? "The model did not answer.");
  return text;
}

/** Splits a question into three angles a helper can each research on its own. */
export async function plan(ctx: ExtensionContext, question: string, signal: AbortSignal) {
  const text = await ask(
    ctx,
    `Split this question into exactly three distinct angles to research separately, so that together they answer it.
Question: ${question}
Answer with JSON only: [{"title": "two to four words", "focus": "one sentence: what to find out"}, …]`,
    signal,
  );
  const angles = JSON.parse(/\[[\s\S]*\]/.exec(text)?.[0] ?? "[]") as { title?: string; focus?: string }[];
  if (angles.length < 2) throw new Error("The question could not be split into angles. Try asking it another way.");
  return angles.slice(0, 3).map((angle) => ({ title: String(angle.title).slice(0, 40), focus: String(angle.focus).slice(0, 300) }));
}

/** What each helper is told: its angle, how to look things up, and the shape of its answer. */
export const brief = (question: string, angle: { title: string; focus: string }) =>
  `You are one of three researchers answering a question together. Research only your angle.

Question: ${question}
Your angle: ${angle.title}: ${angle.focus}

Use the browser: search (for example https://duckduckgo.com/html/?q=your+words), open three to six good sources and read them. Prefer primary and recent sources.

Answer with five to ten bullet points of what you found, concrete (numbers, dates, names), each ending with its source number like [1]. Then "Sources:" and a numbered list, one per line: title, then the address. At most 400 words.`;

/** The report, from what the helpers found. */
export const write = (ctx: ExtensionContext, question: string, findings: { title: string; text: string }[], signal: AbortSignal) =>
  ask(
    ctx,
    `Write a short report answering this question from the researchers' findings below.
Question: ${question}

Format, in Markdown:
## A one-line answer as the heading
Two or three sentences that give the gist.
### One section per angle, a short paragraph each
### Sources: one numbered list merging every researcher's sources (title and address), renumbered; cite them in the text as [1], [2].
Plain words. Say where the findings disagree or are thin. At most 450 words.

${findings.map((each) => `--- ${each.title} ---\n${each.text}`).join("\n\n")}`,
    signal,
  );
