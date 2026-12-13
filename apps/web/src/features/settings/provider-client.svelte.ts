import type { ProviderCatalog, ModelChoice, AuthView, YourModel } from "../../../../server/src/contract/provider-protocol";
import type { ThinkingLevel } from "../../../../server/src/contract/agent-protocol";
import { providerErrorMessages } from "../../../../server/src/contract/provider-protocol";
import { RequestFailed, ResponseTooLarge, requestJson } from "../workspace/transport";
export async function providerRequest<T>(path: string, value?: unknown, token?: string, signal?: AbortSignal): Promise<T> {
  try {
    return await requestJson<T>(
      `/api/providers${path}`,
      {
        method: value === undefined ? "GET" : "POST",
        headers: {
          ...(value === undefined ? {} : { "Content-Type": "application/json" }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: value === undefined ? undefined : JSON.stringify(value),
        ...(signal ? { signal } : {}),
      },
      { limit: 2 * 1024 * 1024, timeout: 20_000 },
    );
  } catch (error) {
    if (error instanceof ResponseTooLarge) throw new Error("Provider catalog exceeds the display limit.");
    if (error instanceof RequestFailed)
      throw new Error(
        providerErrorMessages[error.code ?? ""] ??
          "Provider settings request failed. Reload status before trying again; no successful change is confirmed.",
      );
    throw error;
  }
}
/** How a model selector knows a model: one string for its provider and id. */
export const modelKey = (model: { provider: string; id: string }) => JSON.stringify({ provider: model.provider, id: model.id });
export const sameModel = (a: ModelChoice | null | undefined, b: ModelChoice | null | undefined) =>
  !!a && !!b && a.provider === b.provider && a.id === b.id;

/** One of the person's models as a picker shows it. */
export interface PickableModel extends ModelChoice {
  name: string;
  providerName: string;
  /** It can run now (signed in, still offered). */
  available: boolean;
  /** The thinking levels it takes; just `off` when it doesn't think. */
  levels: ThinkingLevel[];
  /** The level it starts at, when the person keeps one with it. */
  thinking?: ThinkingLevel;
}

export class ProviderClient {
  catalog = $state<ProviderCatalog>({
    providers: [],
    defaultModel: null,
    models: [],
    networkBlocked: false,
  });
  /** A model of the catalogue as a picker shows it; one the catalogue doesn't list shows by its id. */
  pickable(choice: ModelChoice & { thinking?: ThinkingLevel }): PickableModel {
    const provider = this.catalog.providers.find((p) => p.id === choice.provider);
    const model = provider?.models.find((m) => m.id === choice.id);
    return {
      provider: choice.provider,
      id: choice.id,
      name: model?.name ?? choice.id,
      providerName: provider?.name ?? choice.provider,
      available: !!model?.available,
      levels: model?.thinking ?? ["off"],
      ...(choice.thinking ? { thinking: choice.thinking } : {}),
    };
  }
  /** The person's own models, each provider's together (providers in the order first chosen): all a model picker offers. */
  readonly yours = $derived.by(() => {
    const models = (this.catalog.models ?? []).map((m: YourModel) => this.pickable(m));
    const order = [...new Set(models.map((m) => m.provider))];
    return models.sort((a, b) => order.indexOf(a.provider) - order.indexOf(b.provider));
  });
  /** The default model, as a picker shows it. */
  readonly defaultPick = $derived(this.catalog.defaultModel ? this.pickable(this.catalog.defaultModel) : undefined);
  /** Every model that can be chosen now, named the way every selector names it. */
  readonly available = $derived(
    this.catalog.providers.flatMap((p) =>
      p.models.filter((m) => m.available).map((m) => ({ provider: p.id, id: m.id, label: `${m.name} · ${p.name}` })),
    ),
  );
  /** `available` as a selector's options, valued by `modelKey`. */
  readonly modelOptions = $derived(this.available.map((model) => ({ value: modelKey(model), label: model.label })));
  loading = $state(false);
  /** No provider gives a model yet: the first run starts by connecting one. */
  get noProvider(): boolean {
    return !this.loading && !this.catalog.defaultModel && !this.catalog.providers.some((p) => p.models.some((m) => m.available));
  }
  /** Nothing to start a session with: no default model (a provider may be there, with no model chosen). */
  get noModel(): boolean {
    return !this.loading && !this.catalog.defaultModel;
  }
  error = $state("");
  busy = $state(false);
  private generation = 0;
  /** Saved sign-ins the last check found not working; kept until a check says otherwise. */
  private expired = new Set<string>();
  private controller = new AbortController();
  /**
   * Reads the catalog; with `check`, each saved sign-in is tried too (Settings → Providers). With
   * `usable`, each provider lists only the models that can be chosen now, which is all the workspace
   * needs at first (a tenth of the size); Settings reads the whole catalogue.
   */
  async refresh(options: { check?: boolean; usable?: boolean } = {}) {
    const generation = ++this.generation;
    this.loading = true;
    try {
      const query = options.check ? "?check" : options.usable ? "?usable" : "";
      const data = await providerRequest<ProviderCatalog>(query, undefined, undefined, this.controller.signal);
      // What a check found holds even if a newer read overtook it.
      if (options.check) this.expired = new Set(data.providers.filter((p) => p.health === "expired").map((p) => p.id));
      if (generation === this.generation) {
        // A read without the check keeps what the last check found, for sign-ins still saved.
        for (const p of data.providers) if (p.stored && this.expired.has(p.id)) p.health = "expired";
        this.catalog = data;
        this.error = "";
      }
    } catch {
      if (!this.controller.signal.aborted && generation === this.generation)
        this.error = "Provider settings unavailable. Retry loading; existing sessions and drafts are unchanged.";
    } finally {
      if (generation === this.generation) this.loading = false;
    }
  }
  /** Sets the person's models; the server keeps the default one of them. */
  setModels(models: YourModel[]) {
    return this.change("/models", {
      models: models.map((m) => ({ provider: m.provider, id: m.id, ...(m.thinking ? { thinking: m.thinking } : {}) })),
    });
  }
  async change(
    path: "/default" | "/logout" | "/refresh" | "/secret" | "/models",
    value: { model: ModelChoice | null } | { provider: string } | { provider: string; secret: string | null } | { models: YourModel[] },
  ) {
    if (this.busy) return false;
    this.busy = true;
    this.error = "";
    try {
      await providerRequest(path, value, undefined, this.controller.signal);
      await this.refresh();
      return true;
    } catch (error) {
      this.error = error instanceof Error ? error.message : "Provider operation failed.";
      return false;
    } finally {
      this.busy = false;
    }
  }
  dispose() {
    this.generation++;
    this.controller.abort();
  }
}
/** One mounted dialog owns its capability. Never browser storage, global catalog or session broadcasts. */
export class AuthClient {
  view = $state<AuthView>();
  busy = $state(false);
  error = $state("");
  private capability?: { id: string; token: string };
  private disposed = false;
  private expires = 0;
  private lastObserved = 0;
  private timer?: ReturnType<typeof setTimeout>;
  constructor(private readonly changed: () => void) {}
  async start(provider: string, method: "api_key" | "oauth") {
    return this.begin(() => providerRequest<{ id: string; token: string }>("/auth/start", { provider, method }));
  }
  /** Connects one of your own model servers: its steps are a sign-in's. */
  async startServer() {
    return this.begin(() => providerRequest<{ id: string; token: string }>("/servers/connect", {}));
  }
  /**
   * Follows a sign-in another route started (an MCP server's): any sign-in the server runs is
   * observed, answered and cancelled the same way, by its own token.
   */
  async begin(starting: () => Promise<{ id: string; token: string }>) {
    if (this.busy || this.capability) return;
    this.busy = true;
    this.error = "";
    try {
      const capability = await starting();
      this.capability = capability;
      this.expires = Date.now() + 600_000;
      this.lastObserved = Date.now();
      if (this.disposed) {
        this.cancel();
        return;
      }
      await this.poll();
    } catch (error) {
      if (!this.disposed) this.error = error instanceof Error ? error.message : "Sign-in could not start.";
    } finally {
      this.busy = false;
    }
  }
  private async poll() {
    const c = this.capability;
    if (!c || this.disposed) return;
    if (Date.now() >= this.expires || Date.now() - this.lastObserved > 30_000) {
      this.cancel();
      this.view = undefined;
      this.error = "Sign-in expired or disconnected. Reload provider status before starting again; no successful save is confirmed.";
      return;
    }
    try {
      const view = await providerRequest<AuthView>("/auth/observe", { id: c.id }, c.token);
      if (this.disposed) return;
      this.view = view;
      this.error = "";
      this.lastObserved = Date.now();
      if (view.state !== "pending") {
        this.capability = undefined;
        this.changed();
        return;
      }
    } catch {
      if (!this.disposed)
        this.error =
          "Sign-in connection interrupted. Reconnecting for up to30 seconds; the host cancels abandoned sign-in. No successful save is confirmed.";
    }
    if (!this.disposed) this.timer = setTimeout(() => void this.poll(), 1000);
  }
  async respond(prompt: string, value: string) {
    const c = this.capability;
    if (!c || this.busy) return;
    this.busy = true;
    try {
      await providerRequest("/auth/respond", { id: c.id, prompt, value }, c.token);
      if (this.view?.prompt?.id === prompt) this.view.prompt = undefined;
    } catch (error) {
      this.error = error instanceof Error ? error.message : "Prompt response was not accepted.";
    } finally {
      this.busy = false;
    }
  }
  private cancel() {
    const c = this.capability;
    this.capability = undefined;
    if (c) void providerRequest("/auth/cancel", { id: c.id }, c.token).catch(() => {});
  }
  dispose() {
    this.disposed = true;
    clearTimeout(this.timer);
    this.cancel();
    this.view = undefined;
  }
}
