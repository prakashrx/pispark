<script lang="ts">
  /**
   * What an app's frame holds under its bar (see AppFrame): the page, or the state where there is
   * no app to draw (it is opening, or it did not open), and at its foot what PiSpark still shows
   * because the frame hides the session it would wait in: a question the app's code asks.
   */
  import { href } from "../../routes";
  import SessionQuestions from "../workspace/SessionQuestions.svelte";
  import SessionView from "../workspace/SessionView.svelte";
  import type { Session } from "../workspace/session.svelte";
  import type { AppFrame } from "./app-frame.svelte";

  let {
    frame,
    session,
    failed,
    bar,
    placed = false,
  }: {
    frame: AppFrame;
    session?: Session;
    failed?: string;
    /** Where the page may put its own controls. */
    bar?: HTMLElement;
    /** Drawn inside another screen, which has its own way home. */
    placed?: boolean;
  } = $props();
  const name = $derived(frame.name);
</script>

{#if frame.stage === "open" && frame.page}
  {#key frame.page.key}<SessionView view={frame.page} {bar} />{/key}
{:else if frame.stage === "none"}
  <div class="note">
    <p class="note-title">There is no app here</p>
    <p>It may have been removed, or it is no longer an app.</p>
    {#if !placed}<a class="ui-button" href={href({ name: "home" })}>Home</a>{/if}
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
      {#if !placed}<a class="ui-button" href={href({ name: "home" })}>Home</a>{/if}
    {/if}
  </div>
{:else}
  <div class="note" role="status"><p>Opening {name}…</p></div>
{/if}
{#if session && frame.stage !== "failed"}
  <div class="asks">
    <SessionQuestions />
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
</style>
