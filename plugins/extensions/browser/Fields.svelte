<script lang="ts">
  /** What goes to a site, or went: each field by its name, and pictures as pictures. */
  import type { Host } from "@pispark/extension";
  import type { Sent } from "./shown.svelte";

  let { fields, host }: { fields: Sent[]; host: Host } = $props();
</script>

<dl>
  {#each fields as { name, value, files }, i (i)}
    <dt>{name}</dt>
    <dd>
      {#each files ?? [] as file, i (i)}
        {#if file.picture}<img src={host.file(file.picture)} alt={file.name} title={file.name} />{:else}<span class="file">
            {file.name}
          </span>{/if}
      {/each}
      {#if value}<span>{value}</span>{/if}
    </dd>
  {/each}
</dl>

<style>
  dl {
    display: grid;
    grid-template-columns: fit-content(38%) 1fr;
    gap: 0.5rem 1.25rem;
    margin: 0;
    font-size: 0.875rem;
    line-height: 1.4;
  }
  dt {
    color: var(--muted-foreground);
    overflow-wrap: anywhere;
  }
  dd {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 0.375rem;
    min-width: 0;
    margin: 0;
    overflow-wrap: anywhere;
  }
  dd span {
    white-space: pre-line;
  }
  img {
    width: 2.75rem;
    height: 2.75rem;
    border-radius: 0.375rem;
    object-fit: cover;
  }
  .file {
    width: 100%;
  }
</style>
