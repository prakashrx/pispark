<script lang="ts">
  /**
   * The apps, as a home screen sets them: an app is opened from here. Each is its mark with its name
   * under it, and on the mark's corner its state or how many notes it left since you looked. Where
   * there is room they sit in a roomy grid, each with its line under its name and a "more" button;
   * on compact, four across, with the line read out only.
   *
   * What you do to an app lives outside it, here: Open, Change, App info and Remove, from a
   * right-click, a long press, the menu key or Shift+F10, or the "more" button.
   *
   * The row ends with "New app" where apps can be built: pressed, it becomes one field, in place,
   * and the name opens the conversation the app is built in.
   */
  import { agentIcon } from "../../../../server/src/contract/agent-protocol";
  import { go, href } from "../../routes";
  import Icon from "../../lib/ui/Icon.svelte";
  import IdentityMark from "../../lib/ui/IdentityMark.svelte";
  import Menu from "../../lib/ui/Menu.svelte";
  import SessionMark from "../workspace/SessionMark.svelte";
  import { layout } from "../../shell/layout.svelte";
  import { useSessions } from "../workspace/session-client.svelte";
  import type { AgentSummary } from "../../../../server/src/contract/agent-protocol";
  import AppRemove from "./AppRemove.svelte";
  import { build, canBuild } from "./app-builder";
  import { appStanding } from "./app-standing";

  const client = useSessions();
  const id = $props.id();
  const apps = $derived(
    client.agents.items.filter((agent) => agent.valid && agent.home).map((agent) => ({ agent, ...appStanding(agent.id, client.sessions) })),
  );
  let removing = $state<AgentSummary>();
  const builds = $derived(canBuild(client));
  const compact = $derived(layout.size === "compact");
  // New app: named in place, where the tile was.
  let naming = $state(false);
  let name = $state("");
  let making = $state(false);
  let refused = $state<string>();
  let tile = $state<HTMLButtonElement>();
  let field = $state<HTMLInputElement>();
  $effect(() => {
    if (naming) field?.focus();
  });
  async function create(event: Event) {
    event.preventDefault();
    if (!name.trim() || making) return;
    making = true;
    refused = undefined;
    try {
      await build(client, { name: name.trim() });
    } catch {
      refused = "The app could not be started. Try again.";
    } finally {
      making = false;
    }
  }
  function cancel() {
    naming = false;
    name = "";
    refused = undefined;
    queueMicrotask(() => tile?.focus());
  }
  const change = (agent: AgentSummary) => void build(client, { app: agent.id }).catch((error: unknown) => client.report(error));

  /** Opens the icon's menu: it is the "more" button's, so there is one menu however it is asked for. */
  const menu = (from: EventTarget | null) =>
    (from as HTMLElement | null)?.closest(".cell")?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')?.click();
  // Touch: a long press opens the menu, and the touch that ends it does not also open the app.
  let press: ReturnType<typeof setTimeout> | undefined;
  let pressed = false;
  function pressStart(event: PointerEvent) {
    if (event.pointerType !== "touch") return;
    pressed = false;
    const target = event.currentTarget;
    press = setTimeout(() => {
      pressed = true;
      menu(target);
    }, 500);
  }
  const pressEnd = () => clearTimeout(press);
  function keydown(event: KeyboardEvent) {
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
    event.preventDefault();
    menu(event.currentTarget);
  }
</script>

{#if apps.length || builds}
  <nav class="apps" class:compact aria-labelledby={id}>
    <h2 {id} class="sr-only">Apps</h2>
    <ul class="grid">
      {#each apps as { agent, state, line, badge } (agent.id)}
        <li class="cell">
          <a
            class="icon"
            href={href({ name: "app", id: agent.id })}
            aria-describedby={line && compact ? `${id}-${agent.id}` : undefined}
            onpointerdown={pressStart}
            onpointerup={pressEnd}
            onpointercancel={pressEnd}
            onpointermove={pressEnd}
            oncontextmenu={(event) => {
              event.preventDefault();
              pressEnd();
              menu(event.currentTarget);
            }}
            onclick={(event) => {
              if (!pressed) return;
              event.preventDefault();
              pressed = false;
            }}
            onkeydown={keydown}
          >
            <span class="mark">
              <IdentityMark name={agent.name} size="lg" src={agentIcon(agent)} fill />
              <!-- The corner says one thing: that it needs you or failed, before its own badge, before that it works. -->
              {#if state === "needs-you" || state === "failed" || state === "interrupted"}
                <span class="corner"><SessionMark {state} /></span>
              {:else if badge}
                <span class="corner count" aria-hidden="true">{badge}</span>
              {:else if state}
                <span class="corner"><SessionMark {state} /></span>
              {/if}
            </span>
            <span class="name">
              {agent.name}{#if badge}<span class="sr-only">({badge} new)</span>{/if}
            </span>
            {#if agent.example}<span class="example">Example</span>{/if}
            {#if line && !compact}<span class="line">{line}</span>{/if}
          </a>
          <!-- On compact the line has no room: it is read out. -->
          {#if line && compact}<span id={`${id}-${agent.id}`} class="sr-only">{line}</span>{/if}
          <span class="more">
            <Menu
              label={`Actions for ${agent.name}`}
              title={agent.name}
              items={[
                { id: "open", label: "Open", onselect: () => go({ name: "app", id: agent.id }) },
                ...(builds ? [{ id: "change", label: "Change", onselect: () => change(agent) }] : []),
                { id: "info", label: "App info", onselect: () => go({ name: "app", id: agent.id, info: true }) },
                { id: "remove", label: "Remove", destructive: true, onselect: () => (removing = agent) },
              ]}
            />
          </span>
        </li>
      {/each}
      {#if builds}
        <li class="cell" class:naming>
          {#if naming}
            <form class="new-form" onsubmit={create}>
              <input
                class="ui-input"
                bind:this={field}
                bind:value={name}
                aria-label="Name your app"
                aria-describedby={refused ? `${id}-refused` : undefined}
                placeholder="Name your app"
                maxlength="40"
                autocomplete="off"
                onkeydown={(event) => event.key === "Escape" && cancel()}
              />
              <button type="submit" class="ui-button" data-size="compact" data-variant="primary" disabled={!name.trim() || making}>
                Create
              </button>
              <button type="button" class="ui-button" data-size="compact" data-variant="ghost" onclick={cancel}>Cancel</button>
              {#if refused}<p id={`${id}-refused`} class="refused" role="alert">{refused}</p>{/if}
            </form>
          {:else}
            <button type="button" class="icon new" bind:this={tile} onclick={() => (naming = true)}>
              <span class="mark"><span class="plus"><Icon name="plus" class="h-5 w-5" /></span></span>
              <span class="name">New app</span>
            </button>
          {/if}
        </li>
      {/if}
    </ul>
  </nav>
{/if}
{#if removing}<AppRemove app={removing} onclose={() => (removing = undefined)} />{/if}

<style>
  .apps {
    width: 100%;
    --under: var(--background);
  }
  /* Where there is room: a roomy grid, as a tablet's home screen. */
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(8.5rem, 1fr));
    gap: 1.5rem 0.5rem;
  }
  .cell {
    position: relative;
    min-width: 0;
  }
  .icon {
    display: flex;
    flex-direction: column;
    align-items: center;
    width: 100%;
    padding: 0.75rem 0.25rem 0.5rem;
    border-radius: var(--radius-lg);
    text-align: center;
    /* A long press opens the icon's menu, not the browser's own for a link. */
    -webkit-touch-callout: none;
    user-select: none;
  }
  /* Pointed at or focused; on touch only while pressed, so a tap leaves no highlight behind. */
  .cell:focus-within {
    --under: var(--accent);
  }
  .cell:focus-within .icon,
  .icon:active {
    background: var(--accent);
  }
  @media (hover: hover) {
    .cell:hover {
      --under: var(--accent);
    }
    .cell:hover .icon {
      background: var(--accent);
    }
  }
  .mark {
    position: relative;
    margin-bottom: 0.625rem;
  }
  /* The mark reads as an icon on any surface: its own edge and a soft lift, not a card around it. */
  .mark :global(.identity),
  .plus {
    width: 4.5rem;
    height: 4.5rem;
    border-radius: 1.125rem;
  }
  .mark :global(.identity) {
    font-size: 1.75rem;
    box-shadow:
      0 0 0 1px color-mix(in srgb, var(--border) 60%, transparent),
      0 1px 2px rgb(0 0 0 / 0.06),
      0 8px 20px -10px rgb(0 0 0 / 0.3);
  }
  .name,
  .line {
    max-width: 100%;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .name {
    font-size: var(--text-sm);
    font-weight: 500;
  }
  /* A copy of one of PiSpark's examples says so, quietly, under its name. */
  .example {
    margin-top: 0.1875rem;
    padding: 0 0.375rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm, 0.375rem);
    font-size: var(--text-2xs, 0.6875rem);
    line-height: 1rem;
    color: var(--muted-foreground);
  }
  .line {
    margin-top: 0.125rem;
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  /* A phone: four across, as its own home screen sets them. */
  .compact .grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0.75rem 0;
  }
  .compact .icon {
    padding: 0.5rem 0.125rem 0.375rem;
  }
  .compact .mark {
    margin-bottom: 0.375rem;
  }
  .compact .mark :global(.identity),
  .compact .plus {
    width: 3.5rem;
    height: 3.5rem;
    border-radius: 0.9375rem;
  }
  .compact .mark :global(.identity) {
    font-size: 1.375rem;
  }
  .compact .name {
    font-size: var(--text-xs);
  }
  /* New app: an empty place for one, not an app. */
  .new {
    color: var(--muted-foreground);
  }
  .new:hover,
  .new:focus-visible {
    color: var(--foreground);
  }
  .plus {
    display: grid;
    place-items: center;
    border: 1px dashed var(--border-strong, var(--border));
  }
  /* Named in place: the tile becomes the field, with no dialog over the page. */
  .cell.naming {
    grid-column: 1 / -1;
    --under: var(--background);
  }
  .new-form {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    min-height: 5.25rem;
    padding: 0.5rem;
  }
  .new-form input {
    width: min(18rem, 100%);
    min-height: 2.25rem;
    padding-block: 0;
    font-size: var(--text-md);
  }
  .refused {
    flex: 0 0 100%;
    text-align: center;
    font-size: var(--text-sm);
    color: var(--destructive);
  }
  .corner {
    position: absolute;
    top: -0.375rem;
    right: -0.375rem;
    display: grid;
    place-items: center;
    border-radius: var(--radius-full);
    background: var(--under);
  }
  .count {
    min-width: 1.25rem;
    height: 1.25rem;
    padding: 0 0.3125rem;
    background: var(--foreground);
    color: var(--background);
    font-size: var(--text-2xs, 0.6875rem);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    box-shadow: 0 0 0 2px var(--under);
  }
  /*
   * The "more" button is the menu's own, at the icon's corner, shown on hover or focus; the menu
   * hangs under the whole icon, so it does not cover the app it is for. Compact has no pointer to
   * show the button to: it stays for assistive technology, and a long press opens the same menu.
   */
  .more {
    position: absolute;
    inset: 0;
    display: flex;
    justify-content: flex-end;
    align-items: flex-start;
    padding: 0.25rem;
    pointer-events: none;
  }
  .more > :global(div) {
    position: static;
  }
  .more :global(.ui-button) {
    min-width: 1.5rem;
    width: 1.5rem;
    height: 1.5rem;
    min-height: 1.5rem;
    padding: 0;
    opacity: 0;
    pointer-events: auto;
  }
  .compact .more :global(.ui-button) {
    pointer-events: none;
  }
  .more :global(.layer) {
    pointer-events: auto;
  }
  .cell:hover .more :global(.ui-button),
  .cell:focus-within .more :global(.ui-button),
  .more :global(.ui-button[aria-expanded="true"]) {
    opacity: 1;
  }
  .compact .more :global(.ui-button) {
    opacity: 0;
  }
</style>
