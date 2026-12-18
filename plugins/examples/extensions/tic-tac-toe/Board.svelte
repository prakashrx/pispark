<script lang="ts">
  import type { Host, Session } from "@pispark/extension";

  let {
    board,
    won,
    full,
    turn,
    host,
    session,
  }: { board: string[]; won: string; full: boolean; turn: string; host: Host; session: Session } = $props();
  // Only a view has a bar; a placement elsewhere gets none.
  const bar = host.bar ?? (() => {});
  const thinking = $derived(turn === "O" && session.doc?.status === "running");
  const line = $derived(
    won ? `${won === "X" ? "You win" : "The agent wins"}.` : full ? "A draw." : turn === "X" ? "Your turn." : "The agent's turn.",
  );
  let problem = $state("");
  const play = (cell: number) =>
    host.call("play", cell).then(
      () => (problem = ""),
      (error: Error) => (problem = error.message),
    );
</script>

<!-- `host.bar` puts the view's own controls in the panel's bar: one row of controls, not two. -->
<div use:bar class="bar">
  <button type="button" onclick={() => host.call("restart")}>New game</button>
</div>

<div class="view">
  <p aria-live="polite">{thinking ? "The agent is thinking…" : line}</p>
  <div class="grid" role="grid" aria-label="Board">
    {#each board as cell, index (index)}
      <button
        type="button"
        role="gridcell"
        aria-label={`Square ${index}${cell ? `, ${cell}` : ""}`}
        disabled={!!cell || turn !== "X"}
        onclick={() => play(index)}
      >
        {cell}
      </button>
    {/each}
  </div>
  {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
</div>

<style>
  .bar {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    width: 100%;
  }
  .bar button {
    color: var(--interactive-text);
    font-size: var(--text-sm);
  }
  /* The view lays itself out for the width it is given: the same view shows narrow and wide. */
  .view {
    box-sizing: border-box;
    width: 100%;
    max-width: 24rem;
    margin: 0 auto;
    padding: 1.5rem 1rem;
    text-align: center;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 0.5rem;
    margin-top: 1rem;
  }
  .grid button {
    aspect-ratio: 1;
    border-radius: var(--radius-lg);
    background: var(--muted);
    font-size: 2rem;
    font-weight: 600;
    color: var(--foreground);
  }
  .grid button:not(:disabled):hover {
    background: var(--accent);
  }
  .problem {
    color: var(--danger-foreground);
    font-size: var(--text-sm);
  }
</style>
