<script lang="ts" module>
  const HUES = [250, 160, 25, 300, 200, 45, 340, 120];
  /** A steady hue for a name, so the same name always gets the same colour. */
  export function nameHue(name: string): number {
    let hash = 0;
    for (const char of name.trim().toLowerCase()) hash = (hash * 31 + char.codePointAt(0)!) >>> 0;
    return HUES[hash % HUES.length]!;
  }
</script>

<script lang="ts">
  /**
   * Who or what something is: its own picture when it has one (`src`), else its initial on a tile
   * in its own hue, so colour means "which one", never state. A picture that doesn't load falls
   * back to the initial. Decorative; the name beside it carries the meaning. `fill`: the picture is
   * an icon drawn to fill its tile (an agent's or an app's), not a logo set inside one.
   */
  let { name, size = "sm", src, fill = false }: { name: string; size?: "sm" | "md" | "lg"; src?: string; fill?: boolean } = $props();
  const initial = $derived([...name.trim()][0]?.toUpperCase() ?? "");
  let failed = $state<string>();
</script>

{#if src && failed !== src}
  <span class="identity picture" class:fill data-size={size} aria-hidden="true">
    <img {src} alt="" loading="lazy" decoding="async" onerror={() => (failed = src)} />
  </span>
{:else}
  <span class="identity hue-tint" data-size={size} style:--h={nameHue(name)} aria-hidden="true">{initial}</span>
{/if}

<style>
  .identity {
    display: inline-grid;
    place-items: center;
    flex-shrink: 0;
    width: 1.375rem;
    height: 1.375rem;
    border-radius: var(--radius-sm);
    font-size: var(--text-xs);
    font-weight: 600;
    line-height: 1;
  }
  [data-size="md"] {
    width: 2rem;
    height: 2rem;
    font-size: var(--text-md);
  }
  [data-size="lg"] {
    width: 2.75rem;
    height: 2.75rem;
    border-radius: var(--radius-md);
    font-size: var(--text-xl);
  }
  .picture {
    /* A picture has no text to sit on: it sits where a letter's tile does, not below it. */
    vertical-align: middle;
    background: var(--surface-raised);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--border) 80%, transparent);
    overflow: hidden;
  }
  .picture img {
    width: 62%;
    height: 62%;
    object-fit: contain;
  }
  .fill {
    background: none;
    box-shadow: none;
  }
  .fill img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
</style>
