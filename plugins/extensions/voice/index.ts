import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";

/** The model used when none is chosen: fast, cheap, and good with names and numbers. */
export const DEFAULT_MODEL = "microsoft/mai-transcribe-2.5";
const KEY_FLAG = "openrouter-key";
const MODEL_FLAG = "model";
/** A component's call is cut off at 30 s; a turn into text gets a little less. */
const TIME = 28_000;

/** Turns a WAV recording into text through OpenRouter's speech-to-text. */
export async function transcribe(
  audio: Buffer,
  { key, model = DEFAULT_MODEL, signal, fetch: send = fetch }: { key: string; model?: string; signal?: AbortSignal; fetch?: typeof fetch },
): Promise<string> {
  const res = await send("https://openrouter.ai/api/v1/audio/transcriptions", {
    method: "POST",
    signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(TIME)]),
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, input_audio: { data: audio.toString("base64"), format: "wav" } }),
  });
  if (res.status === 401) throw new Error("The OpenRouter key was refused: choose another on the agent's page.");
  if (res.status === 402) throw new Error("OpenRouter is out of credit for now. Try again in a moment.");
  if (!res.ok) throw new Error("Couldn't turn that into text. Try again.");
  const answer = (await res.json()) as { text?: unknown };
  return typeof answer.text === "string" ? answer.text.trim() : "";
}

/** Speak instead of typing: a mic beside Send; what you say goes into the reply where the cursor is. */
export default function voice(pi: ExtensionAPI) {
  pi.registerFlag(KEY_FLAG, { type: "string", description: "OpenRouter API key" });
  pi.registerFlag(MODEL_FLAG, { type: "string", description: "Speech-to-text model" });

  pi.on("session_start", async (_event, ctx) => {
    // Recordings wait here only while they are turned into text.
    const folder = join(ctx.sessionManager.getSessionDir(), "extensions", "voice");
    await mkdir(folder, { recursive: true });
    pi.events.emit("pispark:view", {
      point: "session.input.actions",
      key: "voice",
      component: new URL("./Mic.svelte", import.meta.url),
      files: folder,
      writable: true,
      calls: {
        transcribe: async (data: { file?: unknown }, { signal }: { signal: AbortSignal }) => {
          if (typeof data?.file !== "string" || !/^[\w-]{1,64}\.wav$/.test(data.file)) throw new Error("Unknown recording.");
          const path = join(folder, data.file);
          try {
            const key = pi.getFlag(KEY_FLAG);
            if (typeof key !== "string" || !key.trim()) throw new Error("Voice needs an OpenRouter key: choose one on the agent's page.");
            const model = pi.getFlag(MODEL_FLAG);
            const text = await transcribe(await readFile(path), {
              key: key.trim(),
              model: typeof model === "string" && model ? model : undefined,
              signal,
            });
            return { text };
          } finally {
            await rm(path, { force: true });
          }
        },
      },
    });
  });
}
