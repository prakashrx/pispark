<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import type { IconName } from "../../lib/ui/icons";

  /**
   * One quiet line in the conversation that opens into what is under it: thinking, a run of tool
   * calls, the changes to a file. An icon (a spinner while `working`), the words, a chevron.
   */
  let {
    open = $bindable(false),
    icon,
    working = false,
    controls,
    children,
  }: { open?: boolean; icon: IconName; working?: boolean; controls?: string; children: Snippet } = $props();
</script>

<button type="button" class="line-toggle" aria-expanded={open} aria-controls={controls} onclick={() => (open = !open)}>
  <span class="line-mark">
    {#if working}<span class="line-spinner" aria-hidden="true"></span>{:else}<Icon name={icon} class="line-icon" />{/if}
  </span>
  {@render children()}
  <span class="line-mark"><Icon name="chevronRight" class={open ? "line-chevron open" : "line-chevron"} /></span>
</button>

<style>
  .line-toggle {
    display: inline-flex;
    align-items: flex-start;
    gap: 0.5rem;
    max-width: 100%;
    min-width: 0;
    padding: 0.125rem 0.375rem 0.125rem 0;
    border: none;
    border-radius: var(--radius-sm);
    background: none;
    font: inherit;
    font-size: 0.875rem;
    line-height: 1.5;
    color: var(--muted-foreground);
    cursor: pointer;
    text-align: left;
    transition: color 0.12s;
  }
  .line-toggle:hover {
    color: var(--foreground);
  }
  /* Marks sit on the first line when the words wrap. */
  .line-mark {
    display: inline-flex;
    align-items: center;
    height: 1lh;
    flex: none;
  }
  .line-toggle :global(.line-icon) {
    width: 0.95rem;
    height: 0.95rem;
    flex: none;
  }
  .line-spinner {
    width: 0.8rem;
    height: 0.8rem;
    margin: 0 0.075rem;
    flex: none;
    border: 2px solid var(--border);
    border-top-color: var(--interactive);
    border-radius: 50%;
    animation: line-spin 0.8s linear infinite;
  }
  @keyframes line-spin {
    to {
      transform: rotate(360deg);
    }
  }
  .line-toggle :global(.line-chevron) {
    width: 0.8rem;
    height: 0.8rem;
    flex: none;
    color: var(--subtle-foreground);
    transition: transform 0.15s;
  }
  .line-toggle :global(.line-chevron.open) {
    transform: rotate(90deg);
  }
</style>
