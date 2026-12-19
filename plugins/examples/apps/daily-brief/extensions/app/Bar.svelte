<script lang="ts">
  import type { Session } from "@pispark/extension";
  import type { Snippet } from "svelte";

  /** The app's bar on every page: its mark, its pages, and what the page puts at the end. */
  let { session, children }: { session: Session; children?: Snippet } = $props();
</script>

<header>
  <span class="brand"><span class="mark" aria-hidden="true"></span><span class="name">Daily brief</span></span>
  <nav aria-label="Pages">
    {#each session.views as view (view.key)}
      <button type="button" aria-current={view.key === session.shownView ? "page" : undefined} onclick={() => session.showView(view.key)}>
        {view.title}
      </button>
    {/each}
  </nav>
  <span class="end">{@render children?.()}</span>
</header>

<style>
  header {
    display: flex;
    align-items: center;
    gap: 1.125rem;
    padding: 1.125rem 0;
    font-size: 0.875rem;
    color: var(--mute);
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    color: var(--ink);
    font-weight: 650;
    font-size: 1.0625rem;
  }
  .mark {
    width: 1.75rem;
    height: 1.75rem;
    border-radius: 0.5rem;
    background: linear-gradient(160deg, #ffb36b, #e2582a);
    position: relative;
    overflow: hidden;
  }
  .mark::before {
    content: "";
    position: absolute;
    left: 7px;
    top: 12px;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: #fff;
  }
  .mark::after {
    content: "";
    position: absolute;
    left: 4px;
    right: 4px;
    top: 19px;
    height: 2.5px;
    background: #fff;
    box-shadow: 0 0 0 2px #ec7a3f;
  }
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
    color: inherit;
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
  .end {
    margin-left: auto;
  }
  @container (max-width: 40rem) {
    header {
      padding: 1rem 0 0.25rem 2.75rem;
      flex-wrap: wrap;
      row-gap: 0.25rem;
    }
    .name {
      display: none;
    }
    .end {
      flex-basis: 100%;
      margin: 0;
    }
  }
</style>
