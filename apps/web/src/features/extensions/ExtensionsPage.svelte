<script lang="ts">
  /**
   * Settings › Extensions & MCP: what's set up once for every agent. MCP servers come first
   * (`McpServers`). Each extension that has
   * settings is a quiet line; opening it shows its settings, the values every agent starts from.
   * An agent changes one for itself on its own Extensions tab ("from Settings" there).
   */
  import { onMount } from "svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import type { ExtensionCatalogEntry, ExtensionSettingValue } from "../../../../server/src/contract/agent-protocol";
  import { agentRequest } from "../agent/agent-client.svelte";
  import { useSessions } from "../workspace/session-client.svelte";
  import SettingLines from "./SettingLines.svelte";
  import McpServers from "../mcp/McpServers.svelte";

  const secrets = useSessions().secrets;
  let extensions = $state<ExtensionCatalogEntry[]>();
  let open = $state<string>();
  let busy = $state(false);
  let error = $state("");

  async function load(run: () => Promise<{ extensions: ExtensionCatalogEntry[] }>) {
    busy = true;
    try {
      extensions = (await run()).extensions;
      error = "";
    } catch (failure) {
      error = failure instanceof Error ? failure.message : "Extensions could not be read.";
    } finally {
      busy = false;
    }
  }
  onMount(() => {
    void load(() => agentRequest("extensions", {}));
    if (!secrets.loaded) void secrets.refresh();
  });
  const set = (extension: string, name: string, value: ExtensionSettingValue | undefined) =>
    load(() => agentRequest("extension/setting", { extension, name, value: value ?? null }));
  /** A required secret that isn't chosen, or chosen and not in Secrets. */
  const needsKey = (e: ExtensionCatalogEntry) =>
    e.settings.some((s) => s.type === "secret" && s.required && (s.value === undefined || !secrets.list.some((k) => k.name === s.value)));
</script>

<div class="extensions">
  <McpServers />
  <section aria-labelledby="extensions-title">
    <div class="head">
      <h2 id="extensions-title">Extensions</h2>
      <span class="note">Set up once; each agent can change a setting for itself</span>
    </div>
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if !extensions}
      <p class="empty">{error ? "" : "Loading…"}</p>
    {:else if !extensions.length}
      <p class="empty">No extension has settings yet.</p>
    {:else}
      <ul class="rows">
        {#each extensions as e (e.name)}
          <li class="row">
            <button
              type="button"
              class="open"
              aria-expanded={open === e.name}
              onclick={() => (open = open === e.name ? undefined : e.name)}
            >
              <span class="text">
                <span class="name">
                  {e.name}{#if needsKey(e)}{" "}<span class="needs"><span class="dot" aria-hidden="true"></span>Needs a key</span>{/if}
                </span>
                {#if e.description}<span class="about">{e.description}</span>{/if}
              </span>
              <Icon name="chevronDown" class={`h-4 w-4 chevron${open === e.name ? " turned" : ""}`} />
            </button>
            {#if open === e.name}
              <div class="settings">
                <SettingLines
                  settings={e.settings}
                  here="settings"
                  extension={e.name}
                  disabled={busy}
                  onset={(name, value) => set(e.name, name, value)}
                />
              </div>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </section>
</div>

<style>
  .extensions {
    grid-column: 1 / -1;
    display: flex;
    flex-direction: column;
    gap: 1.75rem;
    max-width: 42rem;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.5rem;
    padding-bottom: 0.375rem;
  }
  h2 {
    font-size: var(--text-xs);
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--muted-foreground);
  }
  .note,
  .empty {
    font-size: var(--text-xs);
    color: var(--subtle-foreground);
  }
  .error {
    font-size: var(--text-sm);
    color: var(--danger-foreground);
  }
  .rows {
    border-top: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
  }
  .row {
    border-bottom: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
  }
  .open {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    width: 100%;
    min-height: 3.25rem;
    padding: 0.5rem 0.125rem;
    text-align: left;
  }
  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .name {
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
    font-size: var(--text-sm);
    font-weight: 500;
  }
  .about {
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .needs {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    font-size: var(--text-xs);
    font-weight: 400;
    color: var(--muted-foreground);
  }
  .dot {
    width: 0.4375rem;
    height: 0.4375rem;
    border-radius: 50%;
    background: var(--warning, #d97706);
  }
  .open :global(.chevron) {
    color: var(--subtle-foreground);
    transition: transform 0.15s;
  }
  .open :global(.chevron.turned) {
    transform: rotate(180deg);
  }
  .settings {
    padding: 0 0.125rem 0.75rem;
  }
</style>
