<script lang="ts">
  /**
   * A choice whose options the extension gives (`pispark.settings.choices`): asked for when shown
   * (from the agent's own extension on its page), then searchable and grouped as the extension
   * groups them. A kept value the list no longer has reads as unavailable (Selector says so).
   */
  import Selector from "../../lib/ui/Selector.svelte";
  import { requestJson } from "../workspace/transport";
  import type { Choice } from "../../../../server/src/contract/extension";

  let {
    extension,
    setting,
    agent,
    label,
    value,
    disabled = false,
    onchoose,
  }: {
    extension: string;
    setting: string;
    /** The agent whose page this is; Settings' own list otherwise. */
    agent?: string;
    label: string;
    value: string;
    disabled?: boolean;
    onchoose: (value: string) => void;
  } = $props();

  let choices = $state<Choice[]>();
  let failed = $state(false);
  /** Asking again (Try again) asks afresh. */
  let asked = $state(0);
  $effect(() => {
    void asked;
    const path = `/api/extensions/${encodeURIComponent(extension)}/choices/${encodeURIComponent(setting)}${agent ? `?agent=${encodeURIComponent(agent)}` : ""}`;
    const stop = new AbortController();
    choices = undefined;
    failed = false;
    requestJson<{ choices: Choice[] }>(path, { signal: stop.signal }, { timeout: 20_000 }).then(
      (answer) => (choices = answer.choices),
      () => !stop.signal.aborted && (failed = true),
    );
    // A newer question (or leaving) makes an older answer moot.
    return () => stop.abort();
  });
</script>

<Selector
  {label}
  options={choices ?? (value ? [{ value, label: value }] : [])}
  bind:value={() => value, (next) => next && next !== value && onchoose(next)}
  searchable={(choices?.length ?? 0) > 8}
  loading={!choices && !failed}
  placeholder="Choose"
  emptyText="Nothing to choose from yet"
  {disabled}
/>
{#if failed}<p class="failed" role="alert">
    Couldn't load the choices. <button type="button" onclick={() => asked++}>Try again</button>
  </p>{/if}

<style>
  .failed {
    font-size: var(--text-xs);
    color: var(--danger-foreground);
  }
  .failed button {
    color: var(--interactive-text);
  }
  .failed button:hover {
    text-decoration: underline;
  }
</style>
