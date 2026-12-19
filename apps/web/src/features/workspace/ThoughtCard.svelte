<script lang="ts">
  import type { Snippet } from "svelte";
  import LineToggle from "./LineToggle.svelte";
  /** `label`: an extension's name for collapsed thinking (Pi's setHiddenThinkingLabel). */
  let { children, label = "Thinking" }: { children: Snippet; label?: string } = $props();
  let expanded = $state(false);
</script>

<div class="thought">
  <LineToggle bind:open={expanded} icon="thought"><span>{label}</span></LineToggle>
  {#if expanded}
    <div class="thought-body">
      {@render children()}
    </div>
  {/if}
</div>

<style>
  .thought {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.375rem;
    min-width: 0;
  }
  .thought-body {
    align-self: stretch;
    margin-left: 0.45rem;
    padding: 0.125rem 0 0.125rem 0.9rem;
    border-left: 2px solid var(--border);
    font-size: 0.9375rem;
    color: var(--muted-foreground);
    line-height: 1.7;
    overflow-wrap: anywhere;
  }
  /* Thinking reads quieter than the reply it leads to. */
  .thought-body :global(.prose) {
    font-size: inherit;
    line-height: inherit;
    color: inherit;
  }
</style>
