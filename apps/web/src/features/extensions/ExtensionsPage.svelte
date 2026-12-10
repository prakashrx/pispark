<script lang="ts">
  /**
   * Settings › Extensions & MCP: what agents can use, set up once for every agent. One search box
   * finds among yours and in the official MCP Registry, and takes a pasted address or JSON. Yours
   * lists MCP servers (`McpServers`) and extensions together, each with what it is and how it
   * stands; an extension opens on its settings, the values every agent starts from (an agent
   * changes one for itself on its own Extensions tab). Add more offers PiSpark's picks from the
   * registry, and Browse all the whole registry (`RegistryBrowser`).
   */
  import { onMount } from "svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import IdentityMark from "../../lib/ui/IdentityMark.svelte";
  import Input from "../../lib/ui/Input.svelte";
  import InputFrame from "../../lib/ui/InputFrame.svelte";
  import { extensionIcon, type ExtensionCatalogEntry, type ExtensionSettingValue } from "../../../../server/src/contract/agent-protocol";
  import type { McpServerInfo, RegistryGroup, RegistryServer } from "../../../../server/src/contract/mcp-protocol";
  import { agentRequest } from "../agent/agent-client.svelte";
  import { useSessions } from "../workspace/session-client.svelte";
  import SettingLines from "./SettingLines.svelte";
  import McpServers from "../mcp/McpServers.svelte";
  import RegistryBrowser from "../mcp/RegistryBrowser.svelte";
  import RegistryTiles from "../mcp/RegistryTiles.svelte";
  import { mcpRequest, serverMatches } from "../mcp/mcp-client";

  const secrets = useSessions().secrets;
  let extensions = $state<ExtensionCatalogEntry[]>();
  let servers = $state<McpServerInfo[]>();
  let mcpError = $state("");
  let groups = $state<RegistryGroup[]>();
  let picksError = $state("");
  let open = $state<string>();
  let busy = $state(false);
  let error = $state("");
  let query = $state("");
  let browsing = $state<{ query: string; server?: RegistryServer }>();
  let mcp: McpServers;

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
  async function loadPicks() {
    try {
      groups = (await mcpRequest<{ groups: RegistryGroup[] }>("registry/picks")).groups;
      picksError = "";
    } catch (failure) {
      picksError = failure instanceof Error ? failure.message : "The MCP Registry can't be reached right now.";
    }
  }
  onMount(() => {
    void load(() => agentRequest("extensions", {}));
    void loadPicks();
    if (!secrets.loaded) void secrets.refresh();
  });
  const set = (extension: string, name: string, value: ExtensionSettingValue | undefined) =>
    load(() => agentRequest("extension/setting", { extension, name, value: value ?? null }));
  /** A required secret that isn't chosen, or chosen and not in Secrets. */
  const needsKey = (e: ExtensionCatalogEntry) =>
    e.settings.some((s) => s.type === "secret" && s.required && (s.value === undefined || !secrets.list.some((k) => k.name === s.value)));

  /** What was typed is a server to add (an address or JSON), not words to find. */
  const pasted = $derived(/^https?:\/\/\S+$/i.test(query.trim()) || /^[[{]/.test(query.trim()));
  const words = $derived(pasted ? "" : query.trim().toLowerCase());
  const shownExtensions = $derived(
    (extensions ?? []).filter((e) => !words || `${e.name} ${e.description ?? ""}`.toLowerCase().includes(words)),
  );
  const shownServers = $derived((servers ?? []).filter((s) => serverMatches(s, words)));
  const yours = $derived((servers?.length ?? 0) + (extensions?.length ?? 0));
  /** Picks that aren't set up yet, for Add more; the rest wait in Browse all. */
  const offered = $derived(
    (groups ?? [])
      .flatMap((g) => g.servers)
      .filter((s) => !s.added)
      .slice(0, 6),
  );

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    const source = query.trim();
    if (!source) return;
    if (pasted) {
      if (await mcp.add(source)) query = "";
    } else browsing = { query: source };
  }
  async function added(name: string, next: McpServerInfo[]) {
    browsing = undefined;
    query = "";
    void loadPicks();
    await mcp.added(name, next);
  }
</script>

<div class="extensions">
  <p class="lead">What your agents can use. Each one is on for every agent; an agent can turn it off for itself.</p>
  <form class="find" onsubmit={submit}>
    <InputFrame>
      {#snippet leading()}<Icon name={pasted ? "plus" : "search"} class="h-4 w-4 text-muted-foreground" />{/snippet}
      <Input
        appearance="bare"
        aria-label="Find, or paste a server's address or JSON to add it"
        placeholder="Find, or paste an address or JSON"
        autocomplete="off"
        spellcheck="false"
        bind:value={query}
      />
    </InputFrame>
    {#if pasted}<p class="hint">Press Enter to add this server.</p>{/if}
  </form>
  {#if mcpError}<p class="error" role="alert">{mcpError}</p>{/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}

  <section class="yours" aria-labelledby="yours-title">
    <div class="head">
      <h2 id="yours-title">Yours</h2>
      {#if yours}<span class="note">{yours}</span>{/if}
    </div>
    <ul class="rows">
      <McpServers bind:this={mcp} bind:servers bind:error={mcpError} query={words} />
      {#each shownExtensions as e (e.name)}
        <li class="row">
          <button type="button" class="open" aria-expanded={open === e.name} onclick={() => (open = open === e.name ? undefined : e.name)}>
            <span class="mark"><IdentityMark name={e.name} size="md" src={extensionIcon(e)} fill /></span>
            <span class="text">
              <span class="name">{e.name}<span class="kind">Extension</span></span>
              <span class="state">
                {#if needsKey(e)}<span class="needs">Needs a key</span>{e.description ? " · " : ""}{/if}{e.description ?? ""}
              </span>
            </span>
            {#if e.settings.length}<Icon name="chevronDown" class={`h-4 w-4 chevron${open === e.name ? " turned" : ""}`} />{/if}
          </button>
          {#if open === e.name && e.settings.length}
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
    {#if !servers || !extensions}
      <p class="empty">{mcpError || error ? "" : "Loading…"}</p>
    {:else if words && !pasted && !shownServers.length && !shownExtensions.length}
      <p class="empty">
        None of yours match. <button type="button" class="link" onclick={() => (browsing = { query: query.trim() })}>
          Search the MCP Registry for “{query.trim()}”
        </button>
      </p>
    {:else if !yours}
      <p class="empty">Nothing yet. Add a server below, or paste one's address above.</p>
    {/if}
  </section>

  <section aria-labelledby="more-title">
    <div class="head">
      <h2 id="more-title">Add more</h2>
      <span class="note">Picked servers from the MCP Registry</span>
      <button type="button" class="link end" onclick={() => (browsing = { query: "" })}>Browse all</button>
    </div>
    {#if offered.length}
      <RegistryTiles servers={offered} onopen={(server) => (browsing = { query: "", server })} />
    {:else if picksError}
      <p class="empty">{picksError} <button type="button" class="link" onclick={() => void loadPicks()}>Try again</button></p>
    {:else if !groups}
      <p class="empty">Loading…</p>
    {:else}
      <p class="empty">You have every pick. Browse all to find more.</p>
    {/if}
    <p class="fine">Anyone can publish to the registry; check who made a server before you add it.</p>
  </section>
</div>

{#if browsing}
  <RegistryBrowser query={browsing.query} opened={browsing.server} {groups} onclose={() => (browsing = undefined)} onadded={added} />
{/if}

<style>
  .extensions {
    grid-column: 1 / -1;
    display: flex;
    flex-direction: column;
    gap: 1.25rem;
    max-width: 44rem;
  }
  .lead {
    font-size: var(--text-sm);
    color: var(--muted-foreground);
  }
  .hint {
    padding: 0.375rem 0.125rem 0;
    font-size: var(--text-xs);
    color: var(--muted-foreground);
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
  .empty,
  .fine {
    font-size: var(--text-xs);
    color: var(--subtle-foreground);
  }
  .empty {
    padding: 0.5rem 0.125rem;
  }
  .fine {
    padding-top: 0.75rem;
  }
  .end {
    margin-left: auto;
  }
  .error {
    font-size: var(--text-sm);
    color: var(--danger-foreground);
  }
  .link {
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--interactive-text);
  }
  .link:hover {
    text-decoration: underline;
  }
  /* The lines of Yours, MCP servers' and extensions' alike. */
  .rows {
    margin: 0 -0.5rem;
  }
  .rows :global(.row) {
    border-radius: var(--radius-md);
  }
  .rows :global(.line) {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding-right: 0.5rem;
  }
  .rows :global(.open) {
    flex: 1;
    width: 100%;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-height: 3.5rem;
    padding: 0.5rem;
    border-radius: var(--radius-md);
    text-align: left;
  }
  .rows :global(.open:hover),
  .rows :global(.open:focus-visible) {
    background: var(--muted);
  }
  .rows :global(.mark) {
    position: relative;
    display: inline-flex;
    flex-shrink: 0;
  }
  .rows :global(.text) {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .rows :global(.name) {
    display: flex;
    align-items: center;
    font-size: var(--text-sm);
    font-weight: 500;
  }
  .rows :global(.kind) {
    margin-left: 0.5rem;
    padding: 0 0.375rem;
    border-radius: var(--radius-sm);
    background: var(--muted);
    font-size: 0.6875rem;
    font-weight: 500;
    color: var(--muted-foreground);
  }
  .rows :global(.state) {
    font-size: var(--text-xs);
    color: var(--muted-foreground);
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .rows :global(.fresh) {
    background: var(--interactive-muted);
  }
  .rows :global(.chevron) {
    flex-shrink: 0;
    color: var(--subtle-foreground);
    transition: transform 0.15s;
  }
  .rows :global(.chevron.turned) {
    transform: rotate(180deg);
  }
  .needs {
    color: var(--warning-foreground, #b45309);
  }
  .settings {
    padding: 0 0.5rem 0.75rem 3.25rem;
  }
</style>
