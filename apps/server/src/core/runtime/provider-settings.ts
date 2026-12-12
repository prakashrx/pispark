import { isAbsolute } from "node:path";
import { CredentialSynchronizationError, readStoredCredential, type ModelRuntime } from "@earendil-works/pi-coding-agent";
import type { ModelChoice, Offer, ProviderCatalog, ProviderInfo } from "../../contract/provider-protocol.js";
import { kindsOf } from "./model-kinds.js";
import type { RuntimeConfiguration } from "./configuration.js";
import { getSupportedThinkingLevels, type Provider } from "@earendil-works/pi-ai";
import type { ThinkingLevel } from "../../contract/agent-protocol.js";
import { nativeModelRuntime, requireHealthyModels, requireSupportedTransport } from "./native-model-runtime.js";
import { ModelDefaults, SecretKeys, providerStores, type YourModel } from "./provider-storage.js";
import { Secrets } from "../secrets/secrets.js";
import { ProviderError } from "./provider-errors.js";
import { RuntimeError } from "./errors.js";
import { homePaths } from "../home.js";

const text = (value: string, max = 256) => value.slice(0, max);
/** What a provider's models do: Pi's kinds it has models of, then those PiSpark provides for it. */
function offersOf(runtime: ModelRuntime, provider: string): Offer[] {
  const pi = new Set(runtime.getAllModels(provider).map((m) => m.type ?? "chat"));
  return [...(["chat", "image", "classifier"] as const).filter((kind) => pi.has(kind)), ...kindsOf(provider)];
}
/** Separate settings ownership. Session instances share only the deliberate native locked credential store. */
export class ProviderSettings {
  private busy = new Set<string>();
  private writingDefault = false;
  private closed = false;
  private controller = new AbortController();
  private claims = new Set<Promise<void>>();
  private closing?: Promise<void>;
  private refreshFailed = false;
  private refreshing = false;
  constructor(
    readonly runtime: ModelRuntime,
    readonly authPath: string,
    readonly defaults: ModelDefaults,
    readonly allowed: (id: string) => boolean,
    private release: () => void,
    readonly networkBlocked: boolean,
    readonly deviceId: string,
    private readonly modelsPath: string | null = null,
    private readonly modelsStorePath?: string,
    private readonly nativeProviders: (() => Provider)[] = [],
    readonly keys?: SecretKeys,
    private readonly secrets?: Secrets,
  ) {}
  /** The API keys chosen from Secrets, by provider, read now: a replaced secret is used at once. */
  private secretKeys(only?: string): Record<string, string> {
    const keys: Record<string, string> = {};
    for (const [provider, name] of Object.entries(this.keys?.value ?? {})) {
      if (only && provider !== only) continue;
      const value = this.secrets?.field(name);
      if (value) keys[provider] = value;
    }
    return keys;
  }
  /** Gives a model runtime the keys chosen from Secrets, as Pi's in-memory runtime keys (never written to auth.json). */
  async applySecretKeys(runtime: ModelRuntime = this.runtime, keys = this.secretKeys()) {
    for (const provider of Object.keys(this.keys?.value ?? {})) {
      if (!runtime.getProvider(provider)) continue;
      const key = keys[provider];
      if (key) await runtime.setRuntimeApiKey(provider, key);
      else await runtime.removeRuntimeApiKey(provider);
    }
  }
  /** Chooses (or with null, stops using) a secret for a provider's API key. */
  async setSecretKey(provider: string, secret: string | null) {
    this.require(provider);
    if (!this.runtime.getProvider(provider)!.auth.apiKey || !this.keys) throw new ProviderError("auth-invalid");
    if (secret !== null && !/^[A-Z][A-Z0-9_]{0,63}$/.test(secret)) throw new ProviderError("auth-invalid");
    const release = this.claim(provider);
    try {
      const next = { ...this.keys.value };
      if (secret) next[provider] = secret;
      else delete next[provider];
      await this.keys.save(next);
      if (!secret) await this.runtime.removeRuntimeApiKey(provider);
      await this.applySecretKeys();
    } finally {
      release();
    }
  }
  static async create(configuration: RuntimeConfiguration) {
    requireSupportedTransport();
    const root = homePaths(configuration.home).providers;
    if (!isAbsolute(root)) throw new ProviderError("provider-storage");
    // One server per data root is enforced by the home lock.
    const release = () => {};
    try {
      const stores = await providerStores(root);
      const defaults = new ModelDefaults(root);
      await defaults.load();
      const keys = new SecretKeys(root);
      await keys.load();
      const allowed = () => true;
      const runtime = await nativeModelRuntime({
        ...stores,
        modelsPath: configuration.providerSettings?.modelsPath ?? null,
      });
      for (const factory of configuration.providerSettings?.providers ?? []) runtime.registerNativeProvider(factory());
      const result = await runtime.refresh({
        allowNetwork: false,
        signal: AbortSignal.timeout(10_000),
      });
      requireHealthyModels(runtime);
      if (result.aborted || result.errors.size) throw new ProviderError("provider-configuration");
      return new ProviderSettings(
        runtime,
        stores.authPath,
        defaults,
        allowed,
        release,
        !allowed(),
        stores.deviceId,
        configuration.providerSettings?.modelsPath ?? null,
        stores.modelsStorePath,
        configuration.providerSettings?.providers,
        keys,
        new Secrets(homePaths(configuration.home).secrets),
      );
    } catch (error) {
      release();
      throw error instanceof ProviderError || error instanceof RuntimeError ? error : new ProviderError("provider-failed");
    }
  }
  require(id: string) {
    if (this.closed) throw new ProviderError("provider-busy");
    this.healthy();
    if (!this.runtime.getProvider(id)) throw new ProviderError("provider-unavailable");
    if (!this.allowed(id)) throw new ProviderError("network-blocked");
  }
  claim(id: string): () => void {
    if (this.closed || this.busy.has(id) || this.busy.size >= 8) throw new ProviderError("provider-busy");
    this.busy.add(id);
    let finish!: () => void;
    const done = new Promise<void>((resolve) => {
      finish = resolve;
    });
    this.claims.add(done);
    return () => {
      this.busy.delete(id);
      this.claims.delete(done);
      finish();
    };
  }
  private healthy() {
    if (this.closed || this.refreshing) throw new ProviderError("provider-busy");
    if (this.refreshFailed) throw new ProviderError("provider-configuration");
    requireHealthyModels(this.runtime);
  }
  /** Whether a provider's API-key sign-in asks for the key and nothing else, per provider. */
  private readonly keyOnlyCache = new Map<string, Promise<boolean>>();
  /**
   * Whether a provider's API-key sign-in is just its key, so the key can come from Secrets: Pi's own
   * sign-in is run once against a stand-in that answers the first question, a key, and refuses any
   * other (an account, a region). Nothing is sent or saved; the answer is kept for the process.
   */
  private keyOnly(provider: { id: string; auth: { apiKey?: { login?: (interaction: never) => Promise<unknown> } } }): Promise<boolean> {
    const login = provider.auth.apiKey?.login;
    if (!login) return Promise.resolve(false);
    let found = this.keyOnlyCache.get(provider.id);
    if (!found) {
      const probe = "pispark-probe-not-a-key";
      let asked = 0;
      const stop = new AbortController();
      const interaction = {
        signal: AbortSignal.any([stop.signal, AbortSignal.timeout(2000)]),
        notify: () => {},
        prompt: async (question: { type?: string }) => {
          asked += 1;
          if (asked > 1 || question.type !== "secret") {
            stop.abort();
            throw new Error("more than a key");
          }
          return probe;
        },
      };
      found = (login(interaction as never) as Promise<{ type?: string; key?: string } | undefined>)
        .then((result) => asked === 1 && result?.type === "api_key" && result.key === probe)
        .catch(() => false);
      this.keyOnlyCache.set(provider.id, found);
    }
    return found;
  }
  private signal(milliseconds: number) {
    return AbortSignal.any([this.controller.signal, AbortSignal.timeout(milliseconds)]);
  }
  /**
   * Providers and models as the browser may see them. With `check`, each saved sign-in is tried with
   * Pi's own check (an OAuth sign-in refreshes): one that no longer works says so.
   */
  async catalog(options: { check?: boolean } = {}): Promise<ProviderCatalog> {
    this.healthy();
    const fromSecrets = this.secretKeys();
    await this.applySecretKeys(this.runtime, fromSecrets);
    // Pi lists a runtime key as a credential too; a key from Secrets is not one PiSpark stored.
    const stored = new Set(
      (await this.runtime.listCredentials({ signal: this.signal(5000) }))
        .map((c) => c.providerId)
        .filter((provider) => !fromSecrets[provider] || readStoredCredential(provider, this.authPath) !== undefined),
    );
    const available = new Set(this.runtime.getAvailableSnapshot().map((m) => JSON.stringify([m.provider, m.id])));
    const all = this.runtime.getProviders().slice(0, 128);
    const keyOnly = new Map(await Promise.all(all.map(async (p) => [p.id, await this.keyOnly(p)] as const)));
    const providers: ProviderInfo[] = all.map((p) => {
      const status = this.runtime.getProviderAuthStatus(p.id);
      return {
        id: text(p.id, 128),
        name: text(p.name),
        methods: [
          ...(p.auth.apiKey
            ? [
                {
                  type: "api_key" as const,
                  label: text(p.auth.apiKey.name),
                  interactive: !!p.auth.apiKey.login,
                  ...(keyOnly.get(p.id) ? { keyOnly: true as const } : {}),
                },
              ]
            : []),
          ...(p.auth.oauth
            ? [
                {
                  type: "oauth" as const,
                  label: text(p.auth.oauth.loginLabel ?? p.auth.oauth.name),
                  interactive: true,
                },
              ]
            : []),
        ],
        offers: offersOf(this.runtime, p.id),
        configured: stored.has(p.id) || status.configured,
        stored: stored.has(p.id),
        source: stored.has(p.id) ? "stored" : fromSecrets[p.id] ? "secret" : status.configured ? "host" : "none",
        ...(this.keys?.value[p.id] ? { secret: this.keys.value[p.id] } : {}),
        ...(this.keys?.value[p.id] && !fromSecrets[p.id] ? { secretMissing: true as const } : {}),
        models: this.runtime
          .getModels(p.id)
          .slice(0, 4096)
          .map((m) => ({
            id: text(m.id),
            name: text(m.name),
            input: m.input.filter((i) => i === "text" || i === "image"),
            reasoning: m.reasoning === true,
            contextWindow: Number.isFinite(m.contextWindow) ? m.contextWindow : 0,
            available: this.allowed(p.id) && available.has(JSON.stringify([p.id, m.id])),
            thinking: getSupportedThinkingLevels(m) as ThinkingLevel[],
          })),
      };
    });
    if (options.check) {
      const checked = await Promise.all(
        providers.map(async (p) => {
          if (!p.stored) return false;
          try {
            return !(await this.runtime.checkAuth(p.id, { signal: this.signal(10_000) }));
          } catch {
            return true;
          }
        }),
      );
      providers.forEach((p, index) => {
        if (checked[index]) p.health = "expired";
      });
    }
    return {
      providers,
      defaultModel: this.defaults.value,
      models: this.defaults.models.map((m) => ({ ...m })),
      networkBlocked: this.networkBlocked,
    };
  }
  /**
   * A model a session can run. Without a choice, the default: none, or one that can't be used, is
   * said as such rather than swapped for another.
   */
  async select(choice: ModelChoice | null | undefined, unavailable = choice ? "provider-unavailable" : "default-unavailable") {
    const selected = choice ?? this.defaults.value;
    if (!selected) throw new ProviderError("no-default-model");
    try {
      return await this.usable(selected);
    } catch (error) {
      if (error instanceof ProviderError && error.code === "provider-unavailable") throw new ProviderError(unavailable);
      throw error;
    }
  }
  /** The thinking level the person keeps with one of their models, if any. */
  thinkingOf(choice: ModelChoice): ThinkingLevel | undefined {
    return this.defaults.models.find((m) => m.provider === choice.provider && m.id === choice.id)?.thinking;
  }
  /** Pi's `enabledModels` for a session: the person's models. */
  get enabledModels(): string[] {
    return this.defaults.patterns;
  }
  private async usable(selected: ModelChoice) {
    this.require(selected.provider);
    await this.applySecretKeys();
    const model = this.runtime.getModel(selected.provider, selected.id);
    if (
      !model ||
      !(
        await this.runtime.getAvailable(selected.provider, {
          signal: this.signal(10_000),
        })
      ).some((m) => m.id === selected.id)
    )
      throw new ProviderError("provider-unavailable");
    this.healthy();
    return {
      choice: { ...selected },
      model: structuredClone(model),
      /** The thinking level the person keeps with this model, where a session starts unless told otherwise. */
      thinking: this.thinkingOf(selected),
      /** The chosen provider's key from Secrets, if one is chosen: given to the session's runtime in memory. */
      runtimeKeys: this.secretKeys(selected.provider),
      runtimeOptions: {
        authPath: this.authPath,
        modelsPath: this.modelsPath,
        modelsStorePath: this.modelsStorePath,
      },
      nativeProviders: this.nativeProviders,
    };
  }
  async setDefault(choice: ModelChoice | null) {
    if (this.writingDefault || this.closed) throw new ProviderError("provider-busy");
    const finishDefault = this.claim("<default>");
    this.writingDefault = true;
    let release: (() => void) | undefined;
    try {
      if (choice) {
        release = this.claim(choice.provider);
        await this.select(choice);
      }
      await this.defaults.save(choice);
    } finally {
      release?.();
      this.writingDefault = false;
      finishDefault();
    }
  }
  /** Sets the person's models; each must exist in the catalogue. The default stays one of them. */
  async setModels(models: YourModel[]) {
    if (this.writingDefault || this.closed) throw new ProviderError("provider-busy");
    for (const m of models) if (!this.runtime.getModel(m.provider, m.id)) throw new ProviderError("provider-unavailable");
    const finish = this.claim("<default>");
    this.writingDefault = true;
    try {
      await this.defaults.saveModels(models);
    } finally {
      this.writingDefault = false;
      finish();
    }
  }
  async refresh(id: string) {
    // Refresh is also the recovery path after a failed configuration/catalog load.
    if (!this.runtime.getProvider(id)) throw new ProviderError("provider-unavailable");
    if (!this.allowed(id)) throw new ProviderError("network-blocked");
    if (this.refreshing) throw new ProviderError("provider-busy");
    const release = this.claim(id);
    this.refreshing = true;
    this.refreshFailed = true;
    try {
      await nativeModelRuntime({
        authPath: this.authPath,
        modelsPath: this.modelsPath,
        modelsStorePath: this.modelsStorePath,
      });
      const result = await this.runtime.refresh({
        allowNetwork: true,
        providers: [id],
      });
      requireHealthyModels(this.runtime);
      if (result.aborted || result.errors.size) throw new ProviderError("provider-configuration");
      this.refreshFailed = false;
    } catch {
      throw new ProviderError("provider-configuration");
    } finally {
      this.refreshing = false;
      release();
    }
  }
  async logout(id: string) {
    if (!this.runtime.getProvider(id)) throw new ProviderError("provider-unavailable");
    // Native removal changes only the stored credential, not ambient host configuration.
    const release = this.claim(id);
    try {
      await this.runtime.logout(id);
    } catch (error) {
      if (error instanceof CredentialSynchronizationError) throw new ProviderError("removed-sync-failed");
      throw error;
    } finally {
      release();
    }
  }
  stopAdmission() {
    this.closed = true;
    this.controller.abort();
  }
  close(): Promise<void> {
    this.stopAdmission();
    return (this.closing ??= (async () => {
      // Cooperative cancellation: keep ownership until native writes actually settle.
      await Promise.all(this.claims);
      this.release();
    })());
  }
}
