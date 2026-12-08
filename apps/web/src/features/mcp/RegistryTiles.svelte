<script lang="ts">
  /** Registry servers as tiles: icon, name and a line about each; one opens on what it is. */
  import Icon from "../../lib/ui/Icon.svelte";
  import IdentityMark from "../../lib/ui/IdentityMark.svelte";
  import type { RegistryServer } from "../../../../server/src/contract/mcp-protocol";
  import { registryIcon } from "./mcp-client";

  let { servers, onopen }: { servers: RegistryServer[]; onopen: (server: RegistryServer) => void } = $props();
</script>

<ul class="tiles">
  {#each servers as server (server.name)}
    <li>
      <button type="button" class="tile" onclick={() => onopen(server)}>
        <IdentityMark name={server.title} size="md" src={registryIcon(server.name)} />
        <span class="text">
          <span class="name">{server.title}</span>
          <span class="about">
            {#if server.added}<span class="added"><Icon name="check" class="h-3 w-3" />Added</span> ·{/if}
            {server.description}
          </span>
        </span>
      </button>
    </li>
  {/each}
</ul>

<style>
  .tiles {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.125rem;
    margin: 0 -0.5rem;
  }
  .tile {
    display: flex;
    align-items: flex-start;
    gap: 0.75rem;
    width: 100%;
    height: 100%;
    padding: 0.625rem 0.5rem;
    border-radius: var(--radius-md);
    text-align: left;
  }
  .tile:hover,
  .tile:focus-visible {
    background: var(--muted);
  }
  .text {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
  }
  .name {
    font-size: var(--text-sm);
    font-weight: 500;
  }
  .about {
    font-size: var(--text-xs);
    line-height: 1.4;
    color: var(--muted-foreground);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .added {
    display: inline-flex;
    align-items: center;
    gap: 0.2rem;
    color: var(--success);
  }
  @media (max-width: 599.98px) {
    .tiles {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
</style>
