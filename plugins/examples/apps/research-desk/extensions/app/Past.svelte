<script lang="ts">
  import type { Host, Session } from "@pispark/extension";
  import Nav from "./Nav.svelte";
  import Theme from "./Theme.svelte";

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

<Theme>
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
</Theme>

<style>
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
    font-family: var(--serif);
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
    border-top: 1px solid var(--line);
  }
  li.current .q {
    color: var(--accent);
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
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .q {
    font-weight: 550;
  }
  .meta,
  .remove,
  .empty {
    color: var(--mute);
    font-size: 0.8125rem;
  }
  .remove:hover {
    color: var(--danger);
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
