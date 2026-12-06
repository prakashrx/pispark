<script lang="ts">
  /**
   * PiSpark's own mark: a rounded π with a spark at its corner, on the dusk tile. The same in every
   * theme: themes change the interface, the mark stays. Small sizes use a heavier drawing so it
   * stays crisp. Decorative; the name beside it, or the control it sits in, carries the meaning.
   */
  let { size = 24 }: { size?: number } = $props();
  // One gradient per mark: ids are shared by the whole page.
  const id = $props.id();
  const heavy = $derived(size <= 32);
</script>

<svg class="spark-mark" width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
  <defs>
    <linearGradient id="{id}-dusk" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#7b2cbf" /><stop offset=".5" stop-color="#ff3d77" /><stop offset="1" stop-color="#ffb347" />
    </linearGradient>
  </defs>
  <rect width="100" height="100" rx="23" fill="url(#{id}-dusk)" />
  <g transform="translate(-4 3)" fill="#fff">
    {#if heavy}
      <rect x="20" y="30" width="46" height="14" rx="7" /><rect x="31" y="30" width="14" height="44" rx="7" />
      <path d="M55 37 Q55 62 66 74" stroke="#fff" stroke-width="14" stroke-linecap="round" fill="none" />
      <path class="spark" d="M78,13 Q80.94,24.06 92,27 Q80.94,29.94 78,41 Q75.06,29.94 64,27 Q75.06,24.06 78,13Z" fill="#ffe27a" />
    {:else}
      <rect x="20" y="30" width="46" height="11" rx="5.5" /><rect x="31" y="30" width="11" height="44" rx="5.5" />
      <path d="M55 35.5 Q55 62 66 74" stroke="#fff" stroke-width="11" stroke-linecap="round" fill="none" />
      <path class="spark" d="M77,16 Q79.52,25.48 89,28 Q79.52,30.52 77,40 Q74.48,30.52 65,28 Q74.48,25.48 77,16Z" fill="#ffe27a" />
    {/if}
  </g>
</svg>

<style>
  .spark-mark {
    display: block;
    flex-shrink: 0;
  }
</style>
