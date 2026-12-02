<script lang="ts">
  /** The first thing in a conversation an app is built in, until something has been said. */
  let { name = "", made = false }: { name?: string; made?: boolean } = $props();
</script>

<section class="start">
  <h2>{made ? `What should change in ${name}?` : `What should ${name} do?`}</h2>
  {#if made}
    <p>
      Say it in your own words. App Builder changes {name} itself, and you see it running in the Preview. If you don't like a change, undo it
      in one click.
    </p>
  {:else}
    <p>
      Say it in your own words: what you want to see, what it should keep, and what it should do without you. App Builder plans it with you,
      builds it, and shows it to you running in the Preview.
    </p>
  {/if}
</section>

<style>
  .start {
    max-width: 34rem;
    margin: 12vh auto 0;
    padding: 0 1rem;
    text-align: center;
    color: var(--muted-foreground);
    font-family: var(--font-sans);
    font-size: var(--text-md);
  }
  h2 {
    margin: 0 0 0.5rem;
    color: var(--foreground);
    font-size: var(--text-xl);
    font-weight: 600;
  }
  p {
    margin: 0;
  }
</style>
