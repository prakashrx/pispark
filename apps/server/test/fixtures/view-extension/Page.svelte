<script lang="ts">
  // A static file of the extension: the import is its address.
  import mark from "./mark.svg";

  type Host = {
    call: (name: string, data?: unknown) => Promise<unknown>;
    file: (path: string) => string;
    bar: (node: HTMLElement) => void;
  };
  let { title, tools = false, host }: { title: string; tools?: boolean; host: Host } = $props();
  let used = $state(0);
  let items = $state<string[]>([]);
  let failed = $state("");
  // A data file from the folder the placement named.
  $effect(() => {
    fetch(host.file("items.json"))
      .then((response) => response.json())
      .then(
        (data: { items: string[] }) => (items = data.items),
        (error) => (failed = String(error)),
      );
  });
</script>

<!-- A control of the view's own, shown in the bar of the panel or screen the view is in. -->
{#if tools}<div use:host.bar><button type="button" onclick={() => used++}>Second tool</button></div>{/if}
<section class="page" aria-label={title}>
  <h2><img src={mark} alt="Fixture mark" width="24" height="24" /> {title}</h2>
  <ul>
    {#each items as item (item)}<li>{item}</li>{/each}
  </ul>
  {#if failed}<p role="alert">{failed}</p>{/if}
  {#if used}<p>Tool used {used}</p>{/if}
  <button type="button" onclick={() => host.call("remove")}>Remove this page</button>
</section>

<style>
  .page {
    flex: 1;
    padding: 1.5rem;
    color: var(--foreground);
    background: var(--muted);
  }
  h2 {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin: 0 0 1rem;
  }
</style>
