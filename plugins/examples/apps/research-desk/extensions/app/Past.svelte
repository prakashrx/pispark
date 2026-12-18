<script lang="ts">
  import type { Host, Session } from "@pispark/extension";
  import Nav from "./Nav.svelte";

  interface Row {
    id: string;
    question: string;
    asked: string;
    status: string;
    sample?: true;
  }
  let { questions, current, host, session }: { questions: Row[]; current?: string; host: Host; session: Session } = $props();

  const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  const state = (row: Row) => (row.sample ? "Sample" : ({ done: "Report", failed: "Failed" }[row.status] ?? "Researching"));
  async function open(id: string) {
    await host.call("choose", id);
    session.showView("desk");
  }
</script>

<div class="app">
  <div class="page">
    <header class="bar">
      <span class="brand name">Research desk</span>
      <Nav {session} />
    </header>
    <h1>Past questions</h1>
    {#if questions.length}
      <ul>
        {#each questions as row (row.id)}
          <li class:current={row.id === current}>
            <button type="button" class="q" onclick={() => open(row.id)}>{row.question}</button>
            <span class="meta">{state(row)} · {when(row.asked)}</span>
            <button type="button" class="remove" aria-label={`Remove “${row.question}”`} onclick={() => host.call("remove", row.id)}>
              Remove
            </button>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="empty">Nothing asked yet.</p>
    {/if}
  </div>
</div>

<style>
  .app {
    min-height: 100cqh;
    container-type: inline-size;
    background: #f5f4f0;
    color: #1a1c24;
    font:
      15px/1.5 Inter,
      system-ui,
      "Segoe UI",
      sans-serif;
  }
  .page {
    max-width: 52rem;
    margin: 0 auto;
    padding: 0 2.5rem 4rem;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 1.125rem;
    padding: 1.125rem 0;
    font-size: 0.875rem;
  }
  .brand {
    font-weight: 650;
    font-size: 1.0625rem;
  }
  h1 {
    font-family: "Iowan Old Style", "Source Serif 4", Georgia, serif;
    font-weight: 500;
    font-size: 2rem;
    margin: 1rem 0 1.25rem;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  li {
    display: grid;
    grid-template-columns: 1fr auto auto;
    gap: 1rem;
    align-items: baseline;
    padding: 0.875rem 0;
    border-top: 1px solid #e2e0da;
  }
  li.current .q {
    color: #3b4fd8;
  }
  button {
    font: inherit;
    background: none;
    border: 0;
    padding: 0;
    color: inherit;
    cursor: pointer;
    text-align: left;
  }
  button:focus-visible {
    outline: 2px solid #3b4fd8;
    outline-offset: 2px;
  }
  .q {
    font-weight: 550;
  }
  .meta,
  .remove,
  .empty {
    color: #6c6f7e;
    font-size: 0.8125rem;
  }
  .remove:hover {
    color: #b42318;
  }
  @container (max-width: 44rem) {
    .page {
      padding: 0 1.25rem 3rem;
    }
    .bar {
      padding: 1rem 0 0.25rem 2.75rem;
    }
    .name {
      display: none;
    }
    li {
      grid-template-columns: 1fr auto;
    }
    .meta {
      grid-column: 1;
    }
  }
</style>
