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
    padding: 0.25rem 0;
    color: #6c6f7e;
    cursor: pointer;
  }
  button[aria-current="page"] {
    color: #1a1c24;
    font-weight: 550;
  }
  button:focus-visible {
    outline: 2px solid #3b4fd8;
    outline-offset: 2px;
  }
</style>
