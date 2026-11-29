<script lang="ts">
  /**
   * A page the agent opened, as one quiet line in the conversation. While the session's browser is
   * there, the line opens it.
   */
  type Part = { type: string; text?: string };
  type Call = {
    args?: { url?: string };
    status: "running" | "done" | "error" | "blocked" | "unfinished";
    result?: { details?: { url?: string; size?: string; problems?: number }; parts?: Part[] };
  };
  type Session = { views: { key: string }[]; showView: (key?: string) => void };
  let { data, session }: { data: Call; session: Session } = $props();

  const told = $derived(data.result?.details);
  const where = $derived((told?.url ?? data.args?.url ?? "a page").replace(/^https?:\/\//, "").replace(/\/$/, ""));
  const words = $derived(
    [
      `Opened ${where}`,
      told?.size && `${told.size} size`,
      told?.problems && `${told.problems} ${told.problems === 1 ? "problem" : "problems"}`,
    ]
      .filter(Boolean)
      .join(" · "),
  );
  const there = $derived(session.views.some((view) => view.key === "browser"));
  const why = $derived(
    data.result?.parts
      ?.find((part) => part.type === "text")
      ?.text?.split("\n")[0]
      ?.trim(),
  );
</script>

{#snippet line()}
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
  </svg>
  <span class="words">{words}</span>
{/snippet}

{#if data.status === "running"}
  <p class="opened"><span class="spinner" aria-hidden="true"></span><span class="words">Opening {where}…</span></p>
{:else if data.status === "done" && there}
  <button type="button" class="opened" title="Show the browser" onclick={() => session.showView("browser")}>
    {@render line()}
    <svg class="go" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
      <path d="m9 18 6-6-6-6" />
    </svg>
  </button>
{:else if data.status === "done"}
  <p class="opened">{@render line()}</p>
{:else}
  <p class="opened">
    <span class="words">
      Could not open {where}{#if data.status === "error" && why}: {why}{/if}
    </span>
  </p>
{/if}

<style>
  .opened {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    max-width: 100%;
    margin: 0;
    padding: 0.125rem 0.375rem 0.125rem 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: none;
    font: inherit;
    font-size: 0.875rem;
    color: var(--muted-foreground);
    text-align: left;
  }
  button.opened {
    cursor: pointer;
  }
  button.opened:hover {
    color: var(--foreground);
  }
  button.opened:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 1px;
  }
  .words {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  svg {
    flex: none;
    width: 0.95rem;
    height: 0.95rem;
  }
  svg.go {
    width: 0.8rem;
    height: 0.8rem;
    color: var(--subtle-foreground);
  }
  .spinner {
    flex: none;
    width: 0.8rem;
    height: 0.8rem;
    border: 2px solid var(--border);
    border-top-color: var(--interactive);
    border-radius: 50%;
    animation: opened-spin 0.8s linear infinite;
  }
  @keyframes opened-spin {
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .spinner {
      animation: none;
    }
  }
</style>
