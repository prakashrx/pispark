<script lang="ts">
  /**
   * Memory's place in the status line: whether it is on in this session, and the switch for it.
   * Off means nothing is shown to the agent from its next message, and nothing is saved.
   */
  import type { Host } from "@pispark/extension";

  let { off, host }: { off: boolean; host: Host } = $props();
  let busy = $state(false);
  async function toggle() {
    busy = true;
    try {
      await host.call("toggle");
    } finally {
      busy = false;
    }
  }
</script>

<button
  type="button"
  class="memory"
  class:off
  disabled={busy}
  aria-pressed={!off}
  title={off
    ? "Memory is off in this session: nothing is remembered or saved. Turn it on"
    : "Memory is on: the agent remembers across sessions. Turn it off for this session"}
  onclick={toggle}
>
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path
      d="M8 2.5a4 4 0 0 0-4 4c0 1.3.6 2.3 1.5 3V11h5V9.5c.9-.7 1.5-1.7 1.5-3a4 4 0 0 0-4-4ZM6 13h4"
      fill="none"
      stroke="currentColor"
      stroke-width="1.3"
      stroke-linecap="round"
      stroke-linejoin="round"
    />{#if off}<path d="M3 3l10 10" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />{/if}
  </svg>
  <span>{off ? "Memory off" : "Memory"}</span>
</button>

<style>
  .memory {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    min-height: 1.5rem;
    padding: 0 0.375rem;
    border-radius: var(--radius-sm);
    color: var(--muted-foreground);
    font: inherit;
    background: none;
    border: 0;
    cursor: pointer;
  }
  .memory:hover {
    background: var(--accent);
    color: var(--foreground);
  }
  .memory:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 1px;
  }
  svg {
    width: 0.875rem;
    height: 0.875rem;
  }
</style>
