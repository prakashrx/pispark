<script lang="ts">
  /** The first thing in a conversation an app is built in, until something has been said. */
  let { name = "", published = false }: { name?: string; published?: boolean } = $props();
</script>

<section class="start">
  <h2>{published ? `What should change in ${name}?` : `What should ${name} do?`}</h2>
  {#if published}
    <p>
      Say it in your own words. App Builder changes a draft, which you see running beside this conversation. {name} on Home stays as it is until
      you publish.
    </p>
  {:else}
    <p>
      Say it in your own words: what you want to see, what it should keep, and what it should do without you. App Builder plans it with you,
      builds it in a draft, and shows it beside this conversation.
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
