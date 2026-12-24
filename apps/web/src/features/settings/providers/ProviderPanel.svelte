<script lang="ts">
  import { theComputer } from "../../../lib/where";
  /**
   * One provider's sign-in, models and saved sign-in, as shown in its dialog. Not signed in: the one
   * sign-in screen (a key goes to Secrets; a sign-in on the provider's page follows Pi's steps).
   * Signed in: one quiet line saying how, with the key pill or "Sign in again".
   */
  import { onDestroy, untrack } from "svelte";
  import Button from "../../../lib/ui/Button.svelte";
  import ProviderModels from "./ProviderModels.svelte";
  import SecretField from "../../secrets/SecretField.svelte";
  import SignIn from "../../sign-in/SignIn.svelte";
  import { secretName } from "../../secrets/recognise";
  import { AuthClient } from "../provider-client.svelte";
  import { useSessions } from "../../workspace/session-client.svelte";
  import { offersIn, type ProviderInfo } from "./types";
  let {
    provider,
    busy,
    onrefreshstatus,
    onrefreshmodels,
    ondisconnect,
    onsecret,
    ondone,
    justConnected,
  }: {
    provider: ProviderInfo;
    busy: boolean;
    onrefreshstatus: () => void;
    onrefreshmodels: () => void;
    ondisconnect: () => Promise<boolean>;
    /** Choose (or with undefined, stop using) a secret for its API key. */
    onsecret: (name: string | undefined) => void;
    /** Closes the dialog (Done, after connecting). */
    ondone?: () => void;
    /** It was connected a moment ago, so this says so (how) and goes on to choosing its models. */
    justConnected?: string;
  } = $props();
  const keyMethod = $derived(provider.methods.find((m) => m.type === "api_key"));
  const oauth = $derived(provider.methods.some((m) => m.type === "oauth" && m.interactive));
  // A sign-in on the provider's own page comes first when it has one (a subscription); a key is a link
  // away. A key alone goes to Secrets; a key with more (an account, a region) follows Pi's questions.
  const keyWay = $derived(keyMethod?.keyOnly ? ("key" as const) : keyMethod?.interactive ? ("steps" as const) : undefined);
  // A server of your own has its address and, when it asks for one, a key: no sign-in.
  const ways = $derived(provider.server ? [] : [...(oauth ? (["browser"] as const) : []), ...(keyWay ? [keyWay] : [])]);
  const keyName = $derived(secretName(`${provider.name} API key`));
  const signedIn = $derived(provider.configured && !provider.secretMissing && provider.health !== "expired");
  let again = $state(false);
  let auth = $state<AuthClient>();
  /** How it was just connected, for the finish: shown once the catalog says it's signed in. */
  let connected = $state<string | undefined>(untrack(() => justConnected));
  /** Just connected: says so, and goes on to choosing its models. */
  const justDone = $derived(!!connected && signedIn);
  function start(way: "browser" | "steps") {
    auth?.dispose();
    const client = new AuthClient(() => {
      again = false;
      if (client.view?.state === "saved" || client.view?.state === "saved-sync-failed")
        connected = way === "browser" ? `Your ${provider.name} account` : "Signed in";
      onrefreshstatus();
    });
    auth = client;
    void client.start(provider.id, way === "browser" ? "oauth" : "api_key");
  }
  function cancel() {
    auth?.dispose();
    auth = undefined;
  }
  const sessions = useSessions();
  /** The person has models to choose from already. */
  const hasModels = $derived(sessions.providers.catalog.models.length > 0);
  /** It has chat models to choose; one with only other kinds (speech, embeddings) offers them to extensions. */
  const chats = $derived(provider.models.length > 0);
  onDestroy(() => auth?.dispose());
  let confirming = $state(false);
</script>

<div class="provider-panel">
  {#if provider.offers.length}<p class="offers">Its models: {offersIn(provider.offers)}</p>{/if}
  {#if provider.health === "expired"}<p class="inline-note" data-tone="warning" role="status">
      ! The saved sign-in no longer works. Sign in again to use {provider.name}'s models.
    </p>{/if}
  {#if provider.secretMissing}<p class="inline-note" data-tone="warning" role="status">
      ! {provider.secret} isn't in your Secrets any more. Paste the key again, or choose another.
    </p>{/if}
  {#if justDone}
    <div class="done" role="status">
      <span class="tick" aria-hidden="true">✓</span>
      <p class="done-title">Connected to {provider.name}</p>
      <p class="hint">{connected}</p>
    </div>
    <!-- Connecting ends on choosing chat models: the first one ticked becomes the default when there is none. -->
    {#if chats}
      <p class="pick-head">{hasModels ? `Add models from ${provider.name}` : "Choose the models you’ll use"}</p>
      <ProviderModels providers={[provider]} />
    {/if}
    <div class="done-actions">
      <Button
        size="compact"
        variant="primary"
        unavailable={hasModels || !chats ? undefined : "Choose at least one model"}
        onclick={() => (ondone ? ondone() : (connected = undefined))}
      >
        Done
      </Button>
    </div>
  {:else if provider.server}
    <div class="signed">
      <span class="text"><span class="label">Address</span><span class="hint mono">{provider.server.address}</span></span>
    </div>
    <div class="signed">
      <span class="text">
        <span class="label">Key</span>
        <span class="hint">
          {provider.secret ? "Used for every session; kept in your Secrets." : "None. Add one if the server asks for it."}
        </span>
      </span>
      <SecretField label={`${provider.name} key`} value={provider.secret} suggested={keyName} disabled={busy} onpick={onsecret} />
    </div>
  {:else if ways.length && (!signedIn || again)}
    <SignIn
      id={provider.id}
      service={provider.name}
      {ways}
      {keyName}
      flow={auth}
      onkey={(name) => {
        again = false;
        connected = `API key · ${name}`;
        onsecret(name);
      }}
      onstart={start}
      oncancel={cancel}
    />
  {:else if signedIn}
    <div class="signed">
      {#if provider.source === "secret"}
        <span class="text"><span class="label">API key</span><span class="hint">Used for every session; kept in your Secrets.</span></span>
        <SecretField label={`${provider.name} API key`} value={provider.secret} suggested={keyName} disabled={busy} onpick={onsecret} />
      {:else}
        <span class="text">
          <span class="label">{provider.source === "host" ? `Set up on ${theComputer()}` : "Signed in"}</span>
          <span class="hint">{provider.source === "host" ? "From the server's own configuration." : `Saved on ${theComputer()}.`}</span>
        </span>
        {#if ways.length && provider.source !== "host"}<button type="button" class="link" onclick={() => (again = true)}>
            Sign in again
          </button>{/if}
      {/if}
    </div>
  {:else}
    <p class="inline-note" data-tone="info">Set up this provider on the computer PiSpark runs on. Pi supplies no sign-in for it here.</p>
  {/if}
  <!-- Models matter once it is signed in; until then the sign-in is the whole page. -->
  {#if chats && !connected && (signedIn || !ways.length)}
    <p class="pick-head">Your models from {provider.name}</p>
    <ProviderModels providers={[provider]} onrefresh={onrefreshmodels} />
  {/if}
  <!-- Removing it waits until it's set up: not on the screen that says it just connected. -->
  {#if !justDone && provider.server}
    <div class="danger-zone">
      {#if confirming}
        <p class="text-sm" role="alert">
          Remove {provider.name}? Its models leave your list. The server itself, and any key in your Secrets, stay as they are.
        </p>
        <div class="flex gap-2 shrink-0">
          <Button size="compact" onclick={() => (confirming = false)}>Cancel</Button>
          <Button
            size="compact"
            variant="destructive"
            loading={busy}
            aria-label={`Confirm remove ${provider.name}`}
            onclick={async () => {
              if (await ondisconnect()) confirming = false;
            }}
          >
            Remove
          </Button>
        </div>
      {:else}
        <div>
          <p class="text-sm font-medium">Your server</p>
          <p class="text-[0.8125rem] text-muted-foreground">Stop using {provider.name} in PiSpark.</p>
        </div>
        <Button size="compact" variant="destructive" aria-label={`Remove ${provider.name}`} onclick={() => (confirming = true)}>
          Remove
        </Button>
      {/if}
    </div>
  {:else if !justDone && provider.stored}
    <div class="danger-zone">
      {#if confirming}
        <p class="text-sm" role="alert">
          Remove the saved {provider.name} sign-in? This doesn’t revoke provider access or change host configuration. Existing sessions keep their
          model; future requests may need credentials again.
        </p>
        <div class="flex gap-2 shrink-0">
          <Button size="compact" onclick={() => (confirming = false)}>Cancel</Button>
          <Button
            size="compact"
            variant="destructive"
            loading={busy}
            aria-label={`Confirm disconnect ${provider.name}`}
            onclick={async () => {
              if (await ondisconnect()) confirming = false;
            }}
          >
            Disconnect
          </Button>
        </div>
      {:else}
        <div>
          <p class="text-sm font-medium">Saved sign-in</p>
          <p class="text-[0.8125rem] text-muted-foreground">
            Remove the credential PiSpark stored for {provider.name}.
          </p>
        </div>
        <Button size="compact" variant="destructive" aria-label={`Disconnect ${provider.name}`} onclick={() => (confirming = true)}>
          Disconnect
        </Button>
      {/if}
    </div>
  {/if}
</div>

<style>
  .provider-panel {
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
  }
  .done {
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 0.375rem;
    padding: 1.25rem 0 0.5rem;
  }
  .tick {
    display: grid;
    place-items: center;
    width: 2.75rem;
    height: 2.75rem;
    border-radius: 50%;
    background: color-mix(in srgb, var(--success) 14%, transparent);
    color: var(--success-foreground, var(--success));
    font-size: 1.25rem;
  }
  .done-title {
    font-size: var(--text-lg);
    font-weight: 600;
  }
  .done-actions {
    display: flex;
    justify-content: flex-end;
    margin-top: 0.75rem;
  }
  .offers {
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .pick-head {
    margin: 1rem 0 0.25rem;
    font-size: var(--text-sm);
    font-weight: 600;
  }
  .hint {
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .signed {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 0.25rem 0;
  }
  @media (max-width: 640px) {
    .signed {
      flex-direction: column;
      align-items: flex-start;
      gap: 0.375rem;
    }
  }
  .signed .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .signed .label {
    font-size: var(--text-sm);
    font-weight: 500;
  }
  .signed .hint {
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .mono {
    font-family: var(--font-mono);
    overflow-wrap: anywhere;
  }
  .link {
    font-size: var(--text-sm);
    color: var(--interactive-text);
  }
  .link:hover {
    text-decoration: underline;
  }
  .danger-zone {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding-top: 0.75rem;
  }
  @media (max-width: 640px) {
    .danger-zone {
      flex-direction: column;
      align-items: flex-start;
    }
  }
</style>
