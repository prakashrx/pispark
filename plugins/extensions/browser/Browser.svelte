<script lang="ts">
  /** The page a session's agent has open: live, or as it was after one of the agent's steps. */
  type Size = { width: number; height: number };
  type Step = { n: number; what: string; url: string; size: Size; at?: { x: number; y: number }; problems: string[] };
  type Host = { call: (name: string, data?: unknown) => Promise<unknown>; file: (path: string) => string };
  let {
    url = "",
    size = { width: 1280, height: 800 },
    frame = 0,
    steps = [],
    host,
  }: { url?: string; size?: Size; frame?: number; steps?: Step[]; host: Host } = $props();

  const SIZES = [
    ["phone", "Phone", 390],
    ["tablet", "Tablet", 768],
    ["desktop", "Desktop", 1280],
  ] as const;

  /** The step being looked at; none while the page shows live. */
  let chosen = $state<number | undefined>();
  let busy = $state(false);
  let error = $state<string | undefined>();

  const at = $derived(steps.findIndex((step) => step.n === chosen));
  const step = $derived(at < 0 ? undefined : steps[at]);
  const shown = $derived(step?.size ?? size);
  const picture = $derived(step ? host.file(`step-${step.n}.jpg`) : frame ? host.file(`page-${frame}.jpg`) : undefined);
  const where = $derived(
    step
      ? `Step ${at + 1} of ${steps.length}: ${step.what}`
      : steps.length
        ? `Live, after ${steps.length} ${steps.length === 1 ? "step" : "steps"}`
        : "Live",
  );

  /** Earlier or later than what shows. Past the last step is the live page. */
  function move(by: number) {
    const to = (step ? at : steps.length) + by;
    chosen = steps[to]?.n;
  }

  async function ask(name: string, data?: unknown) {
    busy = true;
    error = undefined;
    try {
      await host.call(name, data);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }
</script>

<div class="browser">
  <div class="bar">
    <p class="address" title={step?.url ?? url}>{step?.url ?? url}</p>
    <div class="sizes" role="group" aria-label="Page size">
      {#each SIZES as [key, label, width] (key)}
        <button type="button" aria-pressed={size.width === width} disabled={busy} onclick={() => ask("size", key)}>{label}</button>
      {/each}
    </div>
    <button type="button" disabled={busy} onclick={() => ask("close")}>Close browser</button>
  </div>
  {#if error}<p class="error" role="alert">{error}</p>{/if}

  <div class="stage">
    {#if picture}
      <div class="page" style:--w={shown.width} style:--h={shown.height}>
        <img src={picture} alt={step ? `The page after this step: ${step.what}` : "The page as it is now"} />
        {#if step?.at}
          <span
            class="mark"
            style:left={`${(step.at.x / shown.width) * 100}%`}
            style:top={`${(step.at.y / shown.height) * 100}%`}
            aria-hidden="true"
          ></span>
        {/if}
      </div>
    {:else}
      <p class="quiet">Waiting for the page…</p>
    {/if}
  </div>

  <div class="steps">
    <button type="button" aria-label="Earlier step" disabled={!steps.length || at === 0} onclick={() => move(-1)}>‹</button>
    <p class="where" role="status">{where}</p>
    <button type="button" aria-label="Later step" disabled={!step} onclick={() => move(1)}>›</button>
    {#if step}<button type="button" onclick={() => (chosen = undefined)}>Back to live</button>{/if}
  </div>
  {#if step?.problems.length}
    <ul class="problems" aria-label="What the page reported at this step">
      {#each step.problems as problem, i (i)}<li>{problem}</li>{/each}
    </ul>
  {/if}
</div>

<style>
  .browser {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding: 0.75rem 1rem 1rem;
    color: var(--foreground);
    font-family: var(--font-sans);
    font-size: var(--text-sm);
  }
  .bar,
  .steps {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  p {
    margin: 0;
  }
  .address {
    flex: 1 1 12rem;
    min-width: 0;
    padding: 0.3rem 0.6rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    color: var(--muted-foreground);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sizes {
    display: flex;
  }
  .sizes button {
    border-radius: 0;
    margin-left: -1px;
  }
  .sizes button:first-child {
    border-radius: var(--radius-md) 0 0 var(--radius-md);
    margin-left: 0;
  }
  .sizes button:last-child {
    border-radius: 0 var(--radius-md) var(--radius-md) 0;
  }
  .sizes button[aria-pressed="true"] {
    background: var(--chip);
    font-weight: 600;
  }
  .stage {
    flex: 1;
    min-height: 12rem;
    display: flex;
    justify-content: center;
    align-items: flex-start;
    padding: 0.5rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--muted);
    container-type: size;
  }
  /* As wide as the stage lets it be at the page's own proportions, and never larger than life. */
  .page {
    position: relative;
    flex: none;
    width: min(100cqw, calc(100cqh * var(--w) / var(--h)), calc(var(--w) * 1px));
    aspect-ratio: var(--w) / var(--h);
    background: #fff;
    box-shadow: 0 1px 4px rgb(0 0 0 / 0.15);
  }
  img {
    display: block;
    width: 100%;
    height: 100%;
  }
  /* Where the agent pointed, shown to the person only: a ring with a dot, so it does not rest on colour. */
  .mark {
    position: absolute;
    width: 1.5rem;
    height: 1.5rem;
    margin: -0.75rem 0 0 -0.75rem;
    border: 2px solid var(--accent-fill);
    border-radius: 50%;
    background: radial-gradient(var(--accent-fill) 0 2px, transparent 3px);
    box-shadow: 0 0 0 2px #fff;
    pointer-events: none;
  }
  .where {
    flex: 1 1 10rem;
    min-width: 0;
  }
  .quiet {
    color: var(--muted-foreground);
    align-self: center;
  }
  .error {
    color: var(--danger);
  }
  .problems {
    margin: 0;
    padding-left: 1.2rem;
    color: var(--muted-foreground);
    max-height: 6rem;
    overflow: auto;
  }
  button {
    min-height: 2rem;
    padding: 0.25rem 0.7rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--foreground);
    font: inherit;
    cursor: pointer;
  }
  button:hover:not(:disabled) {
    background: var(--muted);
  }
  button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  button:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 1px;
  }
  @container (max-width: 30rem) {
    .browser {
      padding: 0.5rem;
    }
    button {
      min-height: 2.75rem;
    }
  }
</style>
