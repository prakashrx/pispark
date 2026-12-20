<script lang="ts">
  /**
   * The one model picker: the person's own models, grouped by provider, with thinking for the chosen
   * one underneath. New session, Details, the agent page and a read-only session all use it; only
   * what "not picked" means differs (`follow`: the default, or the agent's model). The model `follow`
   * names is one line, marked, not two: choosing it follows again.
   */
  import type { ModelChoice } from "../../../../server/src/contract/provider-protocol";
  import type { ThinkingLevel } from "../../../../server/src/contract/agent-protocol";
  import Selector from "../../lib/ui/Selector.svelte";
  import Segmented from "../../lib/ui/Segmented.svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import { modelKey, sameModel, type PickableModel } from "../settings/provider-client.svelte";
  import { useSessions } from "./session-client.svelte";
  import { THINKING_WORDS } from "./session-presentation";

  let {
    value = $bindable(""),
    thinking,
    onthinking,
    follow,
    label = "Model",
    display = "compact",
    disabled = false,
    class: className = "",
  }: {
    /** The picked model as `modelKey`; empty when following `follow`. */
    value?: string;
    /** The level shown for the chosen model; leave out where thinking isn't chosen here. */
    thinking?: ThinkingLevel;
    onthinking?: (level: ThinkingLevel) => void;
    /** What "not picked" means here and the model it comes to; none where a model is always picked. */
    follow?: { label: string; model?: ModelChoice; broken?: boolean };
    label?: string;
    display?: "compact" | "field";
    disabled?: boolean;
    class?: string;
  } = $props();
  const sessions = useSessions();
  const providers = $derived(sessions.providers);
  const picked = $derived(value ? (JSON.parse(value) as ModelChoice) : undefined);
  /** The model a session would run: the picked one, or the one `follow` comes to. */
  const current = $derived(picked ?? follow?.model);
  const shown = $derived(current ? providers.pickable(current) : undefined);
  const levels = $derived(shown?.levels.length && shown.levels.some((l) => l !== "off") ? shown.levels : []);
  const tag = (model: ModelChoice) =>
    follow && sameModel(follow.model, model)
      ? follow.broken
        ? `! ${follow.label}, not available`
        : follow.label
      : !follow && sameModel(providers.catalog.defaultModel, model)
        ? "Default"
        : undefined;
  const option = (model: PickableModel, group: string) => ({
    value: modelKey(model),
    label: model.name,
    group,
    detail: tag(model) ?? (model.available ? undefined : "! Not available"),
  });
  const options = $derived([
    // One a session or agent names that isn't among the person's models still shows, so nothing breaks.
    ...(current && !providers.yours.some((m) => sameModel(m, current)) ? [option(providers.pickable(current), "Not in your models")] : []),
    ...providers.yours.map((m) => option(m, m.providerName)),
  ]);
  /** Selecting the model `follow` comes to follows again; any other is picked. */
  const selected = {
    get value() {
      return current ? modelKey(current) : "";
    },
    set value(next: string) {
      value = follow?.model && next === modelKey(follow.model) ? "" : next;
    },
  };
</script>

{#snippet thinkingFooter()}
  <div class="thinking">
    <span class="thinking-label"><Icon name="thought" class="w-3.5 h-3.5" />Thinking</span>
    <Segmented
      label="Thinking"
      options={levels.map((l) => ({ value: l, label: l === "xhigh" ? "X-high" : (THINKING_WORDS[l] ?? l) }))}
      value={thinking ?? "off"}
      onchange={(level) => onthinking?.(level as ThinkingLevel)}
    />
  </div>
{/snippet}

<Selector
  {label}
  {options}
  bind:value={selected.value}
  searchable={options.length > 6 && "on-demand"}
  footer={onthinking && levels.length ? thinkingFooter : undefined}
  {display}
  {disabled}
  class={className}
  placeholder="Choose a model"
  emptyText="No models chosen yet"
>
  {#snippet children()}
    <Icon name="model" class="w-3.5 h-3.5 shrink-0" />
    {#if follow?.broken && !value}<span aria-hidden="true">!</span>{/if}
    <span class="max-w-44 truncate" title={shown ? `${shown.name} · ${shown.providerName}` : undefined}>
      {shown?.name ?? "Choose a model"}
    </span>
    {#if thinking && levels.length && thinking !== "off"}<span class="level">· {THINKING_WORDS[thinking] ?? thinking}</span>{/if}
    <Icon name="chevronDown" class="w-3 h-3 opacity-60 shrink-0" />
  {/snippet}
  {#snippet actions()}
    <a class="manage" href="#/settings/providers">Manage models</a>
  {/snippet}
</Selector>

<style>
  .level {
    opacity: 0.7;
    white-space: nowrap;
  }
  .thinking {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
  }
  /* One quiet row for up to seven levels. */
  .thinking :global(.segmented) {
    flex-wrap: nowrap;
    width: 100%;
  }
  .thinking :global(.segment) {
    flex: 1;
  }
  .thinking :global(.segment span) {
    width: 100%;
    padding: 0.3125rem 0.375rem;
    text-align: center;
    font-size: var(--text-xs);
  }
  .thinking-label {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .manage {
    display: inline-flex;
    align-items: center;
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--interactive-text);
  }
  .manage:hover {
    text-decoration: underline;
  }
</style>
