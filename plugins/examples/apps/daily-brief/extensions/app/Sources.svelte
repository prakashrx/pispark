<script lang="ts">
  import type { Host, Session } from "@pispark/extension";
  import Bar from "./Bar.svelte";
  import type { Source } from "./store.js";

  let { sources, city, host, session }: { sources: Source[]; city: string; host: Host; session: Session } = $props();
  let url = $state("");
  let name = $state("");
  let place = $state("");
  let problem = $state("");
  $effect(() => {
    place = city;
  });
  const act = (call: string, data: unknown) =>
    host.call(call, data).then(
      () => (problem = ""),
      (error: Error) => {
        problem = error.message;
        throw error;
      },
    );
  async function add(event: Event) {
    event.preventDefault();
    await act("addSource", { url: url.trim(), name });
    url = name = "";
  }
</script>

<div class="app">
  <div class="page">
    <Bar {session} />
    <h1>Sources</h1>
    <p class="mute">The brief reads these each morning: any site's RSS or Atom feed.</p>
    {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
    <ul>
      {#each sources as source (source.url)}
        <li>
          <span><b>{source.name}</b><small>{source.url}</small></span>
          <button type="button" class="quiet" aria-label={`Remove ${source.name}`} onclick={() => act("removeSource", source.url)}>
            Remove
          </button>
        </li>
      {/each}
    </ul>
    <form onsubmit={(event) => void add(event).catch(() => {})}>
      <input aria-label="Feed address" placeholder="https://example.com/feed.xml" bind:value={url} />
      <input aria-label="Name (optional)" placeholder="Name (optional)" bind:value={name} />
      <button type="submit" class="text" disabled={!url.trim()}>Add</button>
    </form>

    <h2>Weather</h2>
    <form onsubmit={(event) => (event.preventDefault(), void act("setCity", place).catch(() => {}))}>
      <input aria-label="Your city" placeholder="Your city" bind:value={place} />
      <button type="submit" class="text" disabled={place.trim() === city}>Save</button>
    </form>
  </div>
</div>

<style>
  .app {
    min-height: 100cqh;
    container-type: inline-size;
    background: #fdf8f1;
    color: #26211c;
    font:
      15px/1.5 Inter,
      system-ui,
      "Segoe UI",
      sans-serif;
  }
  .page {
    max-width: 44rem;
    margin: 0 auto;
    padding: 0 2.5rem 4rem;
  }
  h1 {
    font-family: "Iowan Old Style", "Source Serif 4", Georgia, serif;
    font-weight: 500;
    font-size: 2rem;
    margin: 1rem 0 0.25rem;
  }
  h2 {
    margin: 2.25rem 0 0.25rem;
    color: #857a6e;
    font-size: 0.8125rem;
    font-weight: 500;
    letter-spacing: 0.05em;
    text-transform: uppercase;
  }
  .mute {
    color: #857a6e;
    font-size: 0.875rem;
  }
  .problem {
    color: #b42318;
    font-size: 0.875rem;
  }
  ul {
    list-style: none;
    margin: 1rem 0 0;
    padding: 0;
  }
  li {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 0.75rem 0;
    border-top: 1px solid #efe5d8;
  }
  li span {
    flex: 1;
    min-width: 0;
  }
  li b {
    display: block;
    font-weight: 550;
  }
  small {
    display: block;
    color: #857a6e;
    font-size: 0.78rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  form {
    display: flex;
    gap: 0.75rem;
    align-items: center;
    padding: 0.75rem 0;
    border-top: 1px solid #efe5d8;
    flex-wrap: wrap;
  }
  input {
    flex: 1;
    min-width: 10rem;
    font: inherit;
    color: inherit;
    padding: 0.5rem 0.75rem;
    border: 1px solid #e6dccd;
    border-radius: 0.625rem;
    background: #fffdf9;
  }
  input:focus-visible,
  button:focus-visible {
    outline: 2px solid #c9531f;
    outline-offset: 2px;
  }
  button {
    font: inherit;
    background: none;
    border: 0;
    padding: 0;
    cursor: pointer;
  }
  .text {
    color: #c9531f;
    font-weight: 550;
  }
  .text:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .quiet {
    color: #857a6e;
    font-size: 0.8125rem;
  }
  .quiet:hover {
    color: #b42318;
  }
  @container (max-width: 44rem) {
    .page {
      padding: 0 1.25rem 3rem;
    }
  }
</style>
