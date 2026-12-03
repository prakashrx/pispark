<script lang="ts">
  /**
   * A setting that holds a secret: the secret's name as a small pill, or "Add key". It opens a light
   * list of your secrets with a paste box under it, a sheet on a phone. Only the name is chosen
   * here; the value stays on the server.
   */
  import { onMount } from "svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import Popover from "../../lib/ui/Popover.svelte";
  import { useSessions } from "../workspace/session-client.svelte";
  import SecretPaste from "./SecretPaste.svelte";

  let {
    label,
    value,
    suggested,
    disabled = false,
    onpick,
  }: {
    label: string;
    value?: string;
    /** The name a pasted secret gets when it isn't recognised: `TAVILY_API_KEY` for "Tavily API key". */
    suggested: string;
    disabled?: boolean;
    onpick: (name: string | undefined) => void;
  } = $props();
  const client = useSessions().secrets;
  onMount(() => void (client.loaded || client.refresh()));
  const secret = $derived(value ? client.get(value) : undefined);
  const missing = $derived(!!value && client.loaded && !secret);
</script>

{#snippet trigger()}
  {#if secret}
    <span class="pill">
      <Icon name="key" class="h-3 w-3" />{secret.service ?? secret.name}{#if secret.service}<code>{secret.name}</code>{/if}
    </span>
  {:else}
    <span class="add" class:missing><Icon name="key" class="h-3.5 w-3.5" />{missing ? `${value} is missing` : "Add key"}</span>
  {/if}
{/snippet}

<Popover label={`${label}: ${secret ? secret.name : "choose a secret"}`} title={label} {trigger} {disabled}>
  {#snippet children(close)}
    <div class="panel">
      {#if client.list.length}
        <div role="listbox" aria-label="Your secrets" class="list">
          {#each client.list as s (s.name)}
            <button
              type="button"
              role="option"
              aria-selected={s.name === value}
              class="opt"
              onclick={() => {
                onpick(s.name);
                close();
              }}
            >
              <span class="svc">{s.service ?? s.name}</span>{#if s.service}<code>{s.name}</code>{/if}
              {#if s.name === value}<Icon name="check" class="ml-auto h-3.5 w-3.5" />{/if}
            </button>
          {/each}
        </div>
      {/if}
      <div class="foot">
        <SecretPaste
          {client}
          expect={{ name: suggested }}
          placeholder="Paste a key"
          autofocus={!secret}
          onsaved={(name) => {
            onpick(name);
            close();
          }}
        />
        {#if value}<button
            type="button"
            class="clear"
            onclick={() => {
              onpick(undefined);
              close();
            }}
          >
            Remove from this setting
          </button>{/if}
      </div>
    </div>
  {/snippet}
</Popover>

<style>
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    font-size: var(--text-sm);
    font-weight: 400;
    color: var(--foreground);
  }
  code {
    font-family: var(--font-mono);
    font-size: var(--text-2xs, 0.6875rem);
    color: var(--muted-foreground);
  }
  .add {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    font-size: var(--text-sm);
    font-weight: 500;
    color: var(--interactive-text);
  }
  .add.missing {
    color: var(--danger-foreground);
  }
  .panel {
    width: min(20rem, calc(100vw - 2rem));
    padding: 0.25rem;
  }
  .opt {
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
    width: 100%;
    min-height: 2.25rem;
    padding: 0.375rem 0.5rem;
    border-radius: var(--radius-sm);
    text-align: left;
    font-size: var(--text-sm);
  }
  .opt:hover,
  .opt:focus-visible {
    background: var(--muted);
  }
  .foot {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    padding: 0.375rem 0.125rem 0.125rem;
  }
  .list + .foot {
    margin-top: 0.25rem;
    border-top: 1px solid var(--border);
  }
  .clear {
    align-self: flex-start;
    padding: 0.25rem 0.5rem;
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .clear:hover {
    color: var(--foreground);
  }
</style>
