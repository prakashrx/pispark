import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { readFeed, readWeather, type Item } from "./sources.js";
import type { Brief, Source, Story } from "./store.js";

/**
 * Writes today's brief: the feeds and the weather are fetched in plain code, and the app's model
 * does the one thing that needs judgement, choosing and saying what matters.
 */
export async function writeBrief(
  ctx: ExtensionContext,
  sources: Source[],
  city: string,
  signal: AbortSignal,
): Promise<{ brief: Brief; failed: string[] }> {
  if (!ctx.model) throw new Error("This app has no model. Choose one on its agent's page.");
  const failed: string[] = [];
  const day = Date.now() - 36 * 3600_000;
  const read = await Promise.all(
    sources.map((source) =>
      readFeed(source, signal).catch(() => {
        failed.push(source.name);
        return [] as Item[];
      }),
    ),
  );
  const items = read.flat().filter((item) => item.title && (!item.published || item.published > day));
  if (!items.length) throw new Error("None of your sources had anything new. Check them on the Sources page.");
  const weather = city ? await readWeather(city, signal).catch(() => undefined) : undefined;

  const listed = items
    .map((item, index) => `${index + 1}. [${item.source}] ${item.title}${item.summary ? ` — ${item.summary}` : ""}`)
    .join("\n");
  const reply = await ctx.modelRegistry.complete(
    ctx.model,
    {
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `You write a calm, friendly morning brief. From the stories below, choose the three most worth the reader's time (important, or simply very good to read) and a few more worth a line.
${weather ? `Weather today in ${weather.place}: ${weather.now}°, ${weather.words}.` : ""}
Answer with JSON only:
{"opening": "one warm sentence on the day ahead (mention the weather if given), at most 25 words",
 "three": [{"n": story number, "title": "a clear headline in your words", "why": "two sentences: what happened and why it matters"}],
 "also": [{"n": story number, "title": "a short headline"}] (four to six)}

${listed}`,
            },
          ],
          timestamp: Date.now(),
        },
      ],
    },
    { signal },
  );
  const text = reply.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");
  const json = /\{[\s\S]*\}/.exec(text)?.[0];
  if (!json) throw new Error(reply.errorMessage ?? "The model did not answer.");
  const chosen = JSON.parse(json) as {
    opening?: string;
    three?: { n: number; title: string; why?: string }[];
    also?: { n: number; title: string }[];
  };
  const story = (pick: { n: number; title: string; why?: string }): Story[] => {
    const item = items[pick.n - 1];
    return item
      ? [{ title: String(pick.title || item.title), ...(pick.why ? { why: String(pick.why) } : {}), source: item.source, link: item.link }]
      : [];
  };
  return {
    failed,
    brief: {
      date: new Date().toLocaleDateString("sv"), // the local day, YYYY-MM-DD
      written: new Date().toISOString(),
      opening: String(chosen.opening ?? "Good morning."),
      ...(weather ? { weather } : {}),
      three: (chosen.three ?? []).slice(0, 3).flatMap(story),
      also: (chosen.also ?? []).slice(0, 6).flatMap(story),
      counts: { stories: items.length, sources: sources.length - failed.length },
    },
  };
}
