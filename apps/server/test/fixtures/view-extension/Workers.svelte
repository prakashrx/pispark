<script lang="ts">
  // The sessions this session started, each as it is now, and a file handed to the extension.
  type Item = { role: string; parts: { text?: string }[] };
  type Worker = { connection: string; items: Item[]; stop: () => Promise<void> };
  type Session = { started: { id: string; title?: string; ask?: { state: string } }[]; open: (id: string) => Worker };
  type Host = { call: (name: string, data?: unknown) => Promise<unknown>; put: (path: string, data: Blob) => Promise<{ size: number }> };
  let { session, host }: { session: Session; host: Host } = $props();
  let received = $state("");
  const said = (worker: Worker) =>
    worker.items
      .findLast((item) => item.role === "assistant")
      ?.parts.map((part) => part.text ?? "")
      .join("") ?? "nothing yet";
  async function take(event: Event, folder = "") {
    const file = (event.currentTarget as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      await host.put(folder + file.name, file);
      received = String(await host.call("received", file.name));
    } catch (error) {
      received = (error as Error).message;
    }
  }
</script>

<section aria-label="Workers">
  <ul aria-label="Started sessions">
    {#each session.started as row (row.id)}
      {@const worker = session.open(row.id)}
      <li>
        {row.title} · {row.ask?.state} · {worker.connection} · {said(worker)}
        <button type="button" onclick={() => worker.stop()}>Stop {row.title}</button>
      </li>
    {:else}
      <li>Nothing started</li>
    {/each}
  </ul>
  <label>Hand over a file <input type="file" onchange={take} /></label>
  <label>Hand over a file elsewhere <input type="file" onchange={(event) => take(event, "../")} /></label>
  <p role="status">{received}</p>
</section>
