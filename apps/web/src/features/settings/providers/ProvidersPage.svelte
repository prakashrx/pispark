<script lang="ts">
  /**
   * Settings → Providers & models (set 6): the model new sessions use, and your providers. A
   * provider opens in a dialog (sign in again, its models, Disconnect); + adds one (set 7: choose,
   * then Pi's own sign-in steps).
   */
  import { onMount } from "svelte";
  import { modelKey, sameModel } from "../provider-client.svelte";
  import ProviderModels from "./ProviderModels.svelte";
  import { THINKING_WORDS } from "../../workspace/session-presentation";
  import type { ThinkingLevel } from "../../../../../server/src/contract/agent-protocol";
  import type { YourModel } from "../../../../../server/src/contract/provider-protocol";
  import Button from "../../../lib/ui/Button.svelte";
  import Card from "../../../lib/ui/Card.svelte";
  import CardRow from "../../../lib/ui/CardRow.svelte";
  import Icon from "../../../lib/ui/Icon.svelte";
  import Input from "../../../lib/ui/Input.svelte";
  import Modal from "../../../lib/ui/Modal.svelte";
  import Selector from "../../../lib/ui/Selector.svelte";
  import ProviderPanel from "./ProviderPanel.svelte";
  import ServiceMark from "../../sign-in/ServiceMark.svelte";
  import { offerOf } from "../../sign-in/services";
  import { useSessions } from "../../workspace/session-client.svelte";
  import { providerErrorMessages } from "../../../../../server/src/contract/provider-protocol";
  import type { ProviderInfo } from "./types";

  const client = useSessions().providers;
  // Opening Providers tries each saved sign-in, so one that no longer works says so (set 6/2).
  onMount(() => void client.refresh({ check: true }));
  let notice = $state("");
  /** The provider open in its dialog. */
  let open = $state<string>();
  /** Adding a provider: choosing one (true), or signing in to the chosen one. */
  let adding = $state<true | string>();
  let query = $state("");

  const providers = $derived(client.catalog.providers);
  const yours = $derived(providers.filter((p) => p.configured || p.secret));
  const others = $derived(
    providers.filter((p) => !p.configured && !p.secret && (p.name + " " + p.id).toLowerCase().includes(query.trim().toLowerCase())),
  );
  /** Choosing models from the providers set up (Your models, +). */
  let choosing = $state(false);
  function setThinking(model: YourModel, level: ThinkingLevel) {
    void client.setModels(
      client.catalog.models.map((m) =>
        sameModel(m, model) ? { provider: m.provider, id: m.id, ...(level !== "off" ? { thinking: level } : {}) } : m,
      ),
    );
  }
  const opened = $derived(providers.find((p) => p.id === open));
  const chosen = $derived(typeof adding === "string" ? providers.find((p) => p.id === adding) : undefined);

  const available = (provider: ProviderInfo) => provider.models.filter((m) => m.available).length;
  const summary = (provider: ProviderInfo) =>
    provider.source === "secret"
      ? `Key from Secrets · ${available(provider)} models`
      : provider.stored
        ? `${available(provider)} models`
        : provider.configured
          ? `Set up on the host · ${available(provider)} models`
          : "Not set up";

  async function setDefault(model: { provider: string; id: string }) {
    if (await client.change("/default", { model: { provider: model.provider, id: model.id } }))
      notice = "Default saved. Used for new sessions; existing sessions keep their model.";
  }
  async function disconnect(provider: string) {
    const done = await client.change("/logout", { provider });
    if (done) notice = "Saved sign-in removed.";
    return !!done;
  }
  function closeAdding() {
    adding = undefined;
    query = "";
  }
</script>

{#snippet panel(provider: ProviderInfo)}
  <ProviderPanel
    {provider}
    busy={client.busy}
    onrefreshstatus={() => void client.refresh({ check: true })}
    onrefreshmodels={() => void client.change("/refresh", { provider: provider.id })}
    ondisconnect={() => disconnect(provider.id)}
    onsecret={(secret) => void client.change("/secret", { provider: provider.id, secret: secret ?? null })}
    ondone={() => {
      open = undefined;
      closeAdding();
    }}
  />
{/snippet}

{#if client.catalog.networkBlocked || (client.error && !open && !adding) || notice}
  <div class="notes">
    {#if client.catalog.networkBlocked}<p class="inline-note" data-tone="warning" role="status">
        {providerErrorMessages["network-blocked"]}
      </p>{/if}
    {#if client.error && !open && !adding}<div class="error">
        <p class="inline-note flex-1" data-tone="danger" role="alert">{client.error}</p>
        <Button variant="ghost" unavailable={client.loading ? "Loading catalog" : undefined} onclick={() => void client.refresh()}>
          Reload status
        </Button>
      </div>{/if}
    {#if notice}<p class="inline-note" data-tone="success" role="status">{notice}</p>{/if}
  </div>
{/if}

<Card title="Your models" count={String(client.yours.length)} wide>
  {#snippet action()}
    {#if yours.length}<button type="button" class="icon" aria-label="Add models" title="Add models" onclick={() => (choosing = true)}>
        <Icon name="plus" class="h-4 w-4" />
      </button>{/if}
  {/snippet}
  {#each client.yours as model, index (modelKey(model))}
    {#if model.providerName !== client.yours[index - 1]?.providerName}<p class="group">
        {model.providerName}{#if providers.find((p) => p.id === model.provider)?.health === "expired"}<span class="expired">
            · ! Sign in again to use these
          </span>{/if}
      </p>{/if}
    <div class="model">
      <span class="name model-name" class:muted={!model.available}>{model.name}</span>
      {#if !model.available}<span class="expired small">! Not available</span>{/if}
      <span class="grow"></span>
      {#if model.levels.some((l) => l !== "off")}<Selector
          label={`${model.name} starts thinking at`}
          class="level"
          options={model.levels.map((l) => ({ value: l, label: l === "off" ? "Thinking off" : `${THINKING_WORDS[l] ?? l} thinking` }))}
          bind:value={
            () => model.thinking ?? (model.levels.includes("off") ? "off" : model.levels[0]!),
            (level) => void setThinking(model, level as ThinkingLevel)
          }
          disabled={client.busy}
        />{/if}
      {#if sameModel(client.catalog.defaultModel, model)}<span class="default small">Default</span>
      {:else}<button type="button" class="make small" disabled={client.busy} onclick={() => void setDefault(model)}>
          Make default
        </button>{/if}
      <button
        type="button"
        class="icon"
        aria-label={`Remove ${model.name} from your models`}
        title="Remove from your models"
        disabled={client.busy}
        onclick={() => void client.setModels(client.catalog.models.filter((m) => !sameModel(m, model)))}
      >
        <Icon name="close" class="h-3.5 w-3.5" />
      </button>
    </div>
  {:else}
    <CardRow>
      <div>
        <p class="muted">{yours.length ? "None chosen yet." : "Add a provider first, then choose its models."}</p>
        {#if yours.length}<Button class="mt-2" size="compact" variant="primary" onclick={() => (choosing = true)}>
            Choose models
          </Button>{/if}
      </div>
    </CardRow>
  {/each}
  <CardRow>
    <p class="muted small">Only these appear when you choose a model. New sessions use the default; existing sessions keep theirs.</p>
  </CardRow>
</Card>

<Card title="Your providers" count={String(yours.length)}>
  {#snippet action()}
    <button type="button" class="icon" aria-label="Add a provider" title="Add a provider" onclick={() => (adding = true)}>
      <Icon name="plus" class="h-4 w-4" />
    </button>
  {/snippet}
  {#each yours as provider (provider.id)}
    <button type="button" class="provider" onclick={() => (open = provider.id)}>
      <ServiceMark id={provider.id} name={provider.name} />
      <span class="name">{provider.name}</span>
      {#if provider.secretMissing}<span class="expired small">! {provider.secret} is missing</span>
      {:else if provider.health === "expired"}<span class="expired small">! Sign-in expired</span>
      {:else}<span class="muted small">✓ {summary(provider)}</span>{/if}
      <span class="grow"></span>
      <Icon name="chevronRight" class="h-4 w-4 text-muted-foreground" />
    </button>
  {:else}
    <CardRow>
      <p class="muted">
        {client.loading
          ? "Loading…"
          : providers.length
            ? "None yet. Add one to sign in and use its models."
            : "No provider catalog loaded. Reload status to try again."}
      </p>
    </CardRow>
  {/each}
</Card>
<p class="sr-only" role="status">{client.loading ? "Loading provider catalog…" : `${yours.length} providers set up`}</p>

{#if opened}
  <Modal label={opened.name} title={opened.name} size="wide" onclose={() => (open = undefined)}>
    {@render panel(opened)}
  </Modal>
{/if}

{#if choosing}
  <Modal label="Add models" title="Add models" size="wide" onclose={() => (choosing = false)}>
    <ProviderModels providers={yours} />
  </Modal>
{/if}

{#if adding}
  <Modal label="Add a provider" title="Add a provider" size="wide" onclose={closeAdding}>
    {#if chosen}
      <button type="button" class="back" onclick={() => (adding = true)}><Icon name="back" class="h-4 w-4" />All providers</button>
      {@render panel(chosen)}
    {:else}
      <div class="search">
        <div class="flex-1"><Input label="Search providers" bind:value={query} placeholder={`Search ${others.length} providers…`} /></div>
        <Button variant="ghost" unavailable={client.loading ? "Loading catalog" : undefined} onclick={() => void client.refresh()}>
          Reload status
        </Button>
      </div>
      <ul class="choices" aria-label="Providers">
        {#each others as provider (provider.id)}<li>
            <button type="button" class="provider" onclick={() => (adding = provider.id)}>
              <ServiceMark id={provider.id} name={provider.name} />
              <span class="min-w-0 flex-1">
                <span class="name block">{provider.name}</span>
                <span class="muted small block truncate">{offerOf(provider.id, provider.methods)}</span>
              </span>
              <Icon name="chevronRight" class="h-4 w-4 text-muted-foreground" />
            </button>
          </li>{:else}<li class="muted p-3">No matching providers.</li>{/each}
      </ul>
    {/if}
  </Modal>
{/if}

<style>
  .notes {
    grid-column: 1 / -1;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .error {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  /* With its "!" mark, so it never rests on colour alone. */
  .expired {
    font-weight: 600;
    color: var(--warning-foreground, var(--foreground));
  }
  .muted {
    color: var(--muted-foreground);
  }
  .small {
    font-size: var(--text-xs);
  }
  .provider {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    width: 100%;
    min-height: 2.75rem;
    padding: 0.5rem 0.75rem 0.5rem 1rem;
    text-align: left;
    font-size: var(--text-sm);
  }
  .provider:hover {
    background: var(--accent);
  }
  .name {
    font-weight: 500;
  }
  .grow {
    flex: 1;
  }
  .icon {
    display: grid;
    place-items: center;
    width: 2rem;
    height: 2rem;
    border-radius: var(--radius-sm);
    color: var(--muted-foreground);
  }
  .icon:hover {
    background: var(--accent);
    color: var(--foreground);
  }
  .choices {
    max-height: 50dvh;
    overflow-y: auto;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
  }
  .choices li + li {
    border-top: 1px solid var(--border);
  }
  .back {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    font-size: var(--text-sm);
    color: var(--muted-foreground);
  }
  .search {
    display: flex;
    align-items: flex-end;
    gap: 0.5rem;
  }
  .group {
    padding: 0.625rem 1rem 0.125rem;
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--muted-foreground);
  }
  .model {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 2.75rem;
    padding: 0.25rem 0.5rem 0.25rem 1rem;
    font-size: var(--text-sm);
  }
  .model + .model {
    border-top: 1px solid var(--border);
  }
  .model-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .model :global(.level) {
    --selector-weight: 400;
    color: var(--muted-foreground);
    font-size: var(--text-xs);
  }
  .default {
    min-width: 5.5rem;
    text-align: right;
    font-weight: 600;
  }
  .make {
    min-width: 5.5rem;
    text-align: right;
    color: var(--interactive-text);
  }
  .make:hover {
    text-decoration: underline;
  }
  /* On a phone the name has its own line; the thinking level and the default go under it. */
  @media (max-width: 599.98px) {
    .model {
      flex-wrap: wrap;
      row-gap: 0;
      padding-block: 0.5rem;
    }
    .model-name {
      flex-basis: calc(100% - 3rem);
    }
    .model .grow {
      display: none;
    }
    .model :global(.level) {
      margin-left: -0.5rem;
      margin-right: auto;
    }
  }
  /* "Make default" waits for the pointer, so the list reads as models, not actions. */
  @media (hover: hover) {
    .model .make {
      opacity: 0;
    }
    .model:hover .make,
    .model .make:focus-visible {
      opacity: 1;
    }
  }
</style>
