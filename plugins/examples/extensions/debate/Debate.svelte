<script lang="ts">
  import type { Host, Session } from "@pispark/extension";

  let { host, session }: { host: Host; session: Session } = $props();
  // The rows say how each helper stands, live; one opened session gives its whole conversation.
  const rows = $derived(session.started);
  let picked = $state<string>();
  const shown = $derived(rows.find((row) => row.id === picked) ?? rows[0]);
</script>

<div class="view">
  {#if rows.length}
    <ul>
      {#each rows as row (row.id)}
        <li>
          <button type="button" aria-pressed={shown?.id === row.id} onclick={() => (picked = row.id)}>{row.title}</button>
          <span>{row.ask?.state ?? row.status}</span>
        </li>
      {/each}
    </ul>
    {#if shown}
      <div class="convo"><host.Conversation session={session.open(shown.id)} reply={false} /></div>
      <button type="button" class="open" onclick={() => host.openSession(shown.id)}>Open its screen</button>
    {/if}
  {:else}
    <p>Type <code>/debate</code> and a question to start two helpers.</p>
  {/if}
</div>

<style>
  .view {
    box-sizing: border-box;
    width: 100%;
    padding: 1rem;
    font-size: var(--text-sm);
  }
  ul {
    list-style: none;
    margin: 0 0 0.75rem;
    padding: 0;
  }
  li {
    display: flex;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.375rem 0;
  }
  li span,
  p {
    color: var(--muted-foreground);
  }
  li button {
    text-align: left;
  }
  button[aria-pressed="true"] {
    font-weight: 600;
  }
  /* The conversation fills the height it is given, so its box has one. */
  .convo {
    height: 60cqh;
    border-top: 1px solid var(--border);
  }
  .open {
    margin-top: 0.5rem;
    color: var(--interactive-text);
  }
</style>
