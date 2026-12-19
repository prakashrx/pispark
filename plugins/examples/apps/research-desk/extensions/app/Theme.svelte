<script lang="ts">
  import type { Snippet } from "svelte";

  /**
   * The desk's look, shared by every page: an editorial reader in ink blue. One palette for light
   * and one for dark, following PiSpark's theme (the system's elsewhere), so PiSpark's own parts
   * drawn inside it (Markdown, a conversation) always match.
   */
  let { children }: { children: Snippet } = $props();
</script>

<div class="app">{@render children()}</div>

<style>
  .app {
    color-scheme: inherit;
    --bg: light-dark(#f5f4f0, #121318);
    --ink: light-dark(#1a1c24, #e8e9ef);
    --body: light-dark(#3d404c, #c4c7d4);
    --mute: light-dark(#6c6f7e, #9a9daf);
    --faint: light-dark(#b3b4bd, #5a5d6b);
    --line: light-dark(#e2e0da, #272a33);
    --accent: light-dark(#3b4fd8, #8b99ff);
    --danger: light-dark(#b42318, #f97066);
    --c1: var(--accent);
    --c2: light-dark(#c2410c, #fb923c);
    --c3: light-dark(#0f766e, #2dd4bf);
    --serif: "Iowan Old Style", "Source Serif 4", Georgia, serif;
    min-height: 100cqh;
    container-type: inline-size;
    background: var(--bg);
    color: var(--ink);
    font:
      15px/1.5 Inter,
      system-ui,
      "Segoe UI",
      sans-serif;
  }
</style>
