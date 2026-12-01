<script lang="ts">
  /**
   * Apps on Home: an app is opened from here. One form at every size: the app's mark with its name
   * under it, and on the mark's corner the app's badge or its state. On compact they sit four
   * across above the sessions; where there is room (`home`) they are a centred row above the
   * message box, with the app's line on hover or focus and a "more" button.
   *
   * What you do to an app lives outside it, here: Open, App info and Remove, from a right-click, a
   * long press, the menu key or Shift+F10, or the "more" button.
   */
  import { go, href } from "../../routes";
  import IdentityMark from "../../lib/ui/IdentityMark.svelte";
  import Menu from "../../lib/ui/Menu.svelte";
  import SessionMark from "../workspace/SessionMark.svelte";
  import { useSessions } from "../workspace/session-client.svelte";
  import type { AgentSummary } from "../../../../server/src/contract/agent-protocol";
  import AppRemove from "./AppRemove.svelte";
  import { appStanding } from "./app-standing";

  let { home = false }: { home?: boolean } = $props();
  const client = useSessions();
  const id = $props.id();
  const apps = $derived(
    // A draft of an app is worked on where it is built; it is no app to open yet.
    client.agents.items
      .filter((agent) => agent.valid && agent.home && !agent.draft)
      .map((agent) => ({ agent, ...appStanding(agent.id, client.sessions) })),
  );
  let removing = $state<AgentSummary>();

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

{#if apps.length}
  <nav class="apps" class:home aria-labelledby={id}>
    <h2 {id} class={home ? "sr-only" : "label"}>Apps</h2>
    <ul class="grid">
      {#each apps as { agent, state, line, badge } (agent.id)}
        <li class="cell">
          <a
            class="icon"
            href={href({ name: "app", id: agent.id })}
            aria-describedby={line ? `${id}-${agent.id}` : undefined}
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
              <IdentityMark name={agent.name} size="lg" />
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
              {agent.name}{#if badge}<span class="sr-only">(badge {badge})</span>{/if}
            </span>
          </a>
          <!-- The app's line: shown on hover or focus where there is a pointer, always read out. -->
          {#if line}<span id={`${id}-${agent.id}`} class={home ? "hint" : "sr-only"} role={home ? "tooltip" : undefined}>{line}</span>{/if}
          <span class="more">
            <Menu
              label={`Actions for ${agent.name}`}
              title={agent.name}
              items={[
                { id: "open", label: "Open", onselect: () => go({ name: "app", id: agent.id }) },
                { id: "info", label: "App info", onselect: () => go({ name: "app", id: agent.id, info: true }) },
                { id: "remove", label: "Remove", destructive: true, onselect: () => (removing = agent) },
              ]}
            />
          </span>
        </li>
      {/each}
    </ul>
  </nav>
{/if}
{#if removing}<AppRemove app={removing} onclose={() => (removing = undefined)} />{/if}

<style>
  .apps {
    width: 100%;
    --under: var(--sidebar, var(--background));
  }
  .label {
    padding: 0.75rem 0.75rem 0.25rem;
    font-size: var(--text-xs);
    font-weight: 600;
    color: var(--muted-foreground);
  }
  /* Compact: four across, above the sessions. */
  .grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0.25rem;
    padding: 0 0.25rem 0.25rem;
  }
  .cell {
    position: relative;
    min-width: 0;
  }
  .icon {
    display: flex;
    flex-direction: column;
    align-items: center;
    min-height: 5.25rem;
    padding: 0.625rem 0.125rem 0.375rem;
    border-radius: var(--radius-md);
    text-align: center;
    /* A long press opens the icon's menu, not the browser's own for a link. */
    -webkit-touch-callout: none;
    user-select: none;
  }
  .icon:active {
    background: var(--sidebar-hover, var(--accent));
  }
  .mark {
    position: relative;
    margin-bottom: 0.375rem;
  }
  /* The mark reads as an icon on any surface: its own edge, not a card around it. */
  .mark :global(.identity) {
    width: 3rem;
    height: 3rem;
    border-radius: var(--radius-md);
    box-shadow:
      0 0 0 1px var(--border),
      var(--shadow-sm);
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
  .name {
    max-width: 100%;
    font-size: var(--text-xs);
    font-weight: 500;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /*
   * The "more" button is the menu's own, at the icon's corner; the menu hangs under the whole icon,
   * so it does not cover the app it is for. Compact has no pointer to show the button to: it stays
   * for assistive technology, and a long press opens the same menu.
   */
  .more {
    position: absolute;
    inset: 0;
    display: flex;
    justify-content: flex-end;
    align-items: flex-start;
    padding: 0.125rem;
    pointer-events: none;
  }
  .more > :global(div) {
    position: static;
  }
  .more :global(.ui-button) {
    min-width: 1.25rem;
    width: 1.25rem;
    height: 1.25rem;
    min-height: 1.25rem;
    padding: 0;
    opacity: 0;
  }
  .more :global(.layer) {
    pointer-events: auto;
  }
  .home .more :global(.ui-button) {
    pointer-events: auto;
  }
  .home .cell:hover .more :global(.ui-button),
  .home .cell:focus-within .more :global(.ui-button),
  .home .more :global(.ui-button[aria-expanded="true"]) {
    opacity: 1;
  }

  /* Where there is room: a centred row above the message box. */
  .home {
    --under: var(--background);
  }
  .home .grid {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    padding: 0;
  }
  .home .cell {
    width: 6.5rem;
  }
  .home .cell:hover,
  .home .cell:focus-within {
    --under: var(--accent);
  }
  .home .cell:hover .icon,
  .home .cell:focus-within .icon {
    background: var(--accent);
  }
  /* The app's line, above the icon it belongs to, clear of the greeting. */
  .hint {
    position: absolute;
    z-index: 5;
    bottom: calc(100% + 0.25rem);
    left: 50%;
    translate: -50% 0;
    width: max-content;
    max-width: 15rem;
    padding: 0.375rem 0.625rem;
    border-radius: var(--radius-sm);
    background: var(--foreground);
    color: var(--background);
    font-size: var(--text-xs);
    line-height: 1.4;
    text-align: center;
    pointer-events: none;
    opacity: 0;
    transition: opacity 120ms ease 250ms;
  }
  .cell:hover .hint,
  .icon:focus-visible ~ .hint {
    opacity: 1;
  }
  /* With its menu open, the line would sit over it. */
  .cell:has(:global([aria-expanded="true"])) .hint {
    opacity: 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .hint {
      transition: none;
    }
  }
</style>
