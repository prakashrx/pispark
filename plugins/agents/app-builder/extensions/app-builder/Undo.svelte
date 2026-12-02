<script lang="ts">
  /**
   * Over the reply box once App Builder's turn changed the app: Undo, which puts the app back as it
   * was before that turn. Gone while the next turn runs, and once used.
   */
  let { name = "", host }: { name?: string; host: { call: (name: string, data?: unknown) => Promise<unknown> } } = $props();
  let busy = $state(false);
  let error = $state("");
  const undo = async () => {
    if (busy) return;
    busy = true;
    error = "";
    try {
      await host.call("undo");
    } catch (failure) {
      error = (failure as Error).message || "That did not work.";
    } finally {
      busy = false;
    }
  };
</script>

<div class="undo" role="status">
  <span class="what"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>{name || "The app"} changed</span>
  <button type="button" class="button" disabled={busy} onclick={undo}>{busy ? "Undoing…" : "Undo this change"}</button>
  {#if error}<span class="error" role="alert">{error}</span>{/if}
</div>

<style>
  .undo {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.375rem 0.5rem;
    font-family: var(--font-sans);
    font-size: var(--text-sm);
    color: var(--muted-foreground);
  }
  .what {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    margin-right: 0.25rem;
  }
  svg {
    width: 1rem;
    height: 1rem;
    fill: none;
    stroke: currentColor;
    stroke-width: 2.2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .button {
    display: inline-flex;
    align-items: center;
    min-height: 2rem;
    padding: 0 0.75rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--background);
    color: var(--foreground);
    font: inherit;
    cursor: pointer;
  }
  .button:hover:not(:disabled) {
    background: var(--accent);
  }
  .button:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 2px;
  }
  .button:disabled {
    opacity: 0.6;
    cursor: default;
  }
  .error {
    color: var(--destructive);
  }
</style>
