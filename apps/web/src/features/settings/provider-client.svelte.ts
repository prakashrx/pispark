import type { ProviderCatalog, ModelChoice, AuthView } from "../../../../server/src/contract/provider-protocol";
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

export class ProviderClient {
  catalog = $state<ProviderCatalog>({
    providers: [],
    defaultModel: null,
    networkBlocked: false,
  });
  /** Every model that can be chosen now, named the way every selector names it. */
  readonly available = $derived(
    this.catalog.providers.flatMap((p) =>
      p.models.filter((m) => m.available).map((m) => ({ provider: p.id, id: m.id, label: `${m.name} · ${p.name}` })),
    ),
  );
  /** `available` as a selector's options, valued by `modelKey`. */
  readonly modelOptions = $derived(this.available.map((model) => ({ value: modelKey(model), label: model.label })));
  loading = $state(false);
  /** Nothing to start a session with yet: no default and no available model (a truthful first run). */
  get noModel(): boolean {
    return !this.loading && !this.catalog.defaultModel && !this.catalog.providers.some((p) => p.models.some((m) => m.available));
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
  async change(
    path: "/default" | "/logout" | "/refresh" | "/secret",
    value: { model: ModelChoice | null } | { provider: string } | { provider: string; secret: string | null },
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
