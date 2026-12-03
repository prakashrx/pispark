<script lang="ts">
  /**
   * An extension's declared settings (`pispark.settings` in its package.json), as quiet lines: the
   * label on the left, the value on the right. A secret is a pill; yes/no a switch; a choice a
   * select; text and numbers read as text until clicked. "from <layer>" when inherited, "reset"
   * once set here.
   */
  import Toggle from "../../lib/ui/Toggle.svelte";
  import type { ExtensionSettingValue, ResolvedItem, ResolvedSetting } from "../../../../server/src/contract/agent-protocol";
  import SecretField from "../secrets/SecretField.svelte";
  import { secretName } from "../secrets/recognise";
  import type { AgentPage } from "./agent-page.svelte";

  let { page, item }: { page: AgentPage; item: ResolvedItem } = $props();
  const settings = $derived(item.settings ?? []);
  const disabled = $derived(page.readOnly || page.client.busy);

  const labelOf = (s: ResolvedSetting) => s.label ?? s.name.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());
  const here = (s: ResolvedSetting) => s.setBy?.id === page.agent;

  /** Sets (or, with undefined, clears) this layer's value; inherited and default values stay where they are. */
  function set(name: string, value: ExtensionSettingValue | undefined) {
    void page.client.updateDefinition((definition) => {
      const all = { ...definition.extensionSettings };
      const own = { ...all[item.name] };
      if (value === undefined) delete own[name];
      else own[name] = value;
      if (Object.keys(own).length) all[item.name] = own;
      else delete all[item.name];
      const { extensionSettings: _old, ...rest } = definition;
      return Object.keys(all).length ? { ...rest, extensionSettings: all } : rest;
    });
  }
  function typed(s: ResolvedSetting, text: string) {
    const trimmed = text.trim();
    if (!trimmed) return set(s.name, undefined);
    if (s.type === "number") {
      const n = Number(trimmed);
      if (Number.isFinite(n)) set(s.name, n);
      return;
    }
    set(s.name, trimmed);
  }
</script>

{#if settings.length}
  <ul class="lines">
    {#each settings as s (s.name)}
      {@const id = `setting-${item.name}-${s.name}`}
      <li class="line">
        <span class="text">
          <span class="label" {id}>
            {labelOf(s)}{#if s.required && s.value === undefined}<span class="needed">needed</span>{/if}
          </span>
          {#if s.help}<span class="help">{s.help}</span>{/if}
        </span>
        <span class="value">
          {#if s.type === "secret"}
            <SecretField
              label={labelOf(s)}
              value={typeof s.value === "string" ? s.value : undefined}
              suggested={secretName(labelOf(s))}
              {disabled}
              onpick={(name) => set(s.name, name)}
            />
          {:else if s.type === "boolean"}
            <Toggle
              label={labelOf(s)}
              checked={s.value === true}
              {disabled}
              onchange={(event: Event) => set(s.name, (event.currentTarget as HTMLInputElement).checked)}
            />
          {:else if s.type === "choice"}
            <select
              class="inline"
              aria-labelledby={id}
              {disabled}
              value={String(s.value ?? "")}
              onchange={(e) => set(s.name, e.currentTarget.value)}
            >
              {#if s.value === undefined}<option value="" disabled>Choose</option>{/if}
              {#each s.options ?? [] as option (option)}<option value={option}>{option}</option>{/each}
            </select>
          {:else}
            <input
              class="inline"
              aria-labelledby={id}
              inputmode={s.type === "number" ? "decimal" : undefined}
              value={s.value === undefined ? "" : String(s.value)}
              placeholder="Not set"
              {disabled}
              onchange={(e) => typed(s, e.currentTarget.value)}
              onkeydown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            />
          {/if}
          {#if s.setBy && !here(s)}<span class="from">from {s.setBy.name}</span>
          {:else if here(s) && !page.readOnly}<button
              type="button"
              class="from reset"
              aria-label={`Reset ${labelOf(s)}`}
              {disabled}
              onclick={() => set(s.name, undefined)}
            >
              reset
            </button>{/if}
        </span>
      </li>
    {/each}
  </ul>
{/if}

<style>
  .lines {
    padding: 0 0.125rem;
  }
  .line {
    display: flex;
    align-items: center;
    gap: 1rem;
    min-height: 2.75rem;
    padding: 0.375rem 0;
  }
  .line + .line {
    border-top: 1px solid color-mix(in srgb, var(--border) 60%, transparent);
  }
  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .label {
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
    font-size: var(--text-sm);
  }
  .needed {
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .needed::before {
    content: "";
    display: inline-block;
    width: 0.4375rem;
    height: 0.4375rem;
    margin-right: 0.3rem;
    border-radius: 50%;
    background: var(--warning, #d97706);
  }
  .help {
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .value {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 0.5rem;
    min-width: 0;
  }
  .inline {
    width: 10rem;
    height: 1.875rem;
    padding: 0 0.375rem;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: transparent;
    text-align: right;
    font-size: var(--text-sm);
    color: var(--foreground);
  }
  .inline:hover {
    border-color: var(--border);
  }
  .inline:focus {
    border-color: var(--ring);
    text-align: left;
  }
  .inline::placeholder {
    color: var(--subtle-foreground);
  }
  .from {
    font-size: var(--text-xs);
    color: var(--subtle-foreground);
    white-space: nowrap;
  }
  .reset:hover {
    color: var(--foreground);
    text-decoration: underline;
  }
</style>
