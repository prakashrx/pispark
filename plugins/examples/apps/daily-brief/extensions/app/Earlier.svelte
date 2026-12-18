<script lang="ts">
  import type { Session } from "@pispark/extension";
  import Bar from "./Bar.svelte";

  let { briefs, session }: { briefs: { date: string; opening: string; headlines: string[] }[]; session: Session } = $props();
  const day = (date: string) =>
    new Date(`${date}T12:00`).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" });
</script>

<div class="app">
  <div class="page">
    <Bar {session} />
    <h1>Earlier briefs</h1>
    {#each briefs as brief (brief.date)}
      <section>
        <p class="day">{day(brief.date)}</p>
        <p class="opening">{brief.opening}</p>
        <ul>
          {#each brief.headlines as headline (headline)}<li>{headline}</li>{/each}
        </ul>
      </section>
    {:else}
      <p class="empty">Briefs you've had show here from tomorrow.</p>
    {/each}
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
    max-width: 48rem;
    margin: 0 auto;
    padding: 0 2.5rem 4rem;
  }
  h1,
  .opening {
    font-family: "Iowan Old Style", "Source Serif 4", Georgia, serif;
    font-weight: 500;
  }
  h1 {
    font-size: 2rem;
    margin: 1rem 0 1rem;
  }
  section {
    padding: 1rem 0;
    border-top: 1px solid #efe5d8;
  }
  .day,
  .empty {
    margin: 0;
    color: #857a6e;
    font-size: 0.8125rem;
  }
  .opening {
    margin: 0.25rem 0 0.5rem;
    font-size: 1.125rem;
  }
  ul {
    margin: 0;
    padding-left: 1.125rem;
    color: #5b5249;
    font-size: 0.875rem;
  }
  @container (max-width: 44rem) {
    .page {
      padding: 0 1.25rem 3rem;
    }
  }
</style>
