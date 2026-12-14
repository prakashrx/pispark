import { extension, type Choice } from "@pispark/extension";
import { mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";

const MODEL_FLAG = "model";
/** Fast, cheap, and good with names and numbers: used when nothing chosen is there. */
const PREFERRED = "microsoft/mai-transcribe-2.5";

/** A model as the setting keeps it, `<provider>/<id>`: the id may hold slashes of its own. */
export function modelOf(value: unknown): { provider: string; id: string } | undefined {
  if (typeof value !== "string") return undefined;
  const at = value.indexOf("/");
  return at > 0 && at < value.length - 1 ? { provider: value.slice(0, at), id: value.slice(at + 1) } : undefined;
}

/** Speak instead of typing: a mic beside Send; what you say goes into the reply where the cursor is. */
export default extension((pi, pispark) => {
  pi.registerFlag(MODEL_FLAG, { type: "string", description: "Speech-to-text model, as provider/model" });

  // The model setting offers every speech-to-text model of the providers the person is connected to.
  pispark.settings.choices(MODEL_FLAG, async ({ signal }): Promise<Choice[]> => {
    const models = await pispark.models.getAvailableOfType("automatic-speech-recognition", { signal });
    return models.map((m) => ({ value: `${m.provider}/${m.id}`, label: m.name, group: m.providerName }));
  });

  /**
   * The chosen model when one of the person's providers has it; otherwise the first there is,
   * MAI-Transcribe 2.5 first, so Voice works with whichever provider is connected.
   */
  async function modelFor(chosen: { provider: string; id: string } | undefined, signal: AbortSignal) {
    const models = await pispark.models.getAvailableOfType("automatic-speech-recognition", { signal });
    const same = (m: { provider: string; id: string }) => chosen && m.provider === chosen.provider && m.id === chosen.id;
    const model = models.find(same) ?? models.find((m) => m.id === PREFERRED) ?? models[0];
    if (!model)
      throw new Error(
        "Voice needs a speech-to-text model: connect a provider that has one (OpenRouter, OpenAI, Groq or a server of your own) in Settings › Providers & models.",
      );
    return { provider: model.provider, id: model.id };
  }

  pi.on("session_start", async (_event, ctx) => {
    // Recordings wait here only while they are turned into text.
    const folder = join(ctx.sessionManager.getSessionDir(), "extensions", "voice");
    await mkdir(folder, { recursive: true });
    pispark.ui.place("session.input.actions", {
      key: "voice",
      component: new URL("./Mic.svelte", import.meta.url),
      files: folder,
      writable: true,
      calls: {
        transcribe: async (data, { signal }) => {
          const file = (data as { file?: unknown } | undefined)?.file;
          if (typeof file !== "string" || !/^[\w-]{1,64}\.wav$/.test(file)) throw new Error("Unknown recording.");
          const path = join(folder, file);
          try {
            const model = await modelFor(modelOf(pi.getFlag(MODEL_FLAG)), signal);
            return await pispark.models.transcribe(model, { data: await readFile(path), type: "audio/wav" }, { signal });
          } finally {
            await rm(path, { force: true });
          }
        },
      },
    });
  });
});
