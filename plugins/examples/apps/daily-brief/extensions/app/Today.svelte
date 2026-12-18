<script lang="ts">
  import type { Host, Session } from "@pispark/extension";
  import Bar from "./Bar.svelte";
  import type { Brief, Story } from "./store.js";

  let {
    brief,
    writing,
    problem,
    city,
    host,
    session,
  }: { brief?: Brief; writing: boolean; problem: string; city: string; host: Host; session: Session } = $props();

  // Local dates, as the person reads them ("sv" writes YYYY-MM-DD).
  const today = new Date().toLocaleDateString("sv");
  const day = (date: string) => new Date(`${date}T12:00`).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
  async function talk(story: Story) {
    const id = await host.call("open", story);
    if (typeof id === "string") await host.openSession(id);
  }
</script>

<div class="app">
  <div class="page">
    <Bar {session}>
      {#if writing}<span class="status">Writing…</span>{:else if brief?.date !== today}<button
          type="button"
          class="text"
          onclick={() => host.call("write")}
        >
          Write today's now
        </button>{:else}<span class="status">
          Ready at {new Date(brief.written).toLocaleTimeString(undefined, { timeStyle: "short" })}
        </span>{/if}
    </Bar>

    {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
    {#if brief}
      <p class="kick">{day(brief.date)} · {brief.counts.stories} stories from {brief.counts.sources} sources</p>
      <h1 class="serif">{brief.opening}</h1>
      {#if brief.weather}
        <div class="weather">
          <span class="sun" aria-hidden="true"></span>
          <p><span class="now">{brief.weather.now}°</span> <span class="mute">{brief.weather.place} · {brief.weather.words}</span></p>
          <ul class="hours" aria-label="Later today">
            {#each brief.weather.hours as hour (hour.time)}<li>{hour.time.replace(/^0/, "")}<b>{hour.temperature}°</b></li>{/each}
          </ul>
        </div>
      {:else if !city}
        <p class="mute small">
          Add your city on <button type="button" class="text" onclick={() => session.showView("sources")}>Sources</button> for the weather.
        </p>
      {/if}

      <h2 class="section">Three things</h2>
      <ol class="three">
        {#each brief.three as story, index (index)}
          <li>
            <span class="n serif">{index + 1}</span>
            <div>
              <h3 class="serif">
                {#if story.link}<a href={story.link} target="_blank" rel="noreferrer">{story.title}</a>{:else}{story.title}{/if}
              </h3>
              {#if story.why}<p>{story.why}</p>{/if}
              <p class="src">
                {story.source} · <button type="button" class="text small" onclick={() => talk(story)}>Talk it through</button>
              </p>
            </div>
          </li>
        {/each}
      </ol>

      {#if brief.also.length}
        <h2 class="section">Also today</h2>
        <ul class="also">
          {#each brief.also as story, index (index)}
            <li>
              {#if story.link}<a href={story.link} target="_blank" rel="noreferrer">{story.title}</a>{:else}{story.title}{/if}<small>
                {story.source}
              </small>
            </li>
          {/each}
        </ul>
      {/if}
      <p class="next mute small">Each morning at 7:00, once you allow it in App info.</p>
    {:else if writing}
      <p class="kick">{day(today)}</p>
      <h1 class="serif dim">Writing your first brief…</h1>
      <p class="mute">Reading your sources and the weather. This takes a minute.</p>
    {:else}
      <h1 class="serif dim">No brief yet.</h1>
      <button type="button" class="text" onclick={() => host.call("write")}>Write one now</button>
    {/if}
  </div>
</div>

<style>
  .app {
    --bg: #fdf8f1;
    --ink: #26211c;
    --mute: #857a6e;
    --line: #efe5d8;
    --accent: #c9531f;
    min-height: 100cqh;
    container-type: inline-size;
    background: radial-gradient(70rem 24rem at 70% -8rem, #fde2c8, transparent 70%), var(--bg);
    color: var(--ink);
    font:
      15px/1.5 Inter,
      system-ui,
      "Segoe UI",
      sans-serif;
  }
  .serif {
    font-family: "Iowan Old Style", "Source Serif 4", Georgia, serif;
  }
  .page {
    max-width: 61rem;
    margin: 0 auto;
    padding: 0 2.5rem 4rem;
  }
  button {
    font: inherit;
    background: none;
    border: 0;
    padding: 0;
    cursor: pointer;
  }
  button:focus-visible,
  a:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .text {
    color: var(--accent);
    font-weight: 550;
    font-size: 0.875rem;
  }
  .status,
  .mute {
    color: var(--mute);
  }
  .small {
    font-size: 0.8125rem;
  }
  .problem {
    color: #b42318;
    font-size: 0.875rem;
  }
  .kick {
    margin: 1.5rem 0 0;
    color: var(--mute);
    font-size: 0.8125rem;
    letter-spacing: 0.05em;
    text-transform: uppercase;
  }
  h1 {
    font-size: 2.875rem;
    line-height: 1.08;
    font-weight: 500;
    letter-spacing: -0.02em;
    margin: 0.5rem 0 1.375rem;
    max-width: 48rem;
  }
  h1.dim {
    color: var(--mute);
  }
  .weather {
    display: flex;
    align-items: center;
    gap: 1.125rem;
    padding: 0.875rem 0;
    border-block: 1px solid var(--line);
  }
  .weather p {
    margin: 0;
  }
  .sun {
    flex: none;
    width: 2.125rem;
    height: 2.125rem;
    border-radius: 50%;
    background: radial-gradient(circle at 40% 40%, #ffc46b, #f08a3a);
    box-shadow: 0 0 0 6px #fde7cf;
  }
  .now {
    font-size: 1.625rem;
    font-weight: 600;
    letter-spacing: -0.02em;
  }
  .hours {
    margin: 0 0 0 auto;
    padding: 0;
    list-style: none;
    display: flex;
    gap: 1rem;
    color: var(--mute);
    font-size: 0.8125rem;
    text-align: center;
  }
  .hours b {
    display: block;
    color: var(--ink);
    font-weight: 550;
    font-size: 0.875rem;
  }
  .section {
    margin: 2.375rem 0 0.375rem;
    color: var(--mute);
    font-size: 0.8125rem;
    font-weight: 500;
    letter-spacing: 0.05em;
    text-transform: uppercase;
  }
  .three {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .three li {
    display: grid;
    grid-template-columns: 1.75rem 1fr;
    gap: 0.875rem;
    padding: 1.125rem 0;
    border-bottom: 1px solid var(--line);
  }
  .n {
    font-size: 1.5rem;
    color: var(--accent);
    line-height: 1.1;
  }
  h3 {
    font-size: 1.375rem;
    font-weight: 500;
    margin: 0 0 0.375rem;
    line-height: 1.25;
  }
  a {
    color: inherit;
    text-decoration: none;
  }
  a:hover {
    text-decoration: underline;
    text-decoration-color: var(--accent);
  }
  .three p {
    margin: 0;
    color: #5b5249;
    line-height: 1.6;
  }
  .three .src {
    margin-top: 0.375rem;
    color: var(--mute);
    font-size: 0.8rem;
  }
  .text.small {
    font-size: 0.8rem;
  }
  .also {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: 1fr 1fr;
    column-gap: 2.25rem;
  }
  .also li {
    padding: 0.8125rem 0;
    border-bottom: 1px solid var(--line);
    font-weight: 550;
    line-height: 1.35;
  }
  .also small {
    display: block;
    color: var(--mute);
    font-weight: 400;
    font-size: 0.78rem;
  }
  .next {
    margin-top: 2.5rem;
  }
  @container (max-width: 44rem) {
    .page {
      padding: 0 1.25rem 3rem;
    }
    h1 {
      font-size: 2.05rem;
    }
    .hours {
      display: none;
    }
    .also {
      grid-template-columns: 1fr;
    }
    h3 {
      font-size: 1.2rem;
    }
  }
</style>
