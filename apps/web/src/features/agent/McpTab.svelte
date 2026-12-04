<script lang="ts">
  /**
   * MCP: the servers this agent's tools can come from. Servers are set up (address, sign-in, how
   * tools are reached) once in Settings › Extensions & MCP; here each has a switch for this agent,
   * and says where it comes from. Add picks a server from Settings that this agent doesn't use yet.
   */
  import Toggle from "../../lib/ui/Toggle.svelte";
  import type { ResolvedItem } from "../../../../server/src/contract/agent-protocol";
  import TabIntro from "./TabIntro.svelte";
  import type { AgentPage } from "./agent-page.svelte";

  let { page }: { page: AgentPage } = $props();
  const servers = $derived((page.view?.items ?? []).filter((item) => item.type === "mcp"));
  // A server on for every agent is one Default selects from Settings: it says Settings.
  const from = (s: ResolvedItem) =>
    s.reference?.startsWith("shared:") && (s.origin.id === "default" || s.origin.id === page.agent)
      ? "From Settings"
      : s.origin.id !== page.agent
        ? `From ${s.origin.name}`
        : "This agent's own";
</script>

<div class="mcp-page">
  <TabIntro {page} kind="mcp">
    Servers whose tools the agent can use. Set them up in <a href="#/settings/extensions">Settings › Extensions &amp; MCP</a>.
  </TabIntro>
  {#if !servers.length}
    <p class="note">No servers yet. Add one in Settings, and every agent can use it.</p>
  {:else}
    <ul class="rows">
      {#each servers as s (s.reference ?? s.name)}
        <li class="row" data-off={!s.on || undefined}>
          <span class="text">
            <span class="name">{s.name}</span>
            <span class="meta">
              {from(s)}{#if s.unavailable}<span class="dot">·</span>Removed from Settings{:else if s.description}<span class="dot">
                  ·
                </span>{s.description}{/if}
            </span>
          </span>
          <Toggle
            label={`Use ${s.name}`}
            checked={s.on}
            disabled={page.readOnly || page.client.busy || s.unavailable}
            onchange={(event: Event) => void page.client.toggle("mcp", s.name, (event.currentTarget as HTMLInputElement).checked)}
          />
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .mcp-page {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    max-width: 48rem;
  }
  .rows {
    border-top: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-height: 3.25rem;
    padding: 0.5rem 0.125rem;
    border-bottom: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
  }
  .row[data-off] .text {
    opacity: 0.6;
  }
  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .name {
    font-size: var(--text-sm);
    font-weight: 500;
  }
  .meta,
  .note {
    font-size: var(--text-xs);
    color: var(--muted-foreground);
    overflow-wrap: anywhere;
  }
  .dot {
    margin: 0 0.375rem;
  }
  a {
    color: var(--interactive-text);
  }
</style>
