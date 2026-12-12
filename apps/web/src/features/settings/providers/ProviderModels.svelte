<script lang="ts">
  /**
   * Choose your models: a provider's catalogue with a tick per model. What is ticked is all the
   * model pickers ever offer. With no default yet, the first one ticked becomes it; "Make default"
   * moves it. Shown when a provider is connected, in its dialog, and from Your models (+).
   */
  import Input from "../../../lib/ui/Input.svelte";
  import Button from "../../../lib/ui/Button.svelte";
  import { sameModel } from "../provider-client.svelte";
  import { useSessions } from "../../workspace/session-client.svelte";
  import { tokensShort } from "../../workspace/session-presentation";
  import type { ProviderInfo } from "./types";
  let {
    providers,
    onrefresh,
  }: {
    /** One provider, or several (each under its name). */
    providers: ProviderInfo[];
    /** Refreshes one provider's catalogue (shown only for one provider). */
    onrefresh?: () => void;
  } = $props();
  const client = useSessions().providers;
  let query = $state("");
  const total = $derived(providers.reduce((sum, p) => sum + p.models.length, 0));
  const groups = $derived(
    providers.map((p) => ({
      provider: p,
      models: p.models.filter((m) => (m.name + " " + m.id).toLowerCase().includes(query.trim().toLowerCase())),
    })),
  );
  const mine = (provider: string, id: string) => client.catalog.models.some((m) => sameModel(m, { provider, id }));
  const isDefault = (provider: string, id: string) => sameModel(client.catalog.defaultModel, { provider, id });
  function toggle(provider: string, id: string) {
    const next = mine(provider, id)
      ? client.catalog.models.filter((m) => !sameModel(m, { provider, id }))
      : [...client.catalog.models, { provider, id }];
    void client.setModels(next);
  }
</script>

<section class="pick" aria-label="Choose your models">
  {#if total > 8}<Input label="Search models" placeholder={`Search ${total} models…`} bind:value={query} />{/if}
  {#if client.error}<p class="inline-note" data-tone="danger" role="alert">{client.error}</p>{/if}
  <div class="list">
    {#each groups as group (group.provider.id)}
      {#if providers.length > 1 && group.models.length}<p class="group">{group.provider.name}</p>{/if}
      {#each group.models as model (model.id)}
        {@const on = mine(group.provider.id, model.id)}
        <div class="line" class:off={!model.available}>
          <label class="tick">
            <input
              type="checkbox"
              checked={on}
              disabled={client.busy || (!model.available && !on)}
              onchange={() => toggle(group.provider.id, model.id)}
            />
            <span class="name">{model.name}</span>
            <span class="meta">
              {[
                model.contextWindow ? tokensShort(model.contextWindow) : "",
                model.reasoning ? "thinks" : "",
                model.available ? "" : "not available",
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </label>
          {#if isDefault(group.provider.id, model.id)}<span class="default">Default</span>
          {:else if on}<button
              type="button"
              class="make"
              disabled={client.busy}
              onclick={() => void client.change("/default", { model: { provider: group.provider.id, id: model.id } })}
            >
              Make default
            </button>{/if}
        </div>
      {/each}
    {/each}
    {#if !groups.some((g) => g.models.length)}<p class="empty">
        {total ? "No model matches." : "No models supplied. Refreshing the catalogue may add some."}
      </p>{/if}
  </div>
  <div class="foot">
    <p class="hint">Only the models you tick appear when you choose one.</p>
    {#if onrefresh}<Button size="compact" variant="ghost" unavailable={client.busy ? "Working…" : undefined} onclick={onrefresh}>
        Refresh catalogue
      </Button>{/if}
  </div>
</section>

<style>
  .pick {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .list {
    max-height: min(26rem, 55dvh);
    overflow-y: auto;
  }
  /* On a phone the dialog is the whole screen: the list takes the height that is left, or (under a
     provider's sign-in) grows and the dialog scrolls, never a short box inside it. */
  @media (max-width: 599.98px) {
    .pick {
      flex: 1;
      min-height: 0;
    }
    .list {
      flex: 1;
      min-height: 0;
      max-height: none;
    }
  }
  .group {
    padding: 0.75rem 0 0.25rem;
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--muted-foreground);
  }
  .line {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 2.75rem;
    border-bottom: 1px solid var(--border);
  }
  .line.off .name {
    color: var(--muted-foreground);
  }
  .tick {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 0.75rem;
    cursor: pointer;
    font-size: var(--text-sm);
  }
  .tick input {
    width: 1rem;
    height: 1rem;
    flex: none;
    accent-color: var(--interactive);
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta {
    margin-left: auto;
    flex: none;
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .default,
  .make {
    flex: none;
    min-width: 5.75rem;
    text-align: right;
    font-size: var(--text-xs);
  }
  .default {
    font-weight: 600;
  }
  .make {
    color: var(--interactive-text);
  }
  .make:hover {
    text-decoration: underline;
  }
  .empty {
    padding: 1rem 0;
    font-size: var(--text-sm);
    color: var(--muted-foreground);
  }
  .foot {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .hint {
    flex: 1;
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
</style>
