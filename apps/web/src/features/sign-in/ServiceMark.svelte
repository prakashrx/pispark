<script lang="ts">
  /** A service's mark: its logo, a server for one of your own servers, or its initial. */
  import IdentityMark from "../../lib/ui/IdentityMark.svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import { isServer } from "../../../../server/src/contract/provider-protocol";
  import { LOGOS } from "./logos";

  let { id, name, size = "sm" }: { id: string; name: string; size?: "sm" | "lg" } = $props();
  // A logo's gradients are named inside it: each mark gets its own names, so two of one logo don't share them.
  const own = $props.id();
  const logo = $derived(LOGOS[id]?.replaceAll(/lobe-icons-[\w-]+/g, (name) => `${name}-${own}`));
</script>

{#if isServer(id)}
  <span class="mark server" data-size={size} aria-hidden="true"><Icon name="server" /></span>
{:else if logo}
  <!-- Bundled files, not input: safe to place as markup. -->
  <span class="mark" data-size={size} aria-hidden="true">{@html logo}</span>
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
    color: var(--foreground);
  }
  .mark :global(svg) {
    width: 100%;
    height: 100%;
  }
  .server {
    color: var(--muted-foreground);
  }
  [data-size="lg"] {
    width: 2.75rem;
    height: 2.75rem;
  }
  [data-size="lg"] :global(svg) {
    width: 70%;
    height: 70%;
  }
</style>
