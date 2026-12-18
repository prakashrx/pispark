<script lang="ts">
  import type { Host } from "@pispark/extension";

  let { count, host }: { count: number; host: Host } = $props();
  let problem = $state("");
  // A call can fail (the session closed, the extension threw): say so instead of failing silently.
  const call = (name: string, data?: unknown) =>
    host.call(name, data).then(
      () => (problem = ""),
      (error: Error) => (problem = error.message),
    );
</script>

<div class="counter">
  <span aria-live="polite">Count <b>{count}</b></span>
  <button type="button" onclick={() => call("add", 1)}>Add one</button>
  {#if count}<button type="button" onclick={() => call("reset")}>Reset</button>{/if}
  {#if problem}<span class="problem" role="alert">{problem}</span>{/if}
</div>

<style>
  .counter {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    font-size: var(--text-sm);
    color: var(--muted-foreground);
  }
  b {
    color: var(--foreground);
    font-variant-numeric: tabular-nums;
  }
  button {
    color: var(--interactive-text);
    font-weight: 500;
  }
  .problem {
    color: var(--danger-foreground);
  }
</style>
