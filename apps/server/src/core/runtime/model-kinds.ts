import { MODEL_KINDS, type Audio, type KindModel, type ModelKind, type PiSpark } from "../../contract/extension.js";
import type { ProviderSettings } from "./provider-settings.js";
import { readList, type Fetch, type Listed } from "../models/listing.js";
import { embed, rerank, speak, transcribe, type Target } from "../models/calls.js";

/**
 * Models of the kinds Pi has none of (`contract/extension.ts`, MODEL_KINDS), shaped like Pi's own
 * model registry: find them by kind, then use one. They come from every provider the person is
 * connected to with a key whose models speak the OpenAI format, the person's own servers among
 * them: each provider's list says what its models are for (`kindsOf`), and each kind is one request
 * at the provider's address. No provider is named here but for the two quirks below.
 */

/** What a provider needs to list all its models, where its plain list leaves some out. */
const LIST_QUERY: Record<string, string> = { openrouter: "?output_modalities=all" };
/** Providers that take speech to text as JSON with the audio in base64, not as a file. */
const AUDIO_AS_JSON = new Set(["openrouter"]);
/** The APIs Pi speaks the OpenAI format with: a provider whose models use one has an OpenAI-format address. */
const OPENAI_FORMAT = new Set(["openai-completions", "openai-responses"]);
const LIST_FOR = 10 * 60_000;

const isKind = (kind: unknown): kind is ModelKind => (MODEL_KINDS as readonly unknown[]).includes(kind);

export class ModelKinds {
  /** Each provider's models, read at most every ten minutes and shared by every caller. */
  private readonly listed = new Map<string, { at: number; models: Promise<Listed[]> }>();
  /** Each provider's models as last read, for what it offers. */
  private readonly last = new Map<string, Listed[]>();

  constructor(
    private readonly providers: ProviderSettings,
    private readonly send: Fetch = (input, init) => globalThis.fetch(input, init),
  ) {}

  /**
   * Where a provider takes these requests: its OpenAI-format address (a server's own, or from its
   * models in Pi's catalogue) and its API key. None for a provider signed in with an account (OAuth), whose
   * sign-in is for chat, or one without a key.
   */
  private async target(provider: string): Promise<Target | undefined> {
    const runtime = this.providers.runtime;
    const found = runtime.getProvider(provider);
    if (!found || runtime.isUsingOAuth(provider)) return undefined;
    // A server of the person's own speaks the format at its address, chat models or not.
    const base = (
      this.providers.servers?.get(provider)?.address ??
      runtime.getAllModels(provider).find((m) => OPENAI_FORMAT.has(m.api) && /^https?:\/\/[^{}]+$/.test(m.baseUrl ?? ""))?.baseUrl
    )?.replace(/\/+$/, "");
    if (!base || !runtime.getProviderAuthStatus(provider).configured) return undefined;
    const key = (await runtime.getAuth(provider).catch(() => undefined))?.auth.apiKey;
    if (typeof key !== "string" || !key) return undefined;
    return { provider, name: found.name ?? provider, base, key, ...(AUDIO_AS_JSON.has(provider) ? { audioAsJson: true } : {}) };
  }

  /** Every provider these kinds can come from, now. */
  private async targets(): Promise<Target[]> {
    await this.providers.applySecretKeys();
    const all = await Promise.all(this.providers.runtime.getProviders().map((p) => this.target(p.id)));
    return all.filter((t): t is Target => !!t);
  }

  /** A provider's models, from its list (kept ten minutes). */
  private models(target: Target): Promise<Listed[]> {
    const cached = this.listed.get(target.provider);
    if (cached && Date.now() - cached.at < LIST_FOR) return cached.models;
    const entry = {
      at: Date.now(),
      models: readList(target.base, target.key, AbortSignal.timeout(15_000), {
        query: LIST_QUERY[target.provider] ?? "",
        server: this.providers.servers?.get(target.provider) !== undefined,
        fetcher: this.send,
      }).then((list) => {
        this.last.set(target.provider, list.models);
        return list.models;
      }),
    };
    this.listed.set(target.provider, entry);
    entry.models.catch(() => this.listed.get(target.provider) === entry && this.listed.delete(target.provider));
    return entry.models;
  }

  /** The models of a kind, from every provider that has some. A provider whose list can't be read offers none for now. */
  async getAvailableOfType(kind: ModelKind, signal?: AbortSignal): Promise<KindModel[]> {
    if (!isKind(kind)) return [];
    const found = await Promise.all(
      (await this.targets()).map(async (target) => {
        try {
          const models = await whenNotAborted(this.models(target), signal);
          return models
            .filter((m) => m.kinds.includes(kind))
            .map((m) => ({
              provider: target.provider,
              providerName: target.name,
              id: m.id,
              name: m.name,
              ...(m.voices ? { voices: m.voices } : {}),
            }));
        } catch (error) {
          if (signal?.aborted) throw error;
          return [];
        }
      }),
    );
    return found.flat();
  }

  /** The kinds a provider offers, as its list was last read (for its row on the Providers page). */
  offers(provider: string): ModelKind[] {
    const models = this.last.get(provider) ?? [];
    return MODEL_KINDS.filter((kind) => models.some((m) => m.kinds.includes(kind)));
  }
  /** Reads every provider's list that isn't fresh (or just `only`'s), waiting at most `within` milliseconds. */
  async read(within: number, only?: string): Promise<void> {
    const targets = (await this.targets()).filter((t) => !only || t.provider === only);
    const reads = targets.map((target) => this.models(target).catch(() => this.last.delete(target.provider)));
    await Promise.race([Promise.all(reads), new Promise((resolve) => setTimeout(resolve, within).unref())]);
  }
  /** A provider's list is read again next time (it was refreshed, signed in or out, or removed). */
  forget(provider: string) {
    this.listed.delete(provider);
    this.last.delete(provider);
  }

  private async use(model: { provider: string; id: string }): Promise<Target> {
    if (typeof model?.provider !== "string" || typeof model.id !== "string" || !model.id || model.id.length > 256)
      throw new Error("Give a model as { provider, id }.");
    await this.providers.applySecretKeys();
    const target = await this.target(model.provider);
    if (!target) {
      const name = this.providers.runtime.getProvider(model.provider)?.name ?? model.provider;
      throw new Error(`Connect ${name} with an API key in Settings › Providers & models to use its models.`);
    }
    return target;
  }
  async transcribe(model: { provider: string; id: string }, audio: Audio, signal?: AbortSignal) {
    return transcribe(this.send, await this.use(model), model, audio, signal);
  }
  async speak(model: { provider: string; id: string }, text: string, voice?: string, signal?: AbortSignal) {
    return speak(this.send, await this.use(model), model, text, voice, signal);
  }
  async embed(model: { provider: string; id: string }, texts: string[], signal?: AbortSignal) {
    return embed(this.send, await this.use(model), model, texts, signal);
  }
  async rerank(model: { provider: string; id: string }, query: string, documents: string[], signal?: AbortSignal) {
    return rerank(this.send, await this.use(model), model, query, documents, signal);
  }
}

/** Waits for a shared promise, giving up (for this caller only) when its own signal aborts. */
function whenNotAborted<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

/** `pispark.models` for an extension, or one with no models where PiSpark has no providers. */
export function modelsOf(models: ModelKinds | undefined): PiSpark["models"] {
  const none = () => {
    throw new Error("No providers here.");
  };
  return {
    getAvailableOfType: async (kind, options) => (models ? models.getAvailableOfType(kind, options?.signal) : []),
    transcribe: async (model, audio, options) => (models ? models.transcribe(model, audio, options?.signal) : none()),
    speak: async (model, text, options) => (models ? models.speak(model, text, options?.voice, options?.signal) : none()),
    embed: async (model, texts, options) => (models ? models.embed(model, texts, options?.signal) : none()),
    rerank: async (model, query, documents, options) => (models ? models.rerank(model, query, documents, options?.signal) : none()),
  };
}
