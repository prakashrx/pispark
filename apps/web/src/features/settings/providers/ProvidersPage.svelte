<script lang="ts">
  /**
   * Settings → Providers & models: your chat models (the default among them) and the providers
   * you're connected to, as flat rows with each provider's logo. A provider opens in a dialog
   * (sign in again, its models, Disconnect); Connect adds one (choose, then Pi's own sign-in steps).
   */
  import { onMount } from "svelte";
  import { modelKey, sameModel } from "../provider-client.svelte";
  import ProviderModels from "./ProviderModels.svelte";
  import { THINKING_WORDS } from "../../workspace/session-presentation";
  import type { ThinkingLevel } from "../../../../../server/src/contract/agent-protocol";
  import type { YourModel } from "../../../../../server/src/contract/provider-protocol";
  import Button from "../../../lib/ui/Button.svelte";
  import Card from "../../../lib/ui/Card.svelte";
  import Icon from "../../../lib/ui/Icon.svelte";
  import Input from "../../../lib/ui/Input.svelte";
  import Line from "../../../lib/ui/Line.svelte";
  import Modal from "../../../lib/ui/Modal.svelte";
  import Selector from "../../../lib/ui/Selector.svelte";
  import ProviderPanel from "./ProviderPanel.svelte";
  import ServiceMark from "../../sign-in/ServiceMark.svelte";
  import { offerOf } from "../../sign-in/services";
  import { useSessions } from "../../workspace/session-client.svelte";
  import { providerErrorMessages, SERVER_PREFIX } from "../../../../../server/src/contract/provider-protocol";
  import { AuthClient } from "../provider-client.svelte";
  import SignIn from "../../sign-in/SignIn.svelte";
  import { theComputer } from "../../../lib/where";
  import { offersIn, type ProviderInfo } from "./types";

  const client = useSessions().providers;
  // Opening Providers tries each saved sign-in, so one that no longer works says so (set 6/2).
  onMount(() => void client.refresh({ check: true }));
  let notice = $state("");
  /** The provider open in its dialog. */
  let open = $state<string>();
  /** Adding a provider: choosing one (true), or signing in to the chosen one (`SERVER_PREFIX`: a server of your own). */
  let adding = $state<true | string>();
  let query = $state("");
  /** Words that find "Your own server" in the list. */
  const SERVER_WORDS = "your own server local self-hosted ollama lm studio vllm llama.cpp litellm gateway openai format sglang";
  const showServer = $derived(!query.trim() || SERVER_WORDS.includes(query.trim().toLowerCase()));
  /** Connecting a server of your own, and how the one just connected is reached. */
  let server = $state<AuthClient>();
  let justConnected = $state<{ id: string; how: string }>();
  function connectServer() {
    server?.dispose();
    const before = new Set(providers.map((p) => p.id));
    const flow: AuthClient = new AuthClient(async () => {
      if (flow.view?.state !== "saved") return;
      await client.refresh();
      const added = client.catalog.providers.find((p) => p.server && !before.has(p.id));
      if (!added) return;
      justConnected = { id: added.id, how: `At ${added.server!.address}` };
      adding = added.id;
    });
    server = flow;
    void flow.startServer();
  }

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

  /** How a provider is connected, in a few words: a server of your own by where it is. */
  const how = (provider: ProviderInfo) =>
    provider.server
      ? new URL(provider.server.address).host
      : provider.source === "secret"
        ? `Key from ${provider.secret}`
        : provider.stored
          ? "Signed in"
          : `Set up on the host`;

  async function setDefault(model: { provider: string; id: string }) {
    if (await client.change("/default", { model: { provider: model.provider, id: model.id } }))
      notice = "Default saved. Used for new sessions; existing sessions keep their model.";
  }
  async function disconnect(provider: ProviderInfo) {
    const done = await client.change("/logout", { provider: provider.id });
    if (done) notice = provider.server ? `${provider.name} removed.` : "Saved sign-in removed.";
    return !!done;
  }
  function closeServer() {
    server?.dispose();
    server = undefined;
    adding = true;
  }
  function closeAdding() {
    adding = undefined;
    query = "";
    server?.dispose();
    server = undefined;
    justConnected = undefined;
  }
</script>

{#snippet panel(provider: ProviderInfo)}
  <ProviderPanel
    {provider}
    busy={client.busy}
    onrefreshstatus={() => void client.refresh({ check: true })}
    onrefreshmodels={() => void client.change("/refresh", { provider: provider.id })}
    ondisconnect={() => disconnect(provider)}
    onsecret={(secret) => void client.change("/secret", { provider: provider.id, secret: secret ?? null })}
    ondone={() => {
      open = undefined;
      closeAdding();
    }}
    justConnected={justConnected?.id === provider.id ? justConnected.how : undefined}
  />
{/snippet}

{#if client.catalog.networkBlocked || (client.error && !open && !adding) || notice}
  <div class="notes">
    {#if client.catalog.networkBlocked}<p class="inline-note" data-tone="warning" role="status">
        {providerErrorMessages["network-blocked"]}
      </p>{/if}
    {#if client.error && !open && !adding}<div class="error">
        <p class="inline-note flex-1" data-tone="danger" role="alert">{client.error}</p>
        <Button variant="ghost" unavailable={client.loading ? "Loading providers" : undefined} onclick={() => void client.refresh()}>
          Reload status
        </Button>
      </div>{/if}
    {#if notice}<p class="inline-note" data-tone="success" role="status">{notice}</p>{/if}
  </div>
{/if}

<Card title="Chat models" count={client.yours.length ? String(client.yours.length) : undefined}>
  {#snippet action()}
    {#if yours.length}<Button variant="link" aria-label="Add chat models" onclick={() => (choosing = true)}>Add</Button>{/if}
  {/snippet}
  {#each client.yours as model (modelKey(model))}
    <div class="row">
      <ServiceMark id={model.provider} name={model.providerName} kind={providers.find((p) => p.id === model.provider)?.server?.kind} />
      <span class="text">
        <span class="name" class:muted={!model.available}>{model.name}</span>
        {#if providers.find((p) => p.id === model.provider)?.health === "expired"}<span class="expired small">
            ! Sign in to {model.providerName} again
          </span>
        {:else if !model.available}<span class="expired small">! Not available</span>{/if}
      </span>
      <span class="controls">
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
        {#if sameModel(client.catalog.defaultModel, model)}<span class="default">Default</span>
        {:else}<button type="button" class="make" disabled={client.busy} onclick={() => void setDefault(model)}>Make default</button>{/if}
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
      </span>
    </div>
  {:else}
    <p class="fine">{yours.length ? "None yet. Add the models you’ll use." : "Connect a provider first, then add its models."}</p>
  {/each}
  {#snippet footer()}New sessions start with the default; you can switch to the others in a session.{/snippet}
</Card>

<Card title="Connected" count={yours.length ? String(yours.length) : undefined}>
  {#snippet action()}
    <Button variant="link" aria-label="Connect a provider" onclick={() => (adding = true)}>Connect</Button>
  {/snippet}
  {#each yours as provider (provider.id)}
    <Line title={provider.name} popup onopen={() => (open = provider.id)}>
      {#snippet lead()}<ServiceMark id={provider.id} name={provider.name} kind={provider.server?.kind} />{/snippet}
      {#snippet state()}
        {#if provider.secretMissing}<span class="expired small">! {provider.secret} is missing</span>
        {:else if provider.health === "expired"}<span class="expired small">! Sign-in expired</span>
        {:else}<span class="muted small">{how(provider)}</span>{/if}
      {/snippet}
    </Line>
  {:else}
    <p class="fine">
      {client.loading
        ? "Loading…"
        : providers.length
          ? "None yet. Connect one to use its models."
          : "The providers didn't load. Press Reload status to try again."}
    </p>
  {/each}
</Card>
<p class="sr-only" role="status">{client.loading ? "Loading providers…" : `${yours.length} providers set up`}</p>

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
  <Modal label="Connect a provider" title="Connect a provider" size="wide" onclose={closeAdding}>
    {#if adding === SERVER_PREFIX}
      <button type="button" class="back" onclick={closeServer}><Icon name="back" class="h-4 w-4" />All providers</button>
      <SignIn
        id={SERVER_PREFIX}
        service="your server"
        ways={["steps"]}
        keyName=""
        flow={server}
        title="Connect your own server"
        lead={`Ollama, LM Studio, vLLM, llama.cpp, a LiteLLM gateway: anything that speaks the OpenAI format. PiSpark reaches it from ${theComputer()}.`}
        onkey={() => {}}
        onstart={connectServer}
        oncancel={() => server?.dispose()}
      />
    {:else if chosen}
      <button type="button" class="back" onclick={() => (adding = true)}><Icon name="back" class="h-4 w-4" />All providers</button>
      {@render panel(chosen)}
    {:else}
      <div class="search">
        <div class="flex-1"><Input label="Search providers" bind:value={query} placeholder={`Search ${others.length} providers…`} /></div>
        <Button variant="ghost" unavailable={client.loading ? "Loading providers" : undefined} onclick={() => void client.refresh()}>
          Reload status
        </Button>
      </div>
      <ul class="choices" aria-label="Providers">
        {#if showServer}<li>
            <Line
              title="Your own server"
              detail="Ollama, LM Studio, vLLM, llama.cpp or any OpenAI-format address"
              onopen={() => (adding = SERVER_PREFIX)}
            >
              {#snippet lead()}<ServiceMark id={SERVER_PREFIX} name="Your own server" />{/snippet}
              {#snippet state()}<span class="muted small">Chat</span>{/snippet}
            </Line>
          </li>{/if}
        {#each others as provider (provider.id)}<li>
            <Line title={provider.name} detail={offerOf(provider.id, provider.methods)} onopen={() => (adding = provider.id)}>
              {#snippet lead()}<ServiceMark id={provider.id} name={provider.name} />{/snippet}
              {#snippet state()}<span class="muted small">{offersIn(provider.offers)}</span>{/snippet}
            </Line>
          </li>{:else}{#if !showServer}<li class="muted p-3">No matching providers.</li>{/if}{/each}
      </ul>
    {/if}
  </Modal>
{/if}

<style>
  .notes {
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
  .fine {
    padding: 0.25rem 0;
    font-size: var(--text-xs);
    color: var(--subtle-foreground);
  }
  /* A chat model: its provider's logo, its name, its thinking, and Default. */
  .row {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-height: 3.25rem;
    padding: 0.375rem 0;
    font-size: var(--text-sm);
  }
  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .name {
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .controls {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }
  .row :global(.level) {
    --selector-weight: 400;
    color: var(--muted-foreground);
    font-size: var(--text-xs);
  }
  .default {
    padding: 0.125rem 0.5rem;
    border-radius: var(--radius-sm);
    background: var(--muted);
    font-size: var(--text-xs);
    font-weight: 600;
  }
  .make {
    font-size: var(--text-xs);
    color: var(--interactive-text);
  }
  .make:hover {
    text-decoration: underline;
  }
  .icon {
    display: grid;
    place-items: center;
    width: 1.75rem;
    height: 1.75rem;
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
    padding: 0 0.5rem;
  }
  /* On a phone the dialog is the whole screen: the list takes all the height under the search. */
  @media (max-width: 599.98px) {
    .choices {
      flex: 1;
      min-height: 0;
      max-height: none;
    }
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
  /* On a phone the name has its own line; the thinking level, Default and remove go under it. */
  @media (max-width: 599.98px) {
    .row {
      flex-wrap: wrap;
      row-gap: 0;
      padding-block: 0.5rem;
    }
    .controls {
      flex-basis: 100%;
      padding-left: 2.125rem;
    }
  }
  /* "Make default" and remove wait for the pointer, so the list reads as models, not actions. */
  @media (hover: hover) {
    .row .make,
    .row .icon {
      opacity: 0;
    }
    .row:hover .make,
    .row:hover .icon,
    .row .make:focus-visible,
    .row .icon:focus-visible {
      opacity: 1;
    }
  }
</style>
