<script lang="ts">
  /** The page a session's agent has open: live, or as it was after one of the agent's steps. */
  type Size = { width: number; height: number };
  type Step = { n: number; picture: number; what: string; url: string; size: Size; at?: { x: number; y: number }; problems: string[] };
  type Host = {
    call: (name: string, data?: unknown) => Promise<unknown>;
    file: (path: string) => string;
    /** Puts an element in the bar of the panel or screen this view is shown in. */
    bar?: (node: HTMLElement) => void;
  };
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
  // svelte-ignore state_referenced_locally
  const bar = host.bar ?? (() => {});

  /** The step being looked at; none while the page shows live. */
  let chosen = $state<number | undefined>();
  let busy = $state(false);
  let error = $state<string | undefined>();

  const at = $derived(steps.findIndex((step) => step.n === chosen));
  const step = $derived(at < 0 ? undefined : steps[at]);
  const shown = $derived(step?.size ?? size);
  const address = $derived(step?.url ?? url);
  const picture = $derived(step ? host.file(`step-${step.picture}.jpg`) : frame ? host.file(`page-${frame}.jpg`) : undefined);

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

{#snippet icon(name: string)}
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    {#if name === "reload"}<path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" />
    {:else if name === "phone"}<rect x="7" y="2.5" width="10" height="19" rx="2" /><path d="M11 18h2" />
    {:else if name === "tablet"}<rect x="4" y="2.5" width="16" height="19" rx="2" /><path d="M11 18h2" />
    {:else if name === "desktop"}<rect x="2.5" y="4" width="19" height="13" rx="2" /><path d="M8 21h8M12 17v4" />
    {:else if name === "stop"}<path d="M12 3v9" /><path d="M6.3 6.8a8 8 0 1 0 11.4 0" />
    {:else if name === "earlier"}<path d="m15 18-6-6 6-6" />
    {:else if name === "later"}<path d="m9 18 6-6-6-6" />
    {/if}
  </svg>
{/snippet}

<div class="browser">
  <div class="bar" use:bar>
    <button type="button" aria-label="Reload" title="Reload" disabled={busy} onclick={() => ask("reload")}>
      {@render icon("reload")}
    </button>
    <p class="address" title={address}>{address.replace(/^https?:\/\//, "")}</p>
    <div class="sizes" role="group" aria-label="Page size">
      {#each SIZES as [key, label, width] (key)}
        <button
          type="button"
          aria-label={label}
          title={`${label} · ${width} px wide`}
          aria-pressed={size.width === width}
          disabled={busy}
          onclick={() => ask("size", key)}
        >
          {@render icon(key)}
        </button>
      {/each}
    </div>
    <button type="button" aria-label="Stop the browser" title="Stop the browser" disabled={busy} onclick={() => ask("close")}>
      {@render icon("stop")}
    </button>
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

  {#if step?.problems.length}
    <ul class="problems" aria-label="What the page reported at this step">
      {#each step.problems as problem, i (i)}<li>{problem}</li>{/each}
    </ul>
  {/if}
  <div class="status">
    <p class="where" role="status">
      {#if step}Step {at + 1} of {steps.length} · {step.what}{:else}<span class="live" aria-hidden="true"></span>Live{/if}
    </p>
    {#if step}<button type="button" class="words" onclick={() => (chosen = undefined)}>Back to live</button>{/if}
    {#if steps.length}
      <button type="button" aria-label="Earlier step" title="Earlier step" disabled={at === 0} onclick={() => move(-1)}>
        {@render icon("earlier")}
      </button>
      <button type="button" aria-label="Later step" title="Later step" disabled={!step} onclick={() => move(1)}>
        {@render icon("later")}
      </button>
    {/if}
  </div>
</div>

<style>
  .browser {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--muted);
    color: var(--foreground);
    font-family: var(--font-sans);
    font-size: var(--text-sm);
  }
  /* One row of controls. PiSpark shows it in the bar of the panel or screen; elsewhere it stays on top of the page. */
  .bar {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 0.125rem;
    font-family: var(--font-sans);
    font-size: var(--text-sm);
    font-weight: 400;
  }
  .browser > .bar {
    flex: none;
    padding: 0.25rem 0.5rem;
    background: var(--background);
    border-bottom: 1px solid var(--border);
  }
  p {
    margin: 0;
  }
  .address {
    flex: 1 1 6rem;
    min-width: 0;
    margin: 0 0.25rem;
    padding: 0.25rem 0.625rem;
    border-radius: var(--radius-md);
    background: var(--muted);
    color: var(--muted-foreground);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sizes {
    display: flex;
    gap: 0.125rem;
  }
  button {
    display: grid;
    place-items: center;
    flex: none;
    width: 1.75rem;
    height: 1.75rem;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--muted-foreground);
    font: inherit;
    cursor: pointer;
  }
  button svg {
    width: 1rem;
    height: 1rem;
  }
  button:hover:not(:disabled) {
    background: var(--accent);
    color: var(--foreground);
  }
  button[aria-pressed="true"] {
    background: var(--chip);
    color: var(--foreground);
  }
  button:disabled {
    opacity: 0.45;
    cursor: default;
  }
  button:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 1px;
  }
  button.words {
    width: auto;
    padding: 0 0.5rem;
    font-size: var(--text-xs);
  }
  .stage {
    flex: 1;
    min-height: 10rem;
    display: flex;
    justify-content: center;
    align-items: flex-start;
    padding: 0.75rem;
    container-type: size;
  }
  /* As wide as the stage lets it be at the page's own proportions, and never larger than life. */
  .page {
    position: relative;
    flex: none;
    width: min(100cqw, calc(100cqh * var(--w) / var(--h)), calc(var(--w) * 1px));
    aspect-ratio: var(--w) / var(--h);
    background: #fff;
    border-radius: var(--radius-sm);
    overflow: hidden;
    box-shadow:
      0 0 0 1px var(--border),
      0 1px 4px rgb(0 0 0 / 0.1);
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
  .status {
    flex: none;
    display: flex;
    align-items: center;
    gap: 0.125rem;
    min-height: 2rem;
    padding: 0.125rem 0.5rem 0.125rem 0.75rem;
    background: var(--background);
    border-top: 1px solid var(--border);
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .where {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 0.375rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .live {
    flex: none;
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
    background: var(--success, #15803d);
  }
  .quiet {
    color: var(--muted-foreground);
    align-self: center;
  }
  .error {
    padding: 0.375rem 0.75rem;
    background: var(--background);
    color: var(--danger-foreground, var(--danger));
    font-size: var(--text-xs);
  }
  .problems {
    flex: none;
    margin: 0;
    padding: 0.375rem 0.75rem 0.375rem 1.75rem;
    max-height: 5.5rem;
    overflow: auto;
    background: var(--background);
    border-top: 1px solid var(--border);
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  /* Fingers need more than a pointer does, whatever the panel's width. */
  @media (pointer: coarse) {
    button {
      width: 2.75rem;
      height: 2.75rem;
    }
    button.words {
      width: auto;
    }
  }
</style>
