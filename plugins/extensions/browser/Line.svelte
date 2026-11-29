<script lang="ts">
  /**
   * One quiet line above the reply box while the session has a page: where its browser is, and a way
   * to it in one tap. It steps aside while the Browser view is the one on screen.
   */
  type Session = { shownView?: string; showView: (key?: string) => void };
  let { url = "", asleep = false, session }: { url?: string; asleep?: boolean; session: Session } = $props();
  const where = $derived(url.replace(/^https?:\/\//, "").replace(/\/$/, ""));
</script>

{#if session.shownView !== "browser"}
  <button type="button" class="line" title="Show the browser" onclick={() => session.showView("browser")}>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
    </svg>
    <span class="where">{where}</span>
    <span class="state">· {asleep ? "Asleep" : "Live"}</span>
    <svg class="go" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
      <path d="m9 18 6-6-6-6" />
    </svg>
  </button>
{/if}

<style>
  /* A line of text, not a box: it sits above the reply box as the "Opened" line sits in the conversation. */
  .line {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    max-width: 100%;
    padding: 0.125rem 0.375rem;
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--muted-foreground);
    font: inherit;
    font-size: 0.8125rem;
    text-align: left;
    cursor: pointer;
  }
  .line:hover {
    color: var(--foreground);
  }
  .line:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 1px;
  }
  .where {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .state {
    flex: none;
    color: var(--subtle-foreground, var(--muted-foreground));
  }
  svg {
    flex: none;
    width: 0.95rem;
    height: 0.95rem;
  }
  svg.go {
    width: 0.8rem;
    height: 0.8rem;
  }
  @media (pointer: coarse) {
    .line {
      min-height: 2.75rem;
    }
  }
</style>
