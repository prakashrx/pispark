import type { Audio, KindModel, ModelKind, PiSpark } from "../../contract/extension.js";
import type { ProviderSettings } from "./provider-settings.js";

/**
 * Models of the kinds Pi has none of (`contract/extension.ts`, MODEL_KINDS), shaped like Pi's own
 * model registry: find them by kind, then use one. PiSpark's built-in providers for these kinds are
 * Pi's providers the person is connected to, reached with the same sign-in. Speech to text speaks
 * the OpenAI audio format, which OpenAI, Groq and OpenRouter all serve.
 */

/** A provider's speech to text: where, how the audio goes, and which models. */
interface SpeechService {
  base: string;
  /** OpenAI and Groq take a file (multipart form); OpenRouter takes JSON with the audio in base64. */
  body: "form" | "json";
  /** Its models: a fixed list, or read from the service. */
  models:
    | { id: string; name: string }[]
    | ((base: string, fetch: typeof globalThis.fetch, signal: AbortSignal) => Promise<{ id: string; name: string }[]>);
}

/** OpenRouter lists its speech-to-text models by output (`?output_modalities=transcription`). */
async function openRouterModels(base: string, send: typeof globalThis.fetch, signal: AbortSignal) {
  const response = await send(`${base}/models?output_modalities=transcription`, { signal });
  if (!response.ok) throw new Error(`OpenRouter model list: ${response.status}`);
  const body = (await response.json()) as { data?: unknown };
  if (!Array.isArray(body.data)) throw new Error("OpenRouter model list: unexpected answer");
  return body.data
    .filter((m): m is { id: string; name?: unknown } => !!m && typeof m === "object" && typeof (m as { id?: unknown }).id === "string")
    .slice(0, 256)
    .map((m) => ({ id: m.id.slice(0, 200), name: (typeof m.name === "string" ? m.name : m.id).slice(0, 200) }));
}

/** By Pi's provider id. */
const SPEECH: Record<string, SpeechService> = {
  openai: {
    base: "https://api.openai.com/v1",
    body: "form",
    models: [
      { id: "gpt-4o-transcribe", name: "GPT-4o Transcribe" },
      { id: "gpt-4o-mini-transcribe", name: "GPT-4o mini Transcribe" },
      { id: "whisper-1", name: "Whisper" },
    ],
  },
  groq: {
    base: "https://api.groq.com/openai/v1",
    body: "form",
    models: [
      { id: "whisper-large-v3-turbo", name: "Whisper Large v3 Turbo" },
      { id: "whisper-large-v3", name: "Whisper Large v3" },
    ],
  },
  openrouter: { base: "https://openrouter.ai/api/v1", body: "json", models: openRouterModels },
};

/** The audio types speech to text takes, and the format name each service knows them by. */
const FORMATS: Record<string, string> = {
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/webm": "webm",
  "audio/mpeg": "mp3",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
};
const MAX_AUDIO = 25 * 1024 * 1024;
const LIST_FOR = 10 * 60_000;
const TRANSCRIBE_TIMEOUT = 60_000;

/** The kinds PiSpark provides for one of Pi's providers. */
export function kindsOf(provider: string): ModelKind[] {
  return SPEECH[provider] ? ["automatic-speech-recognition"] : [];
}

export class ModelKinds {
  /** Each provider's models of a kind, read at most every ten minutes. */
  private readonly listed = new Map<string, { at: number; models: Promise<{ id: string; name: string }[]> }>();

  constructor(
    private readonly providers: ProviderSettings,
    private readonly send: typeof globalThis.fetch = (input, init) => globalThis.fetch(input, init),
  ) {}

  /** The models of a kind from the providers the person is connected to with a key. */
  async getAvailableOfType(kind: ModelKind, signal?: AbortSignal): Promise<KindModel[]> {
    if (kind !== "automatic-speech-recognition") return [];
    const found = await Promise.all(
      Object.keys(SPEECH).map(async (provider) => {
        if (!(await this.key(provider))) return [];
        const providerName = this.providers.runtime.getProvider(provider)?.name ?? provider;
        try {
          return (await this.models(provider, signal)).map((m) => ({ provider, providerName, id: m.id, name: m.name }));
        } catch {
          return [];
        }
      }),
    );
    return found.flat();
  }

  /** Turns speech into text with a model of a connected provider. */
  async transcribe(model: { provider: string; id: string }, audio: Audio, signal?: AbortSignal): Promise<{ text: string }> {
    const service = SPEECH[model?.provider];
    if (!service || typeof model.id !== "string" || !model.id || model.id.length > 200)
      throw new Error("That isn't a speech-to-text model PiSpark knows.");
    const format = FORMATS[audio?.type];
    if (!format || !(audio.data instanceof Uint8Array) || !audio.data.length)
      throw new Error("Unsupported audio: send wav, webm, mp3, ogg or m4a.");
    if (audio.data.length > MAX_AUDIO) throw new Error("That recording is too long: at most 25 MB.");
    const providerName = this.providers.runtime.getProvider(model.provider)?.name ?? model.provider;
    const key = await this.key(model.provider);
    if (!key) throw new Error(`Connect ${providerName} with an API key in Settings › Providers & models to use its speech-to-text models.`);
    const base = this.base(model.provider, service);
    const headers: Record<string, string> = { Authorization: `Bearer ${key}` };
    let body: BodyInit;
    if (service.body === "json") {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify({ model: model.id, input_audio: { data: Buffer.from(audio.data).toString("base64"), format } });
    } else {
      const form = new FormData();
      form.append("model", model.id);
      form.append("file", new Blob([Buffer.from(audio.data)], { type: audio.type }), `audio.${format}`);
      body = form;
    }
    const response = await this.send(`${base}/audio/transcriptions`, {
      method: "POST",
      headers,
      body,
      signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(TRANSCRIBE_TIMEOUT)]),
    });
    if (response.status === 401 || response.status === 403)
      throw new Error(`${providerName} refused the key: check it in Settings › Providers & models.`);
    if (response.status === 402) throw new Error(`${providerName} is out of credit for now.`);
    if (response.status === 404) throw new Error(`${providerName} doesn't have ${model.id}: choose another model.`);
    if (response.status === 429) throw new Error(`${providerName} is busy: try again in a moment.`);
    if (!response.ok) throw new Error(`${providerName} couldn't turn that into text. Try again.`);
    const answer = (await response.json()) as { text?: unknown };
    return { text: typeof answer.text === "string" ? answer.text.trim() : "" };
  }

  /**
   * The provider's API key, with keys chosen from Secrets applied first. A provider signed in with
   * an account (OAuth) is left out: its sign-in is for chat, not these services.
   */
  private async key(provider: string): Promise<string | undefined> {
    const runtime = this.providers.runtime;
    if (!runtime.getProvider(provider)) return undefined;
    await this.providers.applySecretKeys();
    if (runtime.isUsingOAuth(provider)) return undefined;
    const key = (await runtime.getAuth(provider).catch(() => undefined))?.auth.apiKey;
    return typeof key === "string" && key ? key : undefined;
  }

  private base(provider: string, service: SpeechService): string {
    const configured = this.providers.runtime.getProvider(provider)?.baseUrl;
    return (configured && /^https:\/\//.test(configured) ? configured : service.base).replace(/\/+$/, "");
  }

  private models(provider: string, signal?: AbortSignal): Promise<{ id: string; name: string }[]> {
    const service = SPEECH[provider]!;
    if (Array.isArray(service.models)) return Promise.resolve(service.models);
    const list = service.models;
    const cached = this.listed.get(provider);
    if (cached && Date.now() - cached.at < LIST_FOR) return cached.models;
    const models = list(
      this.base(provider, service),
      this.send,
      AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(15_000)]),
    );
    this.listed.set(provider, { at: Date.now(), models });
    models.catch(() => this.listed.delete(provider));
    return models;
  }
}

/** `pispark.models` for an extension, or one with no models where PiSpark has no providers. */
export function modelsOf(models: ModelKinds | undefined): PiSpark["models"] {
  return {
    getAvailableOfType: async (kind) => (models ? models.getAvailableOfType(kind) : []),
    transcribe: async (model, audio, options) => {
      if (!models) throw new Error("No providers here.");
      return models.transcribe(model, audio, options?.signal);
    },
  };
}
