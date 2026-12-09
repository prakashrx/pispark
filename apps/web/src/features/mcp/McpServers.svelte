<script lang="ts">
  /**
   * The MCP servers in Settings › Extensions & MCP, set up once for every agent: one line each in
   * the page's list, with its icon, what the last check found in words and a switch to use it.
   * Opening a line shows its address, the tools, and Sign in / Check again / Remove. The page adds
   * servers (a pasted address or JSON, or one from the registry) through `add` and `added`; a
   * server that needs a sign-in opens on it.
   */
  import { onDestroy, onMount } from "svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import IdentityMark from "../../lib/ui/IdentityMark.svelte";
  import Toggle from "../../lib/ui/Toggle.svelte";
  import type { McpServerInfo } from "../../../../server/src/contract/mcp-protocol";
  import { AuthClient } from "../settings/provider-client.svelte";
  import SignIn from "../sign-in/SignIn.svelte";
  import { mcpRequest, serverIcon, serverMatches, stateWords } from "./mcp-client";

  let {
    query = "",
    servers = $bindable(),
    error = $bindable(""),
  }: {
    /** Only servers whose name or address holds these words. */
    query?: string;
    /** The servers in Settings, once read. */
    servers?: McpServerInfo[];
    error?: string;
  } = $props();
  let open = $state<string>();
  let busy = $state(false);
  let removing = $state<string>();
  let fresh = $state<string>();
  let signing = $state<{ name: string; flow: AuthClient }>();

  async function run(operation: string, input: object = {}) {
    busy = true;
    try {
      servers = (await mcpRequest(operation, input)).servers;
      error = "";
      return true;
    } catch (failure) {
      error = failure instanceof Error ? failure.message : "That didn't work.";
      return false;
    } finally {
      busy = false;
    }
  }
  /** Checks each server not checked yet, side by side. */
  async function checkAll() {
    await Promise.all(
      (servers ?? [])
        .filter((s) => s.state.kind === "unchecked")
        .map((s) =>
          mcpRequest("check", { name: s.name }).then(
            (r) => (servers = r.servers),
            () => {},
          ),
        ),
    );
  }
  onMount(async () => {
    if (await run("")) void checkAll();
  });
  onDestroy(() => signing?.flow.dispose());

  /** Adds what was pasted: an address or another app's JSON. False when it couldn't be added. */
  export async function add(source: string): Promise<boolean> {
    const before = new Set(servers?.map((s) => s.name));
    if (!(await run("add", { source }))) return false;
    const name = servers?.find((s) => !before.has(s.name))?.name;
    if (name) await added(name, servers!);
    return true;
  }
  /** A server was added as `name`: show it opened and checked, and sign in when it needs that. */
  export async function added(name: string, next: McpServerInfo[]) {
    servers = next;
    open = fresh = name;
    try {
      servers = (await mcpRequest("check", { name })).servers;
    } catch {
      return;
    }
    if (servers.find((s) => s.name === name)?.state.kind === "sign-in") signIn(name);
  }
  function signIn(name: string) {
    signing?.flow.dispose();
    const flow = new AuthClient(() => {
      if (flow.view?.state === "saved") {
        signing = undefined;
        void run("check", { name });
      }
    });
    signing = { name, flow };
    void flow.begin(() => mcpRequest<{ id: string; token: string }>("sign-in", { name }));
  }
  function stopSigning() {
    signing?.flow.dispose();
    signing = undefined;
  }
  const tone = (s: McpServerInfo) => (s.state.kind === "ready" ? "ok" : s.state.kind === "unchecked" ? "quiet" : "attention");
  const words = $derived(query.trim().toLowerCase());
  const shown = $derived((servers ?? []).filter((s) => serverMatches(s, words)));
</script>

{#each shown as s (s.name)}
  <li class="row" class:fresh={fresh === s.name}>
    <div class="line">
      <button type="button" class="open" aria-expanded={open === s.name} onclick={() => (open = open === s.name ? undefined : s.name)}>
        <span class="mark">
          <IdentityMark name={s.name} size="md" src={serverIcon(s)} />
          <span class="dot" data-tone={tone(s)} aria-hidden="true"></span>
        </span>
        <span class="text">
          <span class="name">{s.name}<span class="kind">MCP</span></span>
          <span class="state">{stateWords(s)}{s.description ? ` · ${s.description}` : ""}</span>
        </span>
        <Icon name="chevronDown" class={`h-4 w-4 chevron${open === s.name ? " turned" : ""}`} />
      </button>
      <Toggle
        label={`Use ${s.name} for every agent`}
        checked={s.on}
        disabled={busy}
        onchange={() => void run("use", { name: s.name, on: !s.on })}
      />
    </div>
    {#if open === s.name}
      <div class="detail">
        {#if signing?.name === s.name}
          <SignIn
            id={`mcp:${s.name}`}
            service={s.name}
            ways={["browser"]}
            keyName=""
            flow={signing.flow}
            onkey={() => {}}
            onstart={() => {}}
            oncancel={stopSigning}
          />
          <button type="button" class="link center" onclick={stopSigning}>Not now</button>
        {:else}
          <p class="address mono">{s.url ?? s.command}</p>
          {#if s.state.kind === "ready" && s.state.tools.length}
            <p class="tools"><span class="label">Tools</span> {s.state.tools.join(" · ")}</p>
          {/if}
          <div class="actions">
            {#if s.url}<button type="button" class="link" onclick={() => signIn(s.name)}>
                {s.state.kind === "sign-in" ? "Sign in" : "Sign in again"}
              </button>{/if}
            <button type="button" class="link" disabled={busy} onclick={() => void run("check", { name: s.name })}> Check again </button>
            {#if removing === s.name}
              <span class="confirm" role="alert">
                Remove {s.name} from every agent?
                <button
                  type="button"
                  class="link danger"
                  onclick={() => void run("remove", { name: s.name }).then(() => (removing = undefined))}
                >
                  Remove
                </button>
                <button type="button" class="link" onclick={() => (removing = undefined)}>Keep</button>
              </span>
            {:else}
              <button type="button" class="link danger" onclick={() => (removing = s.name)}>Remove</button>
            {/if}
          </div>
        {/if}
      </div>
    {/if}
  </li>
{/each}

<style>
  .dot {
    position: absolute;
    right: -0.1875rem;
    bottom: -0.1875rem;
    width: 0.625rem;
    height: 0.625rem;
    border-radius: 50%;
    border: 2px solid var(--background);
    background: var(--subtle-foreground);
  }
  .dot[data-tone="ok"] {
    background: var(--success);
  }
  .dot[data-tone="attention"] {
    background: var(--warning, #d97706);
  }
  .detail {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    padding: 0.25rem 0.5rem 1rem 3.25rem;
  }
  .address {
    font-size: var(--text-xs);
    color: var(--muted-foreground);
    overflow-wrap: anywhere;
  }
  .mono {
    font-family: var(--font-mono);
  }
  .label {
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .tools {
    font-size: var(--text-xs);
    line-height: 1.6;
    overflow-wrap: anywhere;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1.25rem;
  }
  .confirm {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem;
    font-size: var(--text-xs);
  }
  .link {
    font-size: var(--text-xs);
    color: var(--interactive-text);
  }
  .link:hover {
    text-decoration: underline;
  }
  .link:disabled {
    opacity: 0.5;
  }
  .danger {
    color: var(--danger-foreground);
  }
  .center {
    align-self: center;
  }
  :global(.chevron) {
    color: var(--muted-foreground);
    transition: transform 0.15s;
  }
  :global(.chevron.turned) {
    transform: rotate(180deg);
  }
</style>
