<script lang="ts">
  // An app page whose steps are sessions the app started. It places PiSpark's own conversation for
  // the step that is picked, and can show a second one beside it. The list, the heading and the
  // buttons are this component's; the conversation and its reply box are PiSpark's.
  import type { Component } from "svelte";
  type Row = { id: string; title?: string };
  type Session = { started: Row[]; open(id: string): unknown };
  type Host = {
    call(name: string): Promise<unknown>;
    openSession(id?: string): void;
    Conversation: Component<{ session?: unknown; reply?: boolean }>;
  };
  let { session, host }: { session: Session; host: Host } = $props();
  let picked = $state<string>();
  let both = $state(false);
  const shown = $derived(session.started.find((row) => row.id === picked) ?? session.started[0]);
  const other = $derived(session.started.find((row) => row.id !== shown?.id));
  import Pages from "./Pages.svelte";
</script>

<div class="app">
  <Pages session={session as never} />

  <section class="steps">
    <div class="list">
      <button type="button" onclick={() => void host.call("start")}>Start the steps</button>
      <ul aria-label="Steps">
        {#each session.started as row (row.id)}
          <li><button type="button" aria-pressed={row.id === shown?.id} onclick={() => (picked = row.id)}>{row.title}</button></li>
        {/each}
      </ul>
      <label><input type="checkbox" bind:checked={both} /> Show both</label>
    </div>
    {#if shown}
      <div class="pane">
        <p class="head">
          <strong>{shown.title}</strong><button type="button" onclick={() => host.openSession(shown.id)}>Open {shown.title}</button>
        </p>
        <div class="box"><host.Conversation session={session.open(shown.id)} /></div>
      </div>
    {/if}
    {#if both && other}
      <div class="pane">
        <p class="head"><strong>{other.title}</strong></p>
        <div class="box"><host.Conversation session={session.open(other.id)} /></div>
      </div>
    {/if}
  </section>
</div>

<style>
  .app {
    display: flex;
    flex-direction: column;
    min-height: 100cqh;
    container-type: inline-size;
  }
  /* The page's whole height: a view's area is a size container. */
  .steps {
    display: flex;
    height: 100cqh;
    min-height: 0;
  }
  .list {
    flex: 0 0 12rem;
    padding: 1rem;
    display: grid;
    gap: 0.75rem;
    align-content: start;
  }
  .pane {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    border-left: 1px solid var(--border);
  }
  .head {
    display: flex;
    gap: 0.75rem;
    align-items: center;
    padding: 0.5rem 1rem;
    border-bottom: 1px solid var(--border);
  }
  .box {
    flex: 1;
    min-height: 0;
  }
  button {
    padding: 0.25rem 0.625rem;
    border: 1px solid currentColor;
    border-radius: 0.5rem;
  }
  button[aria-pressed="true"] {
    font-weight: 700;
  }
</style>
