<script lang="ts">
  // The app's home page: what its extension sent, and a button that has the extension ask a question.
  let { refreshed, fresh, host }: { refreshed: number; fresh: number; host: { call(name: string): Promise<unknown> } } = $props();
</script>

<section class="today">
  <h2>Today's stories</h2>
  <p data-refreshed>Refreshed {refreshed} {refreshed === 1 ? "time" : "times"}</p>
  <button type="button" onclick={() => void host.call("refresh")}>Refresh</button>
  <p>{fresh} new</p>
  <button type="button" onclick={() => void host.call("read")}>Mark one read</button>
</section>

<style>
  .today {
    padding: 1.5rem;
    display: grid;
    gap: 0.75rem;
    justify-items: start;
  }
  button {
    padding: 0.375rem 0.75rem;
    border: 1px solid currentColor;
    border-radius: 0.5rem;
  }
</style>
