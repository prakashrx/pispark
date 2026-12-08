<script lang="ts">
  /**
   * Browse all: the official MCP Registry in a dialog (the whole screen on a phone). PiSpark's
   * picks by kind until something is typed; then the registry's matches, those whose publisher
   * the registry checked first, more as the list is scrolled. A server opens on what it is, who
   * made it, where it runs and the keys it needs, asked for right there and kept in Secrets; Add
   * sets it up for every agent.
   */
  import { onDestroy, tick } from "svelte";
  import Button from "../../lib/ui/Button.svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import IdentityMark from "../../lib/ui/IdentityMark.svelte";
  import Input from "../../lib/ui/Input.svelte";
  import InputFrame from "../../lib/ui/InputFrame.svelte";
  import Modal from "../../lib/ui/Modal.svelte";
  import type { McpServerInfo, RegistryGroup, RegistryServer } from "../../../../server/src/contract/mcp-protocol";
  import { useSessions } from "../workspace/session-client.svelte";
  import { mcpRequest, registryIcon, runsWords } from "./mcp-client";
  import RegistryTiles from "./RegistryTiles.svelte";

  let {
    query: initial = "",
    opened,
    groups,
    onclose,
    onadded,
  }: {
    query?: string;
    /** A server to open on, from the page's picks. */
    opened?: RegistryServer;
    /** PiSpark's picks, once read. */
    groups?: RegistryGroup[];
    onclose: () => void;
    /** A server was added, as `name` among `servers`. */
    onadded: (name: string, servers: McpServerInfo[]) => void;
  } = $props();

  const secrets = useSessions().secrets;
  // Where it starts; typing and opening change it from there.
  // svelte-ignore state_referenced_locally
  let query = $state(initial);
  let results = $state<RegistryServer[]>();
  let next = $state<string>();
  let loading = $state(false);
  let error = $state("");
  // svelte-ignore state_referenced_locally
  let open = $state<RegistryServer | undefined>(opened);
  /** The keys typed for the open server, by name. */
  const blank = (server?: RegistryServer) => Object.fromEntries((server?.needs ?? []).map((need) => [need.name, ""]));
  // svelte-ignore state_referenced_locally
  let keys = $state<Record<string, string>>(blank(opened));
  let back = $state<HTMLButtonElement>();
  let adding = $state(false);
  let sentinel = $state<HTMLElement>();
  let asked = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function search(more = false) {
    const words = query.trim();
    const mine = ++asked;
    loading = true;
    try {
      const page = await mcpRequest<{ servers: RegistryServer[]; next?: string }>("registry", {
        query: words,
        ...(more && next ? { cursor: next } : {}),
      });
      if (mine !== asked) return;
      results = more ? [...(results ?? []), ...page.servers.filter((s) => !results?.some((r) => r.name === s.name))] : page.servers;
      next = page.next;
      error = "";
    } catch (failure) {
      if (mine === asked) error = failure instanceof Error ? failure.message : "The MCP Registry can't be reached right now.";
    } finally {
      if (mine === asked) loading = false;
    }
  }
  // Typing searches after a short pause; an empty box goes back to the picks.
  $effect(() => {
    const words = query.trim();
    clearTimeout(timer);
    if (!words) {
      asked++;
      results = undefined;
      next = undefined;
      loading = false;
      return;
    }
    timer = setTimeout(() => void search(), 300);
  });
  onDestroy(() => clearTimeout(timer));
  // More come as the end of the list scrolls into view.
  $effect(() => {
    if (!sentinel || !next) return;
    const watcher = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting) && !loading) void search(true);
    });
    watcher.observe(sentinel);
    return () => watcher.disconnect();
  });

  const missing = (server: RegistryServer) => server.needs.filter((need) => !secrets.has(need.name));
  async function add(server: RegistryServer) {
    adding = true;
    error = "";
    try {
      for (const need of missing(server)) {
        const value = keys[need.name]?.trim();
        if (value) await secrets.save(need.name, { fields: { value }, service: server.title });
      }
      const added = await mcpRequest<{ servers: McpServerInfo[]; added: string }>("registry/add", { name: server.name });
      onadded(added.added, added.servers);
    } catch (failure) {
      error = failure instanceof Error ? failure.message : "That didn't work. Try again.";
    } finally {
      adding = false;
    }
  }
  async function show(server: RegistryServer) {
    open = server;
    keys = blank(server);
    error = "";
    if (!secrets.loaded) void secrets.refresh();
    // The line that opened it is gone; focus goes to the way back.
    await tick();
    back?.focus();
  }
</script>

<Modal label="Add an MCP server" title={open ? open.title : "Add an MCP server"} size="wide" {onclose}>
  {#if open}
    {@const server = open}
    <div class="detail">
      <button type="button" class="back" bind:this={back} onclick={() => (open = undefined)}>
        <Icon name="back" class="h-4 w-4" />Back
      </button>
      <div class="who">
        <IdentityMark name={server.title} size="lg" src={registryIcon(server.name)} />
        <div>
          <p class="publisher">
            {#if server.verified}<span class="verified">
                <Icon name="check" class="h-3.5 w-3.5" />{server.publisher}
              </span>{:else}{server.publisher}{/if}
            {#if server.version}<span class="quiet"> · {server.version}</span>{/if}
          </p>
          <p class="quiet mono">{server.name}</p>
        </div>
      </div>
      {#if server.description}<p class="about">{server.description}</p>{/if}
      <dl class="facts">
        <dt>Where it runs</dt>
        <dd>{runsWords(server)}{server.where ? ` · ${server.where}` : ""}</dd>
        <dt>Made by</dt>
        <dd>
          {server.publisher}{server.verified ? " (the registry checked they own this domain)" : " (the GitHub account that published it)"}
        </dd>
        {#if server.source || server.website}
          <dt>Source</dt>
          <dd>
            {#if server.source}<a href={server.source} target="_blank" rel="noopener noreferrer">
                {server.source.replace(/^https:\/\//, "")}
              </a>{/if}
            {#if server.website && server.website !== server.source}{server.source ? " · " : ""}<a
                href={server.website}
                target="_blank"
                rel="noopener noreferrer"
              >
                {server.website.replace(/^https:\/\//, "")}
              </a>{/if}
          </dd>
        {/if}
      </dl>
      {#if server.added}
        <p class="quiet"><Icon name="check" class="h-3.5 w-3.5 inline" /> Already set up, as {server.added}.</p>
      {:else if server.unavailable}
        <p class="quiet">{server.unavailable} You can still paste its JSON on the Extensions & MCP page.</p>
      {:else}
        {#if server.needs.length}
          <div class="keys">
            {#each server.needs as need (need.name)}
              {#if secrets.has(need.name)}
                <p class="quiet"><Icon name="check" class="h-3.5 w-3.5 inline" /> Uses {need.name} from Secrets</p>
              {:else}
                <label class="key">
                  <span>
                    <span class="mono">{need.name}</span>{need.optional ? " (optional)" : ""}{need.description
                      ? ` · ${need.description}`
                      : ""}
                  </span>
                  <Input
                    type="password"
                    autocomplete="off"
                    placeholder={need.optional ? "Optional: leave empty if you have none" : "Paste it here, or add it to Secrets later"}
                    bind:value={keys[need.name]}
                  />
                </label>
              {/if}
            {/each}
          </div>
        {/if}
        {#if server.runs !== "hosted"}<p class="quiet">It runs on the computer PiSpark runs on, with the access PiSpark has there.</p>{/if}
        {#if error}<p class="error" role="alert">{error}</p>{/if}
        <div>
          <Button variant="secondary" disabled={adding} onclick={() => void add(server)}>
            {adding ? "Adding…" : `Add ${server.title}`}
          </Button>
        </div>
        <p class="quiet">It's on for every agent; an agent can turn it off for itself.</p>
      {/if}
    </div>
  {:else}
    <div class="search">
      <InputFrame>
        {#snippet leading()}<Icon name="search" class="h-4 w-4 text-muted-foreground" />{/snippet}
        <Input
          appearance="bare"
          aria-label="Search the MCP Registry"
          placeholder="Search the MCP Registry"
          autocomplete="off"
          bind:value={query}
        />
      </InputFrame>
    </div>
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if results}
      {#if !results.length && !loading}
        <p class="quiet">Nothing in the registry matches “{query.trim()}”.</p>
      {:else}
        <ul class="results" aria-label="Servers in the MCP Registry">
          {#each results as server (server.name)}
            <li>
              <button type="button" class="result" onclick={() => show(server)}>
                <IdentityMark name={server.title} size="md" src={registryIcon(server.name)} />
                <span class="text">
                  <span class="name">{server.title}</span>
                  <span class="line">
                    {#if server.verified}<span class="verified">
                        <Icon name="check" class="h-3 w-3" />{server.publisher}
                      </span>{:else}{server.publisher}{/if}
                    · {runsWords(server)}{server.description ? ` · ${server.description}` : ""}
                  </span>
                </span>
                <span class="state">{server.added ? "Added" : server.unavailable ? "" : "Add"}</span>
              </button>
            </li>
          {/each}
        </ul>
        {#if next}<div bind:this={sentinel} class="quiet more">{loading ? "Loading more…" : ""}</div>{/if}
      {/if}
      {#if loading && !results.length}<p class="quiet">Searching…</p>{/if}
    {:else if groups}
      {#each groups as group (group.title)}
        <section class="group" aria-label={group.title}>
          <h3>{group.title}</h3>
          <RegistryTiles servers={group.servers} onopen={show} />
        </section>
      {/each}
    {:else if loading || !error}
      <p class="quiet">Loading…</p>
    {/if}
    <p class="fine">
      From the official <a href="https://registry.modelcontextprotocol.io" target="_blank" rel="noopener noreferrer">MCP Registry</a>.
      Anyone can publish there; check who made a server before you add it.
    </p>
  {/if}
</Modal>

<style>
  .search {
    position: sticky;
    top: -1.25rem;
    z-index: 1;
    margin: -1.25rem -1.25rem 0;
    padding: 1.25rem 1.25rem 0.5rem;
    background: var(--surface-raised);
  }
  .group h3 {
    margin: 0.25rem 0 0.25rem;
    font-size: var(--text-xs);
    font-weight: 600;
    color: var(--muted-foreground);
  }
  .results {
    margin: 0 -0.5rem;
  }
  .result {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    width: 100%;
    min-height: 3.5rem;
    padding: 0.5rem;
    border-radius: var(--radius-md);
    text-align: left;
  }
  .result:hover,
  .result:focus-visible {
    background: var(--muted);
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
  .line {
    font-size: var(--text-xs);
    color: var(--muted-foreground);
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .state {
    flex-shrink: 0;
    font-size: var(--text-xs);
    color: var(--interactive-text);
  }
  .verified {
    display: inline-flex;
    align-items: center;
    gap: 0.2rem;
    color: var(--success);
  }
  .quiet,
  .fine {
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .fine {
    color: var(--subtle-foreground);
    padding-top: 0.5rem;
  }
  .fine a,
  .facts a {
    color: var(--interactive-text);
  }
  .more {
    min-height: 1.5rem;
  }
  .error {
    font-size: var(--text-sm);
    color: var(--danger-foreground);
  }
  .detail {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }
  .back {
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .who {
    display: flex;
    align-items: center;
    gap: 0.875rem;
  }
  .publisher {
    font-size: var(--text-sm);
  }
  .mono {
    font-family: var(--font-mono);
  }
  .about {
    font-size: var(--text-sm);
    line-height: 1.55;
  }
  .facts {
    display: grid;
    grid-template-columns: 7rem 1fr;
    gap: 0.5rem 1rem;
    font-size: var(--text-sm);
  }
  .facts dt {
    color: var(--muted-foreground);
  }
  .facts dd {
    overflow-wrap: anywhere;
  }
  .key {
    display: flex;
    flex-direction: column;
    gap: 0.375rem;
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .keys {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  @media (max-width: 599.98px) {
    .facts {
      grid-template-columns: 1fr;
      gap: 0.125rem;
    }
    .facts dd {
      margin-bottom: 0.5rem;
    }
  }
</style>
