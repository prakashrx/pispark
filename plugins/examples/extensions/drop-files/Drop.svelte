<script lang="ts">
  import type { Host, Session } from "@pispark/extension";

  let { files, host, session }: { files: { name: string; size: number }[]; host: Host; session: Session } = $props();
  let over = $state(false);
  let busy = $state(false);
  let problem = $state("");

  async function take(list: FileList | null | undefined) {
    if (!list?.length) return;
    busy = true;
    problem = "";
    try {
      for (const file of list) await host.put(file.name.replace(/[^\w.-]+/g, "-"), file);
      await host.call("dropped");
    } catch (error) {
      problem = (error as Error).message;
    } finally {
      busy = false;
    }
  }
  const size = (bytes: number) => (bytes > 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.ceil(bytes / 1e3)} KB`);
</script>

<div class="view">
  <label
    class="zone"
    class:over
    ondragover={(event) => {
      event.preventDefault();
      over = true;
    }}
    ondragleave={() => (over = false)}
    ondrop={(event) => {
      event.preventDefault();
      over = false;
      void take(event.dataTransfer?.files);
    }}
  >
    <input type="file" multiple onchange={(event) => take(event.currentTarget.files)} />
    {busy ? "Sending…" : "Drop files here, or choose them"}
  </label>
  {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
  <ul>
    {#each files as file (file.name)}
      <li><a href={host.file(file.name)} target="_blank" rel="noreferrer">{file.name}</a><span>{size(file.size)}</span></li>
    {/each}
  </ul>
  {#if files.length}
    <button type="button" onclick={() => session.insert("Look at the files I dropped (dropped_files) and ")}>Ask about them</button>
  {/if}
</div>

<style>
  .view {
    box-sizing: border-box;
    width: 100%;
    padding: 1rem;
  }
  .zone {
    display: grid;
    place-items: center;
    min-height: 8rem;
    border: 1.5px dashed var(--border);
    border-radius: var(--radius-lg);
    color: var(--muted-foreground);
    font-size: var(--text-sm);
    cursor: pointer;
  }
  .zone.over,
  .zone:focus-within {
    border-color: var(--interactive-text);
    color: var(--foreground);
  }
  input {
    position: absolute;
    opacity: 0;
    width: 1px;
  }
  ul {
    list-style: none;
    margin: 1rem 0;
    padding: 0;
  }
  li {
    display: flex;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.5rem 0;
    border-bottom: 1px solid var(--border);
    font-size: var(--text-sm);
  }
  li span {
    color: var(--muted-foreground);
  }
  a {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  button {
    color: var(--interactive-text);
    font-size: var(--text-sm);
    font-weight: 500;
  }
  .problem {
    color: var(--danger-foreground);
    font-size: var(--text-sm);
  }
</style>
