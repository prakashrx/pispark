<script lang="ts">
  /**
   * Settings › Extensions & MCP, the MCP part: servers set up once, for every agent. One quiet line
   * each, with what the last check found in words and a switch to use it. Opening a line shows its
   * address, how agents reach its tools, the tools, and Sign in / Check again / Remove. Paste an
   * address or another app's JSON to add one; a server that needs a sign-in opens on it.
   */
  import { onDestroy, onMount } from "svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import Toggle from "../../lib/ui/Toggle.svelte";
  import Segmented from "../../lib/ui/Segmented.svelte";
  import type { McpServerInfo } from "../../../../server/src/contract/mcp-protocol";
  import { AuthClient } from "../settings/provider-client.svelte";
  import SignIn from "../sign-in/SignIn.svelte";
  import { mcpRequest, stateWords } from "./mcp-client";

  let servers = $state<McpServerInfo[]>();
  let open = $state<string>();
  let busy = $state(false);
  let error = $state("");
  let paste = $state("");
  let removing = $state<string>();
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

  async function add(event: SubmitEvent) {
    event.preventDefault();
    const source = paste.trim();
    if (!source) return;
    const before = new Set(servers?.map((s) => s.name));
    if (!(await run("add", { source }))) return;
    paste = "";
    const fresh = servers?.find((s) => !before.has(s.name));
    if (!fresh) return;
    open = fresh.name;
    servers = (await mcpRequest("check", { name: fresh.name })).servers;
    if (servers.find((s) => s.name === fresh.name)?.state.kind === "sign-in") signIn(fresh.name);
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
</script>

<section aria-labelledby="mcp-title">
  <div class="head">
    <h2 id="mcp-title">MCP servers</h2>
    <span class="note">Every agent uses a server that's on; an agent can turn one off for itself</span>
  </div>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <form class="paste" onsubmit={add}>
    <Icon name="plus" class="h-4 w-4 plus" />
    <input
      class="paste-field"
      aria-label="Add a server: paste its address or JSON"
      placeholder="Paste a server's address or JSON to add it"
      autocomplete="off"
      spellcheck="false"
      disabled={busy}
      bind:value={paste}
    />
  </form>
  {#if !servers}
    <p class="empty">{error ? "" : "Loading…"}</p>
  {:else if !servers.length}
    <p class="empty">No servers yet. Paste one's address above, like https://mcp.context7.com/mcp.</p>
  {:else}
    <ul class="rows">
      {#each servers as s (s.name)}
        <li class="row">
          <div class="line">
            <button
              type="button"
              class="open"
              aria-expanded={open === s.name}
              onclick={() => (open = open === s.name ? undefined : s.name)}
            >
              <span class="text">
                <span class="name">{s.name}</span>
                <span class="state" data-tone={tone(s)}><span class="dot" aria-hidden="true"></span>{stateWords(s)}</span>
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
                {#if s.description}<p class="about">{s.description}</p>{/if}
                <div class="setting">
                  <span class="label">Agents reach its tools</span>
                  <Segmented
                    label={`How agents reach ${s.name}'s tools`}
                    options={[
                      { value: "code", label: "Through code" },
                      { value: "direct", label: "Directly" },
                    ]}
                    value={s.exposure}
                    onchange={(exposure) => void run("exposure", { name: s.name, exposure })}
                  />
                </div>
                {#if s.state.kind === "ready" && s.state.tools.length}
                  <p class="tools"><span class="label">Tools</span> {s.state.tools.join(" · ")}</p>
                {/if}
                <div class="actions">
                  {#if s.url}<button type="button" class="link" onclick={() => signIn(s.name)}>
                      {s.state.kind === "sign-in" ? "Sign in" : "Sign in again"}
                    </button>{/if}
                  <button type="button" class="link" disabled={busy} onclick={() => void run("check", { name: s.name })}>
                    Check again
                  </button>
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
    </ul>
  {/if}
</section>

<style>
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
  .empty {
    padding: 0.75rem 0.125rem;
  }
  .error {
    font-size: var(--text-sm);
    color: var(--danger-foreground);
  }
  .paste {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    border-top: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
    color: var(--muted-foreground);
  }
  .paste-field {
    flex: 1;
    min-width: 0;
    height: 2.75rem;
    border: none;
    background: transparent;
    font-size: var(--text-sm);
    outline: none;
  }
  .paste:focus-within {
    color: var(--foreground);
  }
  .rows {
    border-top: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
  }
  .row {
    border-bottom: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
  }
  .line {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }
  .open {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 0.75rem;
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
    font-size: var(--text-sm);
    font-weight: 500;
  }
  .state {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    font-size: var(--text-xs);
    color: var(--muted-foreground);
    overflow-wrap: anywhere;
  }
  .dot {
    flex-shrink: 0;
    width: 0.4375rem;
    height: 0.4375rem;
    border-radius: 50%;
    background: var(--subtle-foreground);
  }
  [data-tone="ok"] .dot {
    background: var(--success);
  }
  [data-tone="attention"] .dot {
    background: var(--warning, #d97706);
  }
  .detail {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    padding: 0 0.125rem 1rem;
  }
  .address {
    font-size: var(--text-xs);
    color: var(--muted-foreground);
    overflow-wrap: anywhere;
  }
  .mono {
    font-family: var(--font-mono);
  }
  .about {
    font-size: var(--text-sm);
  }
  .setting {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 1rem;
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
