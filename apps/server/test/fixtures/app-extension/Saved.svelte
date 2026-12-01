<script lang="ts">
  // The app's second page.
  let { session }: { session: unknown } = $props();
  import Pages from "./Pages.svelte";
</script>

<div class="app">
  <Pages session={session as never} />

  <section class="saved">
    <h2>Saved for later</h2>
    <p>Nothing saved yet.</p>
  </section>
</div>

<style>
  .app {
    display: flex;
    flex-direction: column;
    min-height: 100cqh;
    container-type: inline-size;
  }
  .saved {
    padding: 1.5rem;
    display: grid;
    gap: 0.75rem;
  }
</style>
