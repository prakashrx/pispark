<script lang="ts">
  /**
   * An extension's declared settings (`pispark.settings` in its package.json), as quiet lines: the
   * label on the left, the value on the right. A secret is a pill; yes/no a switch; a choice a
   * select; text and numbers read as text until clicked. "from <layer>" when the value comes from
   * further down (Settings, Default, a parent), "reset" once set here. Used by Settings › Extensions
   * & MCP (the values every agent starts from) and an agent's Extensions tab (its overrides).
   */
  import Selector from "../../lib/ui/Selector.svelte";
  import Toggle from "../../lib/ui/Toggle.svelte";
  import SuppliedChoice from "./SuppliedChoice.svelte";
  import type { ExtensionSettingValue, ResolvedSetting } from "../../../../server/src/contract/agent-protocol";
  import SecretField from "../secrets/SecretField.svelte";
  import { secretName } from "../secrets/recognise";

  let {
    settings,
    here,
    extension,
    disabled = false,
    readOnly = false,
    onset,
  }: {
    settings: ResolvedSetting[];
    /** The layer whose values these lines set ("settings", or an agent's ID). */
    here: string;
    extension: string;
    disabled?: boolean;
    readOnly?: boolean;
    /** Sets (or, with undefined, clears) this layer's value; values from further down stay where they are. */
    onset: (name: string, value: ExtensionSettingValue | undefined) => Promise<unknown>;
  } = $props();

  const labelOf = (s: ResolvedSetting) => s.label ?? s.name.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());
  const own = (s: ResolvedSetting) => s.setBy?.id === here;
  const set = (name: string, value: ExtensionSettingValue | undefined) => onset(name, value);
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
      {@const id = `setting-${extension}-${s.name}`}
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
          {:else if s.type === "choice" && s.supplied}
            <SuppliedChoice
              {extension}
              setting={s.name}
              agent={here === "settings" ? undefined : here}
              label={labelOf(s)}
              value={String(s.value ?? "")}
              {disabled}
              onchoose={(value) => set(s.name, value)}
            />
          {:else if s.type === "choice"}
            <Selector
              label={labelOf(s)}
              options={(s.options ?? []).map((option) => ({ value: option, label: option }))}
              bind:value={() => String(s.value ?? ""), (value) => value && set(s.name, value)}
              placeholder="Choose"
              {disabled}
            />
          {:else}
            <input
              class="inline ui-input"
              data-appearance="inline"
              aria-labelledby={id}
              inputmode={s.type === "number" ? "decimal" : undefined}
              value={s.value === undefined ? "" : String(s.value)}
              placeholder="Not set"
              {disabled}
              onchange={(e) => typed(s, e.currentTarget.value)}
              onkeydown={(e) => e.key === "Enter" && e.currentTarget.blur()}
            />
          {/if}
          {#if s.setBy && !own(s)}<span class="from">from {s.setBy.name}</span>
          {:else if own(s) && !readOnly}<button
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
    padding-block: 0;
    text-align: right;
  }
  .inline:focus {
    text-align: left;
  }
  .inline::placeholder {
    color: var(--subtle-foreground);
  }
  /* On a phone the value goes under its label, so neither is squeezed. */
  @media (max-width: 640px) {
    .line {
      flex-wrap: wrap;
      gap: 0.25rem 1rem;
    }
    .value {
      width: 100%;
      justify-content: space-between;
    }
    .inline {
      flex: 1;
      text-align: left;
      padding-left: 0;
    }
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
