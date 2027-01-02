<script lang="ts">
  /** What can be done with the page besides using it, behind one button. */
  import Icon from "./Icon.svelte";
  import type { Size } from "./shown.svelte";

  let {
    id,
    address,
    size,
    live,
    asleep,
    busy,
    ask,
    onpoint,
    onsteps,
  }: {
    id: string;
    address: string;
    size: Size;
    live: boolean;
    asleep: boolean;
    busy: boolean;
    /** Asks the extension for something, by its name in `person.ts`. */
    ask: (name: string, data?: unknown) => void;
    onpoint: () => void;
    /** Looks back through the steps, once there are any. */
    onsteps?: () => void;
  } = $props();

  const SIZES = [
    ["phone", "Phone", 390],
    ["tablet", "Tablet", 768],
    ["desktop", "Desktop", 1280],
  ] as const;
  /** What the person is typing into the address, until they send it. */
  let going = $state<string | undefined>();
  let menu = $state<HTMLElement>();
  let more = $state<HTMLElement>();

  /** The menu hangs from its button, inside the window. */
  function hang() {
    const from = more!.getBoundingClientRect();
    menu!.style.top = `${from.bottom + 4}px`;
    menu!.style.right = `${Math.max(8, innerWidth - from.right)}px`;
  }
  /** Something chosen in the menu, which closes with it. */
  const choose = (then: () => unknown) => () => {
    menu?.hidePopover();
    void then();
  };
</script>

<button type="button" aria-label="Page actions" title="Page actions" popovertarget={id} bind:this={more} onclick={hang}>
  <Icon name="more" />
</button>
<div class="menu" {id} popover="auto" bind:this={menu}>
  <form
    onsubmit={(event) => {
      event.preventDefault();
      const to = going?.trim();
      going = undefined;
      if (to) choose(() => ask("go", to))();
    }}
  >
    <input
      class="ui-input"
      type="text"
      inputmode="url"
      autocapitalize="off"
      autocomplete="off"
      spellcheck="false"
      aria-label="Address"
      title={address}
      value={going ?? address.replace(/^https?:\/\//, "")}
      oninput={(event) => (going = event.currentTarget.value)}
    />
  </form>
  <button type="button" disabled={busy} onclick={choose(() => ask("back"))}><Icon name="back" />Back a page</button>
  <button type="button" disabled={busy} onclick={choose(() => ask("reload"))}><Icon name="reload" />Reload</button>
  <button type="button" disabled={!live} onclick={choose(onpoint)}><Icon name="point" />Point at something</button>
  <a href={address} target="_blank" rel="noreferrer" onclick={choose(() => {})}><Icon name="outside" />Open in my own browser</a>
  <div class="sizes" role="group" aria-label="Page size">
    <span>Page size</span>
    {#each SIZES as [key, label, width] (key)}
      <button
        type="button"
        aria-label={label}
        title={`${label} · ${width} px wide`}
        aria-pressed={size.width === width}
        disabled={busy}
        onclick={choose(() => ask("size", key))}
      >
        <Icon name={key} />
      </button>
    {/each}
  </div>
  {#if onsteps}
    <button type="button" onclick={choose(onsteps)}>
      <Icon name="earlier" />Look back through the steps
    </button>
  {/if}
  <button type="button" disabled={busy || asleep} onclick={choose(() => ask("sleep"))}>
    <Icon name="sleep" />Put the browser to sleep
  </button>
</div>

<style>
  .menu {
    position: fixed;
    inset: auto;
    width: 17rem;
    max-height: 80dvh;
    margin: 0;
    padding: 0.375rem;
    overflow: auto;
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--popover, var(--background));
    color: var(--foreground);
    box-shadow: var(--shadow-popover);
  }
  .menu form {
    margin: 0 0 0.25rem;
  }
  .menu input {
    width: 100%;
  }
  .menu > button,
  .menu > a {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    width: 100%;
    height: auto;
    min-height: 2.25rem;
    padding: 0 0.625rem;
    border-radius: var(--radius-sm);
    color: var(--foreground);
    text-decoration: none;
  }
  .menu :global(svg) {
    color: var(--muted-foreground);
  }
  .sizes {
    display: flex;
    align-items: center;
    gap: 0.125rem;
    min-height: 2.25rem;
    padding: 0 0.25rem 0 0.625rem;
  }
  .sizes span {
    flex: 1;
  }
  button {
    display: grid;
    place-items: center;
    flex: none;
    width: 1.75rem;
    height: 1.75rem;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--muted-foreground);
    font: inherit;
    cursor: pointer;
  }
  button:hover:not(:disabled),
  .menu > a:hover {
    background: var(--accent);
    color: var(--foreground);
  }
  button[aria-pressed="true"] {
    background: var(--chip);
    color: var(--foreground);
  }
  button:disabled {
    opacity: 0.45;
    cursor: default;
  }
  button:focus-visible,
  .menu > a:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 1px;
  }
  /* Fingers need more than a pointer does, whatever the panel's width. */
  @media (pointer: coarse) {
    button {
      width: 2.75rem;
      height: 2.75rem;
    }
    .menu > button,
    .menu > a {
      min-height: 2.75rem;
    }
  }
</style>
