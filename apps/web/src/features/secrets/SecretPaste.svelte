<script lang="ts">
  /**
   * Add a secret by pasting it. The common shapes of key are recognised and named; anything else is
   * named by the person. Enter saves. The value is masked from the start and never shown again.
   */
  import { tick } from "svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import { SECRET_NAME } from "../../../../server/src/contract/secrets";
  import { recognise, secretName } from "./recognise";
  import type { SecretsClient } from "./secrets-client.svelte";

  let {
    client,
    expect,
    placeholder = "Paste a key, token or password",
    autofocus = false,
    fixed = false,
    onsaved,
  }: {
    client: SecretsClient;
    /** What this box is for: the name and service the key is kept under (recognition is used only without it). */
    expect?: { service?: string; name: string };
    placeholder?: string;
    autofocus?: boolean;
    /** Replacing a secret: its name is given and not asked. */
    fixed?: boolean;
    onsaved?: (name: string) => void;
  } = $props();

  let value = $state("");
  let typed = $state<string>();
  let busy = $state(false);
  let error = $state("");
  let input: HTMLInputElement | undefined = $state();
  let nameInput: HTMLInputElement | undefined = $state();
  // What the box is for names the key; recognising the paste is for a box that isn't for anything in particular.
  const shape = $derived(value ? (expect ?? recognise(value)) : undefined);
  const name = $derived(secretName(typed ?? shape?.name ?? ""));
  const ok = $derived(!!value.trim() && SECRET_NAME.test(name) && !busy);
  $effect(() => {
    if (autofocus) void tick().then(() => input?.focus());
  });
  // A paste PiSpark doesn't recognise goes straight to its name.
  async function pasted() {
    await tick();
    if (value && !shape) nameInput?.focus();
  }
  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (!ok) return;
    busy = true;
    error = "";
    try {
      await client.save(name, { fields: { value: value.trim() }, ...(shape?.service ? { service: shape.service } : {}) });
      onsaved?.(name);
      value = "";
      typed = undefined;
    } catch (e) {
      error = (e as Error).message;
    } finally {
      busy = false;
    }
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<form
  class="paste"
  class:filled={!!value}
  onsubmit={save}
  onkeydown={(e) => e.key === "Escape" && value && (e.stopPropagation(), (value = ""))}
>
  <span class="row">
    <Icon name="key" class="h-4 w-4 shrink-0" />
    <input
      bind:this={input}
      data-autofocus={autofocus || undefined}
      class="value ui-input"
      data-appearance="bare"
      type="password"
      bind:value
      onpaste={pasted}
      {placeholder}
      aria-label={placeholder}
      autocomplete="off"
      spellcheck="false"
    />
    {#if value}<button type="submit" class="save" disabled={!ok}>{busy ? "Saving…" : "Save"}</button>{/if}
  </span>
  {#if value && !fixed}
    <span class="what" aria-live="polite">
      {#if shape?.service}<span class="service">{shape.service} key</span>{:else}<span>Name it</span>{/if}
      <span>as</span>
      <input
        bind:this={nameInput}
        class="name ui-input"
        data-appearance="underline"
        value={name}
        oninput={(e) => (typed = e.currentTarget.value)}
        aria-label="Secret name"
        placeholder="NAME"
        spellcheck="false"
      />
      {#if client.get(name)?.provider === "pispark"}<span class="note">replaces the one you have</span>{/if}
    </span>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</form>

<style>
  .paste {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    min-width: 0;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    height: 2.25rem;
    padding: 0 0.25rem 0 0.625rem;
    border: 1px dashed var(--border);
    border-radius: var(--radius);
    color: var(--muted-foreground);
  }
  /* A dashed place to paste into until it holds something; then the one focus look of text boxes. */
  .row {
    transition:
      border-color 0.12s,
      box-shadow 0.12s;
  }
  .row:focus-within,
  .filled .row {
    border-style: solid;
    border-color: var(--field-focus);
  }
  .row:focus-within {
    box-shadow: var(--field-halo);
  }
  .value {
    flex: 1;
    min-width: 0;
    border: 0;
    background: transparent;
    font-size: var(--text-sm);
    color: var(--foreground);
    outline: none;
  }
  .value:focus-visible,
  .name:focus-visible {
    outline: none;
  }
  .save {
    height: 1.75rem;
    padding: 0 0.625rem;
    border-radius: var(--radius-sm);
    font-size: var(--text-sm);
    font-weight: 500;
    color: var(--interactive-text);
  }
  .save:hover:not(:disabled) {
    background: var(--muted);
  }
  .save:disabled {
    color: var(--subtle-foreground);
  }
  .what {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.375rem;
    padding-left: 0.625rem;
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .service {
    font-weight: 500;
    color: var(--foreground);
  }
  .name {
    min-width: 8rem;
    max-width: 14rem;
    width: auto;
    padding-inline: 0.25rem;
    font-size: inherit;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--foreground);
  }
  .name:focus {
    border-bottom: 1px solid var(--ring);
  }
  .note {
    color: var(--subtle-foreground);
  }
  .error {
    padding-left: 0.625rem;
    font-size: var(--text-xs);
    color: var(--danger-foreground);
  }
</style>
