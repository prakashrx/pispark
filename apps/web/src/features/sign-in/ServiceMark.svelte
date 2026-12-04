<script lang="ts">
  /** A service's mark: its logo in the text colour on a quiet tile, or its initial when there is none. */
  import IdentityMark from "../../lib/ui/IdentityMark.svelte";
  import { LOGOS } from "./logos";

  let { id, name, size = "sm" }: { id: string; name: string; size?: "sm" | "lg" } = $props();
  const logo = $derived(LOGOS[id]);
</script>

{#if logo}
  <span class="mark" data-size={size} aria-hidden="true">
    <svg viewBox="0 0 24 24" fill="currentColor"><path d={logo} /></svg>
  </span>
{:else}
  <IdentityMark {name} {size} />
{/if}

<style>
  .mark {
    display: inline-grid;
    place-items: center;
    flex-shrink: 0;
    width: 1.375rem;
    height: 1.375rem;
    border-radius: var(--radius-sm);
    background: var(--muted);
    color: var(--foreground);
  }
  .mark svg {
    width: 62%;
    height: 62%;
  }
  [data-size="lg"] {
    width: 2.75rem;
    height: 2.75rem;
    border-radius: var(--radius-md);
  }
</style>
