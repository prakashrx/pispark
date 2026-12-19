<script lang="ts">
  import type { Snippet } from "svelte";

  /**
   * The brief's look, shared by every page: a warm morning paper. One palette for light and one for
   * dark, following PiSpark's theme (the system's elsewhere).
   */
  let { children }: { children: Snippet } = $props();
</script>

<div class="app">{@render children()}</div>

<style>
  .app {
    color-scheme: inherit;
    --bg: light-dark(#fdf8f1, #17130f);
    --glow: light-dark(#fde2c8, #3a2414);
    --ink: light-dark(#26211c, #f1e9df);
    --body: light-dark(#5b5249, #cbbfb1);
    --mute: light-dark(#857a6e, #a3968a);
    --line: light-dark(#efe5d8, #2d2620);
    --field: light-dark(#fffdf9, #1f1a15);
    --field-line: light-dark(#e6dccd, #3a3129);
    --accent: light-dark(#c9531f, #f58a4f);
    --danger: light-dark(#b42318, #f97066);
    --serif: "Iowan Old Style", "Source Serif 4", Georgia, serif;
    min-height: 100cqh;
    container-type: inline-size;
    background: radial-gradient(70rem 24rem at 70% -8rem, var(--glow), transparent 70%), var(--bg);
    color: var(--ink);
    font:
      15px/1.5 Inter,
      system-ui,
      "Segoe UI",
      sans-serif;
  }
</style>
