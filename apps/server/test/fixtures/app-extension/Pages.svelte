<script lang="ts">
  // The app's own navigation: an app draws all of its screen, its pages included. It lists the
  // views its session offers and goes to one through the session; PiSpark keeps the address.
  type View = { key: string; title?: string };
  type Session = { views: View[]; shownView?: string; showView(key?: string): void; info?: { agent: { name: string } } };
  let { session }: { session: Session } = $props();
</script>

<nav class="pages" aria-label={`${session.info?.agent.name ?? "App"} pages`}>
  {#each session.views as view (view.key)}
    <button type="button" aria-current={view.key === session.shownView ? "page" : undefined} onclick={() => session.showView(view.key)}>
      {view.title ?? view.key}
    </button>
  {/each}
</nav>

<style>
  .pages {
    display: flex;
    gap: 0.25rem;
    padding: 0.5rem 0.75rem 0.5rem 3.25rem;
  }
  button[aria-current="page"] {
    font-weight: 700;
    text-decoration: underline;
  }
  /* A narrow box, as on a phone: the pages are a bar at the bottom. */
  @container (max-width: 40rem) {
    .pages {
      position: sticky;
      bottom: 0;
      order: 9;
      margin-top: auto;
      justify-content: space-around;
      padding: 0.5rem;
      border-top: 1px solid currentColor;
      background: var(--background, white);
    }
  }
</style>
