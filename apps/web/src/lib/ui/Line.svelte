<script lang="ts" module>
  /** Something a person can do to a line, as a quiet word. */
  export interface LineAction {
    label: string;
    onselect: () => void;
    /** What a screen reader hears, when the word alone doesn't say what it acts on. */
    name?: string;
    /** The one a person most likely wants: in the accent. */
    primary?: boolean;
  }
</script>

<script lang="ts">
  /**
   * One quiet line of a list: what it is about (a mark), its name, a line of detail, how it stands,
   * and what you can do to it as quiet words. Flat: no box and no filled button. The line itself
   * opens the thing, as a link (`href`) or a button (`onopen`). The words lie over the line's end
   * when it is pointed at or reached by keyboard, so the name keeps its width; on a touch screen
   * they are always there.
   */
  import type { Snippet } from "svelte";

  let {
    title,
    detail = "",
    href,
    onopen,
    mono = false,
    strong = false,
    wrap = false,
    expanded,
    popup = false,
    actions = [],
    lead,
    state,
    trailing,
    purpose,
  }: {
    title: string;
    detail?: string;
    href?: string;
    onopen?: () => void;
    /** A command's name, in the code face. */
    mono?: boolean;
    /** The detail matters (a run that failed): by weight, not by colour alone. */
    strong?: boolean;
    /** The detail may take two lines (a question worth reading whole). */
    wrap?: boolean;
    /** The line unfolds something under it: whether that shows. */
    expanded?: boolean;
    /** The line opens a dialog. */
    popup?: boolean;
    actions?: LineAction[];
    lead?: Snippet;
    state?: Snippet;
    /** A control of its own at the end, such as a switch. */
    trailing?: Snippet;
    purpose?: string;
  } = $props();
</script>

{#snippet inside()}
  {#if lead}<span class="lead">{@render lead()}</span>{/if}
  <span class="text">
    <span class="title" class:mono>{title}</span>
    {#if detail}<span class="detail" class:strong class:wrap>{detail}</span>{/if}
  </span>
  {#if state}<span class="state">{@render state()}</span>{/if}
{/snippet}

<div class="line" data-purpose={purpose}>
  {#if href}<a class="open" {href}>{@render inside()}</a>
  {:else}<button type="button" class="open" aria-haspopup={popup ? "dialog" : undefined} aria-expanded={expanded} onclick={onopen}>
      {@render inside()}
    </button>{/if}
  {#if actions.length}<span class="actions">
      {#each actions as action (action.label)}<button
          type="button"
          class="act"
          class:primary={action.primary}
          aria-label={action.name}
          onclick={action.onselect}
        >
          {action.label}
        </button>{/each}
    </span>{/if}
  {#if trailing}{@render trailing()}{/if}
</div>

<style>
  /* Where the hover colour differs (the sidebar), the place sets --line-hover. */
  .line {
    position: relative;
    /* A place may let lines reach past its edge (--line-bleed), so their hover fills the row. */
    margin-inline: calc(-1 * var(--line-bleed, 0px));
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 2.75rem;
    border-radius: var(--radius-sm);
  }
  .open {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 0.625rem;
    min-height: 2.75rem;
    padding: 0.375rem 0.5rem;
    border-radius: var(--radius-sm);
    text-align: left;
  }
  .line:hover .open,
  .line:focus-within .open {
    background: var(--line-hover, var(--muted));
  }
  .lead {
    width: 1.375rem;
    display: inline-grid;
    place-items: center;
    flex-shrink: 0;
    align-self: flex-start;
    min-height: 1.25rem;
    color: var(--muted-foreground);
  }
  .text {
    flex: 1;
    min-width: 0;
  }
  .title,
  .detail {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title {
    font-size: var(--text-sm);
  }
  .mono {
    font-family: var(--font-mono);
    font-size: var(--text-xs);
  }
  .detail {
    font-size: var(--text-xs);
    color: var(--muted-foreground);
    font-variant-numeric: tabular-nums;
  }
  .detail.wrap {
    display: -webkit-box;
    white-space: normal;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }
  .strong {
    font-weight: 600;
    color: var(--foreground);
  }
  .state {
    display: inline-flex;
    flex-shrink: 0;
  }
  /* Over the line's end, on the hover colour, so they cover what is under them. */
  .actions {
    position: absolute;
    right: 0.375rem;
    top: 50%;
    transform: translateY(-50%);
    display: flex;
    gap: 0.25rem;
    padding-left: 0.25rem;
    border-radius: var(--radius-sm);
    background: var(--line-hover, var(--muted));
    box-shadow: -0.75rem 0 0.5rem 0.125rem var(--line-hover, var(--muted));
    opacity: 0;
  }
  .line:hover .actions,
  .line:focus-within .actions {
    opacity: 1;
  }
  .act {
    min-height: 1.75rem;
    padding: 0 0.375rem;
    border-radius: var(--radius-sm);
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--muted-foreground);
    white-space: nowrap;
  }
  .act:hover {
    color: var(--foreground);
  }
  .act.primary {
    color: var(--interactive-text);
  }
  /* Touch: no hover, so the words stay in reach, after the line. */
  @media (hover: none) {
    .actions {
      position: static;
      transform: none;
      background: none;
      box-shadow: none;
      opacity: 1;
    }
    .act {
      min-height: 2.75rem;
      padding: 0 0.5rem;
      font-size: var(--text-sm);
    }
  }
</style>
