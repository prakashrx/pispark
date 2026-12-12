<script lang="ts">
  /**
   * A titled group of rows on a settings page: its title, an optional count or word after it, and
   * an action at its end (a switch, Add); its rows together on a soft surface, and a quiet note
   * under it. No border and no title bar: the look of every settings page.
   */
  import { getContext, type Snippet } from "svelte";
  let {
    title,
    count,
    note,
    action,
    footer,
    children,
  }: {
    title: string;
    /** A short figure after the title: "2". */
    count?: string;
    /** A quiet word after the title: "Default". */
    note?: string;
    action?: Snippet;
    /** A quiet note under the group. */
    footer?: Snippet;
    children: Snippet;
  } = $props();
  const id = $props.id();
  /** A level below the page's own heading: the place says which (`card-heading-level`), h2 otherwise. */
  const place = getContext<{ level: number } | undefined>("card-heading-level");
  const level = $derived(place?.level ?? 2);
</script>

<section class="card" aria-labelledby={id}>
  <header class="head">
    <svelte:element this={`h${level}`} {id} class="title">{title}</svelte:element>
    {#if count}<span class="quiet">{count}</span>{/if}
    {#if note}<span class="quiet note">{note}</span>{/if}
    <span class="grow"></span>
    {#if action}{@render action()}{/if}
  </header>
  <div class="body">{@render children()}</div>
  {#if footer}<div class="footer">{@render footer()}</div>{/if}
</section>

<style>
  .card {
    min-width: 0;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 2rem;
    padding: 0 0.25rem 0.5rem;
  }
  .title {
    font-size: var(--text-sm);
    font-weight: 600;
    letter-spacing: -0.005em;
  }
  .quiet {
    font-size: var(--text-xs);
    color: var(--subtle-foreground);
  }
  .grow {
    flex: 1;
  }
  /* On a phone a longer note takes its own line under the title. */
  @media (max-width: 599.98px) {
    .head {
      flex-wrap: wrap;
    }
    .note {
      order: 3;
      flex-basis: 100%;
    }
  }
  /* The rows sit together on a soft surface: no border, no bar, a hairline between them. Lines
     reach half the inset past it, so their hover fills the row; nested lists draw their rules with
     --card-rule. */
  .body {
    --card-rule: color-mix(in srgb, var(--border) 75%, transparent);
    --line-hover: var(--accent);
    --line-bleed: 0.5rem;
    padding: 0.125rem 1rem;
    border-radius: var(--radius-xl, 1rem);
    background: color-mix(in srgb, var(--muted) 60%, transparent);
  }
  .body > :global(* + *) {
    border-top: 1px solid var(--card-rule);
  }
  .footer {
    padding: 0.5rem 0.25rem 0;
    font-size: var(--text-xs);
    line-height: 1.5;
    color: var(--subtle-foreground);
  }
</style>
