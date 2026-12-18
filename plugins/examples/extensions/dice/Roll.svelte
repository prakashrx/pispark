<script lang="ts">
  /**
   * One call of `dice_roll`. `data` is the call: its arguments, its status, what it reported so far
   * (`progress`) and its result, with the tool's own `details`.
   */
  let {
    data,
  }: {
    data: {
      args?: { count?: number };
      status?: string;
      progress?: { details?: { faces?: number[] } };
      result?: { details?: { faces?: number[] } };
    };
  } = $props();
  const faces = $derived(data.result?.details?.faces ?? data.progress?.details?.faces ?? []);
  const pending = $derived(Math.max(0, (data.args?.count ?? 0) - faces.length));
  const PIPS = ["", "⚀", "⚁", "⚂", "⚃", "⚄", "⚅"];
</script>

<div class="roll" aria-label={`Dice: ${faces.join(", ") || "rolling"}`}>
  {#each faces as face, index (index)}<span class="die">{PIPS[face]}</span>{/each}
  {#each Array(pending) as _, index (index)}<span class="die rolling" aria-hidden="true">⚀</span>{/each}
  {#if data.status === "error"}<span class="failed">The roll failed.</span>{/if}
</div>

<style>
  .roll {
    display: flex;
    gap: 0.25rem;
    align-items: center;
    font-size: 2rem;
    line-height: 1;
  }
  .rolling {
    opacity: 0.3;
    animation: spin 0.6s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .failed {
    font-size: var(--text-sm);
    color: var(--danger-foreground);
  }
  @media (prefers-reduced-motion: reduce) {
    .rolling {
      animation: none;
    }
  }
</style>
