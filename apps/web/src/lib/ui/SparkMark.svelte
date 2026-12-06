<script lang="ts">
  /**
   * PiSpark's own mark: a rounded π with a spark at its corner, on the dusk tile. The same in every
   * theme: themes change the interface, the mark stays. Small sizes use a heavier drawing so it
   * stays crisp. Decorative; the name beside it, or the control it sits in, carries the meaning.
   *
   * It is also a status: while `live` the spark twinkles and the tile glows softly; a count sits at
   * its lower corner while something waits (`count`), and a "!" when something didn't work
   * (`failed`). The control it sits in says the same in words. With reduced motion the mark is
   * still and a steady ring shows around it instead.
   */
  let {
    size = 24,
    count = 0,
    failed = false,
    live = false,
  }: { size?: number; count?: number; failed?: boolean; live?: boolean } = $props();
  // One gradient per mark: ids are shared by the whole page.
  const id = $props.id();
  const heavy = $derived(size <= 32);
</script>

<span class="spark-mark" class:live aria-hidden="true">
  <svg width={size} height={size} viewBox="0 0 100 100">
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
  {#if count}<span class="badge">{count > 9 ? "9+" : count}</span>{:else if failed}<span class="badge failed">!</span>{/if}
</span>

<style>
  .spark-mark {
    position: relative;
    display: inline-block;
    flex-shrink: 0;
    line-height: 0;
    /* Its glow sits behind the tile, and nowhere else. */
    isolation: isolate;
  }
  svg {
    display: block;
  }
  .spark {
    transform-box: fill-box;
    transform-origin: center;
  }
  /* Working: the spark twinkles and the tile glows softly, slowly. It never flashes. */
  .live .spark {
    animation: twinkle 1.6s ease-in-out infinite;
  }
  .live::before {
    content: "";
    position: absolute;
    inset: -0.125rem;
    z-index: -1;
    border-radius: 30%;
    background: linear-gradient(135deg, #7b2cbf, #ff3d77, #ffb347);
    filter: blur(0.3125rem);
    animation: glow 1.6s ease-in-out infinite;
  }
  @keyframes twinkle {
    0%,
    100% {
      transform: scale(0.55) rotate(0deg);
      opacity: 0.6;
    }
    50% {
      transform: scale(1.3) rotate(90deg);
      opacity: 1;
    }
  }
  @keyframes glow {
    0%,
    100% {
      opacity: 0.1;
    }
    50% {
      opacity: 0.85;
    }
  }
  /* Reduced motion: still, with a steady ring around the tile. */
  @media (prefers-reduced-motion: reduce) {
    .live .spark {
      animation: none;
    }
    .live::before {
      inset: -0.1875rem;
      background: none;
      filter: none;
      border: 1.5px solid var(--interactive);
      animation: none;
    }
  }
  /* At the lower corner, so it never covers the spark. */
  .badge {
    position: absolute;
    bottom: -0.4375rem;
    right: -0.5625rem;
    min-width: 0.9375rem;
    height: 0.9375rem;
    padding: 0 0.1875rem;
    border-radius: var(--radius-full);
    background: var(--warning);
    color: #fff;
    font-size: 0.625rem;
    font-weight: 700;
    line-height: 0.9375rem;
    text-align: center;
    font-variant-numeric: tabular-nums;
    box-shadow: 0 0 0 2px var(--badge-ring, var(--background));
  }
  .badge.failed {
    background: var(--danger);
  }
</style>
