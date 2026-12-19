<script lang="ts">
  import type { Session } from "@pispark/extension";

  /** The app's own way between its pages: PiSpark keeps the address, so Back and a reload land here. */
  let { session }: { session: Session } = $props();
</script>

<nav aria-label="Pages">
  {#each session.views as view (view.key)}
    <button type="button" aria-current={view.key === session.shownView ? "page" : undefined} onclick={() => session.showView(view.key)}>
      {view.title}
    </button>
  {/each}
</nav>

<style>
  nav {
    display: flex;
    gap: 1rem;
  }
  button {
    font: inherit;
    background: none;
    border: 0;
    min-height: 2.75rem;
    padding: 0;
    color: var(--mute);
    cursor: pointer;
  }
  button[aria-current="page"] {
    color: var(--ink);
    font-weight: 550;
  }
  button:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
</style>
