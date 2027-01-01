<script lang="ts">
  /**
   * What an app shows (see AppFrame): its page, which it draws whole, or the state where there is
   * no app to draw (it is opening, or it did not open), and at its foot, while one is open, what
   * only PiSpark can show because the app's session is not on screen: a question the app's code
   * asks, its request to stay awake, and something it raised.
   */
  import { href } from "../../routes";
  import HoldAsk from "../workspace/HoldAsk.svelte";
  import SessionQuestions from "../workspace/SessionQuestions.svelte";
  import SessionView from "../workspace/SessionView.svelte";
  import type { Session } from "../workspace/session.svelte";
  import type { AppFrame } from "./app-frame.svelte";

  let {
    frame,
    session,
    failed,
    placed = false,
  }: {
    frame: AppFrame;
    session?: Session;
    failed?: string;
    /** Drawn inside another screen, which has its own way home. */
    placed?: boolean;
  } = $props();
  const name = $derived(frame.name);
</script>

{#if frame.stage === "open" && frame.page}
  {#key frame.page.key}<SessionView view={frame.page} />{/key}
{:else if frame.stage === "none"}
  <div class="note">
    <p class="note-title">There is no app here</p>
    <p>It may have been removed, or it is no longer an app.</p>
    {#if !placed}<a class="ui-button" href={href({ name: "apps" })}>Apps</a>{/if}
  </div>
{:else if frame.stage === "failed"}
  <div class="note" role="alert">
    <p class="note-title">{name} did not open</p>
    {#if frame.problem}
      <p>Its code did not load.</p>
      <p class="why">{frame.problem}</p>
      {#if session && !placed}<a class="ui-button" href={href({ name: "session", id: session.id })}>Open its session</a>{/if}
    {:else if session}
      <p>Its screen could not be loaded. The reason is in its session.</p>
      <a class="ui-button" href={href({ name: "session", id: session.id })}>Open its session</a>
    {:else}
      <p>{failed}</p>
      {#if !placed}<a class="ui-button" href={href({ name: "apps" })}>Apps</a>{/if}
    {/if}
  </div>
{:else}
  <div class="note" role="status"><p>Opening {name}…</p></div>
{/if}
{#if session && frame.stage !== "failed" && (session.doc?.extensions.dialogs.some((dialog) => dialog.kind !== "own") || session.doc?.holdAsked || frame.raised)}
  <div class="asks">
    <SessionQuestions />
    {#if session.doc?.holdAsked}<div class="hold"><HoldAsk app /></div>{/if}
    {#if frame.raised}
      <p class="raised" role="status">
        <span><strong>{name} needs you:</strong> {frame.raised}</span>
        <a class="link" href={href({ name: "session", id: session.id })}>Answer in its session</a>
      </p>
    {/if}
  </div>
{/if}

<style>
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
  /* The loader's own words: read as code, and wrapped. */
  .why {
    max-width: 100%;
    padding: 0.5rem 0.75rem;
    border-radius: var(--radius-sm);
    background: var(--muted);
    color: var(--foreground);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    overflow-wrap: anywhere;
    text-align: left;
  }
  /* What the app asks, over its foot while it is open: PiSpark's own, on any app's colours. */
  .asks {
    flex-shrink: 0;
    position: sticky;
    bottom: 0;
    z-index: 5;
    width: min(46rem, 100%);
    box-sizing: border-box;
    margin: 0 auto;
    padding: 0.625rem 0.75rem calc(0.25rem + env(safe-area-inset-bottom));
    border: 1px solid var(--border);
    border-bottom: 0;
    border-radius: var(--radius-lg) var(--radius-lg) 0 0;
    background: var(--background);
    color: var(--foreground);
    box-shadow: 0 -8px 30px rgb(0 0 0 / 0.22);
  }
  .asks:empty {
    display: none;
  }
  .hold {
    margin-bottom: 0.5rem;
    padding: 0.625rem 0.875rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--card);
    font-size: var(--text-sm);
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
</style>
