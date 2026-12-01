<script lang="ts">
  /**
   * One app's frame in a box (see AppPart): its mark and name, its pages, the page shown, and at
   * its foot a question its code asks. What an app's own screen has, drawn for the box's size
   * instead of the window's.
   */
  import { setContext, untrack } from "svelte";
  import IdentityMark from "../../lib/ui/IdentityMark.svelte";
  import type { Session } from "../workspace/session.svelte";
  import { provideSession, useSessions } from "../workspace/session-client.svelte";
  import AppBody from "./AppBody.svelte";
  import { AppFrame, type AppStage } from "./app-frame.svelte";

  let {
    id,
    session,
    failed,
    why,
    onstage,
  }: { id: string; session?: Session; failed?: string; why?: string; onstage?: (stage: AppStage, problem?: string) => void } = $props();
  // Everything inside draws the app's own session, whichever session the screen around it is.
  // svelte-ignore state_referenced_locally
  if (session) provideSession(session);
  // svelte-ignore state_referenced_locally
  setContext("questions-docked", session?.id);
  const client = useSessions();
  // Its page is kept here: a placed app has no address of its own to name one.
  let asked = $state<string>();
  const frame = new AppFrame(client, () => ({ id, asked, session, failed, why }));
  const name = $derived(frame.name);
  const pages = $derived(frame.pages);
  const page = $derived(frame.page);
  let bar = $state<HTMLElement>();
  // The component that placed it hears how it stands, to say more around it than the box does.
  $effect(() => {
    const stage = frame.stage;
    const problem = frame.problem;
    untrack(() => onstage?.(stage, problem));
  });
  // Followed as on its own screen for as long as it is drawn here, and its pages change here.
  $effect(() => session?.attend());
  $effect(() => {
    if (!session) return;
    return client.place(session.id, { view: () => frame.page?.key, show: (key) => (asked = key) });
  });
</script>

<section class="app-part" aria-label={name}>
  <header class="bar">
    <span class="who"><IdentityMark {name} size="md" /><span class="name">{name}</span></span>
    {#if page && pages.length > 1}
      <nav class="pages" aria-label={`${name} pages`}>
        {#each pages as each (each.key)}
          <button type="button" class="page" aria-current={each.key === page.key ? "page" : undefined} onclick={() => (asked = each.key)}>
            {each.title ?? each.key}
          </button>
        {/each}
      </nav>
    {/if}
    <div class="own" bind:this={bar}></div>
  </header>
  <div class="body"><AppBody {frame} {session} {failed} {bar} placed /></div>
</section>

<style>
  .app-part {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    min-width: 0;
    background: var(--background);
    /* Sized from its own box, not the window's: a narrow box shows the app as a phone does. */
    container-type: size;
    position: relative;
  }
  .bar {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 3rem;
    padding: 0 0.75rem;
    border-bottom: 1px solid var(--border);
  }
  .who {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
  }
  .name {
    font-size: var(--text-base);
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .pages {
    display: inline-flex;
    gap: 0.125rem;
    min-width: 0;
    overflow-x: auto;
  }
  .page {
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    min-height: 2rem;
    padding: 0 0.75rem;
    border-radius: var(--radius-sm);
    font-size: var(--text-sm);
    color: var(--muted-foreground);
    white-space: nowrap;
  }
  .page:hover {
    background: var(--accent);
    color: var(--foreground);
  }
  .page[aria-current="page"] {
    background: var(--muted);
    color: var(--foreground);
    font-weight: 600;
  }
  /* The page's own controls, at the end of the bar. */
  .own {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 0.375rem;
    flex: 1;
    min-width: 0;
  }
  .body {
    flex: 1;
    min-height: 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  /* A narrow box: the app's pages are a bar at the bottom, under the thumb, as on a phone. */
  @container (max-width: 40rem) {
    .app-part:has(.pages) .body {
      margin-bottom: 3rem;
    }
    .pages {
      position: absolute;
      inset: auto 0 0 0;
      display: flex;
      gap: 0;
      border-top: 1px solid var(--border);
      background: var(--background);
    }
    .page {
      flex: 1 0 auto;
      justify-content: center;
      min-height: 3rem;
      border-radius: 0;
    }
    .page[aria-current="page"] {
      background: transparent;
      box-shadow: inset 0 2px 0 var(--foreground);
    }
  }
</style>
