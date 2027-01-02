<script lang="ts">
  /** The view's own small drawings. */
  let { name }: { name: string } = $props();
</script>

<svg
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.8"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  {#if name === "back"}<path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  {:else if name === "reload"}<path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" />
  {:else if name === "point"}<path d="m4 4 6.5 16 2.3-6.7L19.5 11Z" /><path d="m13 13 6 6" />
  {:else if name === "outside"}<path d="M14 4h6v6" /><path d="M20 4 10 14" /><path
      d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"
    />
  {:else if name === "phone"}<rect x="7" y="2.5" width="10" height="19" rx="2" /><path d="M11 18h2" />
  {:else if name === "tablet"}<rect x="4" y="2.5" width="16" height="19" rx="2" /><path d="M11 18h2" />
  {:else if name === "desktop"}<rect x="2.5" y="4" width="19" height="13" rx="2" /><path d="M8 21h8M12 17v4" />
  {:else if name === "sleep"}<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z" />
  {:else if name === "more"}<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="2.6" />
  {:else if name === "earlier"}<path d="m15 18-6-6 6-6" />
  {:else if name === "later"}<path d="m9 18 6-6-6-6" />
  {/if}
</svg>

<style>
  svg {
    width: 1rem;
    height: 1rem;
  }
</style>
