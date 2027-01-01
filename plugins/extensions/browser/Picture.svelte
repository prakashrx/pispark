<script lang="ts">
  /** A small picture of a page from its top, as wide as its box, with a mark where something was done. */
  import type { Size, Spot } from "./shown.svelte";

  let { src, size, at }: { src?: string; size: Size; at?: Spot } = $props();
  /** An old picture is not kept for ever: its box then stays plain. */
  let gone = $state<string>();
</script>

<span class="picture">
  {#if src && gone !== src}
    <span class="page" style:aspect-ratio={`${size.width} / ${size.height}`}>
      <img {src} alt="" draggable="false" onerror={() => (gone = src)} />
      {#if at}
        <span class="mark" style:left={`${(at.x / size.width) * 100}%`} style:top={`${(at.y / size.height) * 100}%`}></span>
      {/if}
    </span>
  {/if}
</span>

<style>
  .picture {
    display: block;
    overflow: hidden;
    width: 100%;
    height: 100%;
    border-radius: inherit;
    background: var(--muted);
  }
  .page {
    position: relative;
    display: block;
    width: 100%;
  }
  img {
    display: block;
    width: 100%;
    height: 100%;
  }
  .mark {
    position: absolute;
    width: 1rem;
    height: 1rem;
    margin: -0.5rem 0 0 -0.5rem;
    box-sizing: border-box;
    border: 2px solid var(--accent-fill);
    border-radius: 50%;
    background: radial-gradient(var(--accent-fill) 0 1.5px, transparent 2.5px);
    box-shadow: 0 0 0 1.5px #fff;
  }
</style>
