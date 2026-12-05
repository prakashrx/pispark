<script lang="ts">
  import { theComputer } from "../../lib/where";
  /**
   * Settings › Secrets: anything that must not be shared, listed by where it lives. PiSpark's own,
   * encrypted on this computer, can be added (by pasting), replaced and deleted; the server's
   * environment is read-only. Values are never shown; actions appear on hover, or behind ⋯ on a phone.
   */
  import { onMount } from "svelte";
  import Menu from "../../lib/ui/Menu.svelte";
  import ConfirmDialog from "../../lib/ui/ConfirmDialog.svelte";
  import { layout } from "../../shell/layout.svelte";
  import { attention } from "../../shell/attention.svelte";
  import { useSessions } from "../workspace/session-client.svelte";
  import type { SecretInfo, SecretProviderId } from "../../../../server/src/contract/secrets";
  import SecretPaste from "./SecretPaste.svelte";
  import { secretName } from "./recognise";

  const client = useSessions().secrets;
  onMount(() => void client.refresh());
  const compact = $derived(layout.size === "compact");
  const GROUPS: { id: SecretProviderId; label: string; note: string }[] = [
    { id: "pispark", label: "PiSpark", note: `Encrypted on ${theComputer()}` },
    { id: "env", label: "Environment", note: "Read-only, from the server's environment variables" },
  ];
  const groups = $derived(
    GROUPS.map((g) => ({ ...g, items: client.list.filter((s) => s.provider === g.id) })).filter(
      (g) => g.id === "pispark" || g.items.length,
    ),
  );

  let replacing = $state<string>();
  let deleting = $state<SecretInfo>();
  let busy = $state(false);
  // A secret with several fields: a name and field rows, in place.
  let multi = $state(false);
  let multiName = $state("");
  let multiFields = $state([
    { name: "username", value: "" },
    { name: "password", value: "" },
  ]);
  let multiError = $state("");

  const hue = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const added = (at?: string) => {
    if (!at) return "";
    const date = new Date(at);
    return date.toDateString() === new Date().toDateString()
      ? "added today"
      : `added ${date.toLocaleDateString(undefined, { day: "numeric", month: "short" })}`;
  };
  /** What a secret is for, in words: its service, else its name read out ("TAVILY_API_KEY" → "Tavily API key"). */
  const title = (s: SecretInfo) =>
    s.service ??
    (s.name.charAt(0) + s.name.slice(1).toLowerCase())
      .replace(/_/g, " ")
      .replace(/\b(api|url|id|ssh|smtp)\b/g, (word) => word.toUpperCase());

  async function remove() {
    if (!deleting) return;
    busy = true;
    try {
      await client.remove(deleting.name);
      attention.say(`Deleted ${deleting.name}`);
      deleting = undefined;
    } catch (e) {
      attention.say((e as Error).message);
    } finally {
      busy = false;
    }
  }
  async function saveMulti(event: SubmitEvent) {
    event.preventDefault();
    const name = secretName(multiName);
    const fields = multiFields.filter((f) => f.name.trim());
    if (!name || !fields.length || fields.some((f) => !/^[a-z][a-z0-9_]{0,31}$/.test(f.name.trim()) || !f.value)) {
      multiError = "Give it a name, and each field a lower-case name and a value.";
      return;
    }
    try {
      await client.save(name, { fields: Object.fromEntries(fields.map((f) => [f.name.trim(), f.value])) });
      attention.say(`Saved ${name}`);
      multi = false;
      multiName = "";
      multiError = "";
      multiFields = [
        { name: "username", value: "" },
        { name: "password", value: "" },
      ];
    } catch (e) {
      multiError = (e as Error).message;
    }
  }
</script>

<div class="secrets">
  {#if client.error}<p class="error" role="alert">{client.error}</p>{/if}
  {#each groups as g (g.id)}
    <section aria-labelledby={`secrets-${g.id}`}>
      <div class="head">
        <h2 id={`secrets-${g.id}`}>{g.label}</h2>
        <span class="note">{g.note}</span>
      </div>
      {#if g.id === "pispark"}
        <div class="add">
          {#if multi}
            <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
            <form
              class="multi"
              aria-label="New secret with several fields"
              onsubmit={saveMulti}
              onkeydown={(e) => e.key === "Escape" && (multi = false)}
            >
              <!-- svelte-ignore a11y_autofocus -->
              <input
                class="field-in ui-input"
                data-density="compact"
                autofocus
                placeholder="NAME"
                aria-label="Secret name"
                bind:value={multiName}
                spellcheck="false"
              />
              {#each multiFields as f, i (i)}
                <span class="field">
                  <input
                    class="field-in muted ui-input"
                    data-density="compact"
                    aria-label={`Field ${i + 1} name`}
                    bind:value={f.name}
                    spellcheck="false"
                  />
                  <input
                    class="field-in ui-input"
                    data-density="compact"
                    aria-label={`${f.name || `Field ${i + 1}`} value`}
                    type={f.name === "username" ? "text" : "password"}
                    bind:value={f.value}
                    spellcheck="false"
                    autocomplete="off"
                  />
                </span>
              {/each}
              {#if multiError}<p class="error">{multiError}</p>{/if}
              <span class="multi-acts">
                <button
                  type="button"
                  class="link"
                  onclick={() => (multiFields = [...multiFields, { name: "", value: "" }])}
                  disabled={multiFields.length >= 8}
                >
                  Add a field
                </button>
                <span class="grow"></span>
                <button type="button" class="link quiet" onclick={() => (multi = false)}>Cancel</button>
                <button type="submit" class="link">Save</button>
              </span>
            </form>
          {:else}
            <SecretPaste {client} onsaved={(name) => attention.say(`Saved ${name}`)} />
            <button type="button" class="link small" onclick={() => (multi = true)}>
              Add one with several fields, like a username and password
            </button>
          {/if}
        </div>
      {/if}
      <ul>
        {#each g.items as s (s.name)}
          <li class="line" data-readonly={s.provider !== "pispark" || undefined}>
            <span class="mark" style:--h={hue(title(s))} aria-hidden="true">{title(s)[0]}</span>
            <span class="text">
              <span class="name">
                {title(s)}<code>{s.name}</code>{#if s.fields.length > 1 || s.fields[0] !== "value"}<span class="fields">
                    {s.fields.join(" · ")}
                  </span>{/if}
              </span>
              <span class="meta">{s.provider === "pispark" ? added(s.changed) : "set on the server"}</span>
            </span>
            {#if s.provider !== "pispark"}
              <span class="ro">read-only</span>
            {:else if replacing === s.name && s.fields.length === 1}
              <span class="replace">
                <SecretPaste
                  {client}
                  expect={{ service: s.service, name: s.name }}
                  placeholder="Paste the new value"
                  autofocus
                  fixed
                  onsaved={() => ((replacing = undefined), attention.say(`Replaced ${s.name}`))}
                />
              </span>
            {:else if compact}
              <Menu
                label={`Actions for ${s.name}`}
                title={s.name}
                items={[
                  ...(s.fields.length === 1 ? [{ id: "replace", label: "Replace", onselect: () => (replacing = s.name) }] : []),
                  { id: "delete", label: "Delete", destructive: true, onselect: () => (deleting = s) },
                ]}
              />
            {:else}
              <span class="acts">
                {#if s.fields.length === 1}<button type="button" onclick={() => (replacing = s.name)}>Replace</button>{/if}
                <button type="button" onclick={() => (deleting = s)}>Delete</button>
              </span>
            {/if}
          </li>
        {:else}
          {#if g.id === "pispark" && client.loaded}<li class="empty">
              Nothing yet. Paste a key above; it's kept encrypted and never shown again.
            </li>{/if}
        {/each}
      </ul>
    </section>
  {/each}
  <p class="foot">
    A secret's value is never shown again, and stays out of conversations and the model. Settings point to one by name, like
    <code>{"${GITHUB_TOKEN}"}</code> or <code>{"${SHOP_DB.password}"}</code>. Encryption protects copies and backups of your data, not this
    computer: an extension you install runs with your access.
  </p>
</div>

{#if deleting}
  <ConfirmDialog
    title={`Delete ${deleting.name}?`}
    text="Anything that points to it will need another secret. This can't be undone."
    action="Delete secret"
    {busy}
    onconfirm={remove}
    oncancel={() => (deleting = undefined)}
  />
{/if}

<style>
  .secrets {
    grid-column: 1 / -1;
    display: flex;
    flex-direction: column;
    gap: 1.75rem;
    max-width: 42rem;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.5rem;
    padding-bottom: 0.375rem;
  }
  h2 {
    font-size: var(--text-xs);
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--muted-foreground);
  }
  .note {
    font-size: var(--text-xs);
    color: var(--subtle-foreground);
  }
  .add {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.375rem;
    margin-bottom: 0.5rem;
  }
  .add > :global(form) {
    align-self: stretch;
  }
  .line {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-height: 3rem;
    padding: 0.375rem 0.5rem;
    border-radius: var(--radius);
    font-size: var(--text-sm);
  }
  .line + .line {
    border-top: 1px solid color-mix(in srgb, var(--border) 55%, transparent);
  }
  .line:not([data-readonly]):hover,
  .line:focus-within {
    background: color-mix(in srgb, var(--muted) 60%, transparent);
  }
  .mark {
    flex-shrink: 0;
    display: grid;
    place-items: center;
    width: 1.75rem;
    height: 1.75rem;
    border-radius: var(--radius-sm);
    background: hsl(var(--h) 60% 50% / 0.12);
    color: hsl(var(--h) 45% 38%);
    font-size: var(--text-xs);
    font-weight: 600;
  }
  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .name {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    column-gap: 0.5rem;
  }
  code {
    font-family: var(--font-mono);
    font-size: var(--text-2xs, 0.6875rem);
    color: var(--muted-foreground);
  }
  .fields,
  .meta {
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .fields {
    color: var(--subtle-foreground);
  }
  .ro {
    font-size: var(--text-xs);
    color: var(--subtle-foreground);
  }
  .acts {
    display: flex;
    gap: 0.25rem;
    opacity: 0;
    transition: opacity 0.12s;
  }
  .line:hover .acts,
  .line:focus-within .acts {
    opacity: 1;
  }
  .acts button {
    padding: 0.25rem 0.5rem;
    border-radius: var(--radius-sm);
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .acts button:hover {
    background: var(--muted);
    color: var(--foreground);
  }
  .replace {
    width: 15rem;
  }
  .link {
    font-size: var(--text-sm);
    color: var(--interactive-text);
  }
  .link:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .link.small {
    padding-left: 0.625rem;
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .link.quiet {
    color: var(--muted-foreground);
  }
  .multi {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
    padding: 0.625rem;
    border: 1px solid var(--ring);
    border-radius: var(--radius);
  }
  .field-in {
    height: 2rem;
    padding-block: 0;
    border-radius: var(--radius-sm);
    font-family: var(--font-mono);
    font-size: var(--text-sm);
  }
  .field-in.muted {
    color: var(--muted-foreground);
  }
  .field {
    display: grid;
    grid-template-columns: 8rem minmax(0, 1fr);
    gap: 0.375rem;
  }
  .multi-acts {
    display: flex;
    gap: 0.875rem;
  }
  .grow {
    flex: 1;
  }
  .empty {
    padding: 0.5rem;
    font-size: var(--text-sm);
    color: var(--muted-foreground);
  }
  .error {
    font-size: var(--text-xs);
    color: var(--danger-foreground);
  }
  .foot {
    padding-left: 0.5rem;
    font-size: var(--text-xs);
    color: var(--subtle-foreground);
  }
  .foot code {
    font-size: inherit;
  }
  @media (max-width: 599.98px) {
    .line {
      flex-wrap: wrap;
    }
    .replace {
      width: 100%;
    }
  }
</style>
