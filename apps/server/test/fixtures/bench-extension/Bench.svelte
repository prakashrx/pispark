<script lang="ts">
  // The app is PiSpark's part; the box, its width and what is around it are this component's.
  let { agent, host }: { agent: string; host: { App: import("svelte").Component<{ agent: string }> } } = $props();
  let phone = $state(false);
</script>

<div class="bench">
  <label><input type="checkbox" bind:checked={phone} /> Phone size</label>
  <div class="box" class:phone data-box><host.App {agent} /></div>
</div>

<style>
  .bench {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    height: 100cqh;
    padding: 0.5rem;
  }
  .box {
    flex: 1;
    min-height: 0;
    width: 100%;
    margin: 0 auto;
    border: 1px solid currentColor;
  }
  .box.phone {
    width: 390px;
    max-width: 100%;
  }
</style>
