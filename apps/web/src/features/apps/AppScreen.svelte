<script lang="ts">
  /**
   * An app as itself (an agent with a home view), at its own address. PiSpark draws its mark, its
   * name and its pages; everything else on screen is the app's. Its pages are the views its own
   * session's extensions offer, the home view first: in the bar where there is room, a bar at the
   * bottom on compact. There is no session name, no reply box and no Details: the app has a
   * session, not a conversation, and what you do to an app lives outside it.
   *
   * Two things PiSpark still shows here, because the frame hides the session they would wait in: a
   * question the app's code asks, and the states where there is no app to draw (it is opening, or
   * it did not open).
   */
  import { setContext } from "svelte";
  import { href } from "../../routes";
  import IdentityMark from "../../lib/ui/IdentityMark.svelte";
  import Screen from "../../shell/Screen.svelte";
  import { layout } from "../../shell/layout.svelte";
  import SessionQuestions from "../workspace/SessionQuestions.svelte";
  import SessionView from "../workspace/SessionView.svelte";
  import type { Session } from "../workspace/session.svelte";
  import { provideSession, useSessions } from "../workspace/session-client.svelte";

  let {
    id,
    view: asked,
    session,
    failed,
  }: {
    /** The app's agent. */
    id: string;
    /** The page the address names; without one, the home page. */
    view?: string;
    /** The app's own session, once it is known. The screen is made again for another. */
    session?: Session;
    /** Why the app's session could not be found or made. */
    failed?: string;
  } = $props();
  // svelte-ignore state_referenced_locally
  if (session) provideSession(session);
  // The frame shows its own session's waiting question at its foot: a conversation the app places for that session does not show it again.
  // svelte-ignore state_referenced_locally
  setContext("questions-docked", session?.id);
  const client = useSessions();
  const agent = $derived(client.agents.items.find((each) => each.id === id));
  // Until the agents are read, nothing says whether this is an app.
  const unknown = $derived(!agent && !session && (client.agents.loading || !client.agents.items.length));
  const name = $derived(agent?.name ?? session?.info?.agent.name ?? "App");
  const home = $derived(agent?.home ?? session?.info?.agent.home);
  const compact = $derived(layout.size === "compact");

  const offers = $derived(session?.views ?? []);
  const pages = $derived([...offers.filter((offer) => offer.key === home), ...offers.filter((offer) => offer.key !== home)]);
  const page = $derived(pages.find((offer) => offer.key === asked) ?? pages.find((offer) => offer.key === home));
  const pageHref = (key: string) => href({ name: "app", id, ...(key === home ? {} : { view: key }) });
  let bar = $state<HTMLElement>();

  // Its session is loaded and no page came: a view may be offered a moment after, so the frame waits a little before saying so.
  const settled = $derived(!!session && !session.opening);
  let waited = $state(false);
  $effect(() => {
    if (!settled || page) return void (waited = false);
    const timer = setTimeout(() => (waited = true), 3000);
    return () => clearTimeout(timer);
  });
  const stopped = $derived(!!failed || (settled && (!!session!.error || !!session!.doc?.readOnly || waited)));
  const stage = $derived(page ? "open" : !unknown && !agent?.home && !session ? "none" : stopped ? "failed" : "opening");

  // What it raised with the person is answered in its session; the frame says so, and where.
  const raised = $derived(session?.info?.raised);

  // Looking at the app reads it, as looking at a session does.
  let visible = $state(typeof document === "undefined" || document.visibilityState === "visible");
  $effect(() => {
    const foreground = () => (visible = document.visibilityState === "visible");
    document.addEventListener("visibilitychange", foreground);
    return () => document.removeEventListener("visibilitychange", foreground);
  });
  $effect(() => {
    if (session && (session.info?.unread || session.info?.notes) && visible) void client.seen(session.id);
  });
</script>

{#snippet tabs()}
  <nav class="pages" aria-label={`${name} pages`}>
    {#each pages as each (each.key)}
      <a class="page" href={pageHref(each.key)} aria-current={each.key === page?.key ? "page" : undefined}>{each.title ?? each.key}</a>
    {/each}
  </nav>
{/snippet}

{#snippet lead()}
  <span class="who"><IdentityMark {name} size="md" /><span class="name" aria-hidden="true">{name}</span></span>
  {#if !compact && page && pages.length > 1}{@render tabs()}{/if}
{/snippet}

<Screen title={name} {lead} flush scroll={false} bind:bar>
  {#if page}
    {#key page.key}<SessionView view={page} {bar} />{/key}
  {:else if stage === "none"}
    <div class="note">
      <p class="note-title">There is no app here</p>
      <p>It may have been removed, or it is no longer an app.</p>
      <a class="ui-button" href={href({ name: "home" })}>Home</a>
    </div>
  {:else if stage === "failed"}
    <div class="note" role="alert">
      <p class="note-title">{name} did not open</p>
      {#if session}
        <p>Its screen could not be loaded. The reason is in its session.</p>
        <a class="ui-button" href={href({ name: "session", id: session.id })}>Open its session</a>
      {:else}
        <p>{failed}</p>
        <a class="ui-button" href={href({ name: "home" })}>Home</a>
      {/if}
    </div>
  {:else}
    <div class="note" role="status"><p>Opening {name}…</p></div>
  {/if}
  {#if session && stage !== "failed"}
    <div class="asks">
      <SessionQuestions />
      {#if raised}
        <p class="raised" role="status">
          <span><strong>{name} needs you:</strong> {raised}</span>
          <a class="link" href={href({ name: "session", id: session.id })}>Answer in its session</a>
        </p>
      {/if}
    </div>
  {/if}
  {#if compact && page && pages.length > 1}<div class="bottom">{@render tabs()}</div>{/if}
</Screen>

<style>
  .who {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
    padding: 0 0.375rem;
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
    margin-left: 0.5rem;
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
  .note {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    padding: 1.5rem;
    text-align: center;
    color: var(--muted-foreground);
    font-size: var(--text-md);
  }
  .note-title {
    color: var(--foreground);
    font-size: var(--text-lg);
    font-weight: 600;
  }
  /* What the app asks sits at the foot of its frame, in the reading column. */
  .asks {
    flex-shrink: 0;
    width: 100%;
    max-width: 46rem;
    margin: 0 auto;
    padding: 0.5rem 1rem 0;
  }
  .asks:empty {
    display: none;
  }
  .raised {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.25rem 1rem;
    margin-bottom: 0.5rem;
    padding: 0.625rem 0.875rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--card);
    font-size: var(--text-sm);
  }
  /* Compact: the app's pages are a bar at the bottom, under the thumb. */
  .bottom {
    flex-shrink: 0;
    border-top: 1px solid var(--border);
    padding-bottom: env(safe-area-inset-bottom);
  }
  .bottom .pages {
    display: flex;
    margin: 0;
    gap: 0;
  }
  .bottom .page {
    flex: 1 0 auto;
    justify-content: center;
    min-height: 3rem;
    border-radius: 0;
  }
  .bottom .page[aria-current="page"] {
    background: transparent;
    box-shadow: inset 0 2px 0 var(--foreground);
  }
</style>
