<script lang="ts">
  import type { Session } from "../session.svelte";
  // A component of a session that shows the sessions it started, each as it is now.
  let { session }: { session: Session } = $props();
</script>

<ul>
  {#each session.started as row (row.id)}
    {@const worker = session.open(row.id)}
    <li>{row.title}: {worker.doc?.status ?? "not here yet"} · {worker.items.length} items</li>
  {/each}
</ul>
