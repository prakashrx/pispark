import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { CATEGORIES, type Receipt } from "./store.js";

const PROMPT = `Read this receipt. Answer with JSON only, no prose:
{"shop": its name in normal capitalisation (Green Leaf Grocer, not GREEN LEAF GROCER), "date": "YYYY-MM-DDTHH:MM" (as printed; time "00:00" if none), "total": number,
 "currency": ISO 4217 code, "category": one of ${JSON.stringify(CATEGORIES)},
 "items": [{"name": string, "price": number}]}
If the picture is not a receipt, answer {"error": "what it shows instead, in a few words"}.`;

/**
 * Reads a receipt's photo with the app's own model: the one step that needs judgement. Everything
 * else in the app is plain code. A model that can't see pictures is said so, in words.
 */
export async function readReceipt(ctx: ExtensionContext, photo: { data: Buffer; type: string }, signal: AbortSignal) {
  const model = ctx.model;
  if (!model) throw new Error("This app has no model. Choose one on its agent's page.");
  if (!model.input.includes("image"))
    throw new Error(`${model.name} can't read pictures. Choose a model that can on the app's agent page.`);
  const reply = await ctx.modelRegistry.complete(
    model,
    {
      messages: [
        {
          role: "user",
          content: [
            { type: "image", data: photo.data.toString("base64"), mimeType: photo.type },
            { type: "text", text: PROMPT },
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
  const read = JSON.parse(json) as Partial<Receipt> & { error?: string };
  if (read.error) throw new Error(`That doesn't look like a receipt: ${read.error}.`);
  return {
    shop: String(read.shop ?? "Unknown shop").slice(0, 80),
    date: typeof read.date === "string" ? read.date.slice(0, 16) : `${new Date().toLocaleDateString("sv")}T00:00`,
    total: Number(read.total) || 0,
    currency: /^[A-Z]{3}$/.test(read.currency ?? "") ? read.currency : "USD",
    category: CATEGORIES.includes(read.category as (typeof CATEGORIES)[number]) ? read.category : "Other",
    items: (Array.isArray(read.items) ? read.items : [])
      .slice(0, 60)
      .map((item) => ({ name: String(item.name).slice(0, 80), price: Number(item.price) || 0 })),
  } satisfies Partial<Receipt>;
}
