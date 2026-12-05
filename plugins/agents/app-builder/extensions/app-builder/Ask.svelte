<script lang="ts">
  /**
   * Over the reply box when the app wants to work on its own: its routines that are off, and
   * staying awake when it asks to. Asked once, for everything at once, in the conversation the
   * person builds it in. Allow switches on the same things App info does; Not now leaves them off.
   */
  let {
    name = "",
    routines = [],
    awake,
    host,
  }: {
    name?: string;
    routines?: { id: string; name: string; when: string }[];
    awake?: { extension: string; reason: string };
    host: { call: (name: string, data?: unknown) => Promise<unknown> };
  } = $props();
  let busy = $state(false);
  let error = $state("");
  const answer = async (allow: boolean) => {
    if (busy) return;
    busy = true;
    error = "";
    try {
      await host.call(allow ? "allow" : "later");
    } catch (failure) {
      error = (failure as Error).message || "That did not work.";
    } finally {
      busy = false;
    }
  };
</script>

<div class="ask" role="group" aria-label={`${name || "The app"} wants to work on its own`}>
  <p class="why">
    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
    <span><strong>{name || "The app"}</strong> wants to work on its own</span>
  </p>
  <ul>
    {#each routines as routine (routine.id)}<li><span>{routine.name}</span><span class="how">{routine.when}</span></li>{/each}
    {#if awake}<li><span>Stay awake</span><span class="how">{awake.reason}</span></li>{/if}
  </ul>
  <p class="actions">
    <button type="button" class="button primary" disabled={busy} onclick={() => answer(true)}>Allow</button>
    <button type="button" class="later" disabled={busy} onclick={() => answer(false)}>Not now</button>
    <span class="note">You can change this in App info.</span>
  </p>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</div>

<style>
  .ask {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
    padding: 0.625rem 0.75rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--background);
    font-family: var(--font-sans);
    font-size: var(--text-sm);
  }
  .why {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    color: var(--muted-foreground);
  }
  strong {
    font-weight: 500;
    color: var(--foreground);
  }
  svg {
    width: 0.875rem;
    height: 0.875rem;
    flex-shrink: 0;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  ul {
    margin: 0;
    padding-left: 1.25rem;
    list-style: none;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    gap: 0 0.5rem;
    line-height: 1.6;
  }
  .how {
    color: var(--muted-foreground);
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding-left: 1.25rem;
  }
  .button {
    display: inline-flex;
    align-items: center;
    min-height: 2rem;
    padding: 0 0.75rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--background);
    color: var(--foreground);
    font: inherit;
    cursor: pointer;
  }
  .primary {
    border-color: var(--primary);
    background: var(--primary);
    color: var(--primary-foreground);
  }
  .later {
    min-height: 2rem;
    padding: 0 0.25rem;
    border: 0;
    background: none;
    color: var(--muted-foreground);
    font: inherit;
    cursor: pointer;
  }
  .later:hover:not(:disabled) {
    color: var(--foreground);
  }
  .button:focus-visible,
  .later:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 2px;
  }
  button:disabled {
    opacity: 0.6;
    cursor: default;
  }
  .note {
    margin-left: auto;
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  @media (max-width: 30rem) {
    .note {
      display: none;
    }
  }
  .error {
    color: var(--destructive);
  }
</style>
