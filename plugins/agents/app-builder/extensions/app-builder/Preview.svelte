<script lang="ts">
  /**
   * The app being built, beside the conversation it is built in: the app itself, really running, at
   * phone or desktop size. One bar, then the app. How the app stands is a chip at the start of the bar,
   * and Reload and Open app are at its end; what the chip opens hangs from it, over the app (a sheet
   * from the bottom on a phone). Nothing sits between the bar and the app, and nothing moves it.
   *
   * PiSpark draws the app (`host.App`); this draws what is around it.
   */
  import type { Component } from "svelte";

  type Stage = "open" | "none" | "failed" | "opening";
  type Routine = { id: string; name: string; when: string; on: boolean };
  type Host = {
    call: (name: string, data?: unknown) => Promise<unknown>;
    /** Puts an element in the bar of the panel or screen this view is shown in. */
    bar?: (node: HTMLElement) => void;
    /** An app, as it shows at its own address. */
    App: Component<{ agent: string; onstage?: (stage: Stage, problem?: string) => void }>;
  };
  let {
    app = "",
    name = "",
    home = false,
    undoable = false,
    routines = [],
    host,
  }: {
    app?: string;
    name?: string;
    home?: boolean;
    undoable?: boolean;
    routines?: Routine[];
    host: Host;
  } = $props();

  const uid = $props.id();
  // svelte-ignore state_referenced_locally
  const bar = host.bar ?? (() => {});
  /** Desktop size: the app is laid out as on a small laptop, and shown smaller when the box is narrower than that. */
  const DESKTOP = 1024;

  let size = $state<"phone" | "desktop">("desktop");
  let stage = $state<Stage>("opening");
  let problem = $state<string>();
  let busy = $state("");
  let error = $state("");
  /** What was just done, said once. */
  let said = $state("");
  /** A small screen: what opens is a sheet from the bottom. */
  let sheet = $state(false);
  let boxWidth = $state(0);
  let boxHeight = $state(0);
  let chip = $state<HTMLElement>();
  let aboutPop = $state<HTMLElement>();

  /** A screen of its own, as on a phone: the app fills it, and there is no size to choose. */
  const narrow = $derived(boxWidth > 0 && boxWidth < 480);
  const scaled = $derived(!narrow && size === "desktop" && boxWidth > 0 && boxWidth < DESKTOP);
  const scale = $derived(scaled ? boxWidth / DESKTOP : 1);

  $effect(() => {
    if (!said) return;
    const timer = setTimeout(() => (said = ""), 6000);
    return () => clearTimeout(timer);
  });

  /** A popover hangs from the control that opened it; on a small screen it is a sheet from the bottom. */
  function hang(pop: HTMLElement | undefined, from: HTMLElement | undefined, align: "start" | "end", width: number) {
    if (!pop || !from) return;
    sheet = window.innerWidth < 640;
    if (sheet) return void pop.removeAttribute("style");
    const at = from.getBoundingClientRect();
    const wide = Math.min(width, window.innerWidth - 16);
    pop.style.width = `${wide}px`;
    pop.style.left = `${Math.max(8, Math.min(align === "end" ? at.right - wide : at.left, window.innerWidth - wide - 8))}px`;
    pop.style.top = `${at.bottom + 6}px`;
    pop.style.maxHeight = `${Math.max(160, window.innerHeight - at.bottom - 18)}px`;
  }
  /** Which popover is open, for its control to say so. */
  let shown = $state("");
  const opened = (event: ToggleEvent, which: string) => {
    const open = event.newState === "open";
    if (open) shown = which;
    else if (shown === which) shown = "";
    return open;
  };
  /** Escape closes what is open here and goes no further: the panel around this view steps back on Escape too. */
  function escape(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    if (!aboutPop?.matches(":popover-open")) return;
    event.preventDefault();
    event.stopPropagation();
    aboutPop.hidePopover();
    chip?.focus();
  }
  const close = () => {
    if (aboutPop?.matches(":popover-open")) aboutPop.hidePopover();
  };
  async function act(what: string, work: () => Promise<unknown>, done: (result: unknown) => string) {
    if (busy) return;
    busy = what;
    error = "";
    try {
      said = done(await work());
      close();
    } catch (failure) {
      error = (failure as Error).message || "That did not work.";
    } finally {
      busy = "";
    }
  }
  const reload = () =>
    act(
      "reload",
      () => host.call("reload"),
      () => `${name} was loaded again.`,
    );
  const run = (routine: Routine) =>
    act(
      `run ${routine.id}`,
      () => host.call("run", { id: routine.id }),
      () => `${routine.name} is running once.`,
    );
  const fix = () =>
    act(
      "fix",
      () => host.call("fix", { problem }),
      () => "",
    );
</script>

{#snippet icon(name: "down" | "check" | "reload")}
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    {#if name === "down"}<path d="m6 9 6 6 6-6" />
    {:else if name === "check"}<path d="m5 12.5 4.5 4.5L19 7.5" stroke-width="2.4" />
    {:else}<path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5" />{/if}
  </svg>
{/snippet}

<div class="preview">
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="bar" use:bar onkeydown={escape}>
    <!-- Where the app is, as a shape and a word. It opens what the app runs on. -->
    <button
      type="button"
      class="chip"
      bind:this={chip}
      popovertarget={`${uid}-about`}
      aria-haspopup="dialog"
      aria-expanded={shown === "about"}
    >
      {#if home && stage === "open"}{@render icon("check")}Running{:else}<span class="dot" aria-hidden="true"></span>{!home
          ? "New"
          : stage === "failed"
            ? "Did not load"
            : "Loading"}{/if}
      {@render icon("down")}
    </button>
    {#if !narrow}
      <div class="sizes" role="radiogroup" aria-label="Preview size">
        {#each [["phone", "Phone"], ["desktop", "Desktop"]] as const as [value, label] (value)}
          <label class="size">
            <input type="radio" name={`${uid}-size`} {value} checked={size === value} onchange={() => (size = value)} /><span>{label}</span>
          </label>
        {/each}
      </div>
    {/if}
    <span class="grow"></span>
    <button type="button" class="tap" aria-label="Reload" title="Reload" disabled={!home || !!busy} onclick={reload}>
      {@render icon("reload")}
    </button>
    {#if home}<a class="button" href={`#/app/${app}`}>Open app</a>{/if}
  </div>

  <div class="stage" data-size={narrow ? "fill" : size} bind:clientWidth={boxWidth} bind:clientHeight={boxHeight}>
    {#if !home}
      <div class="note">
        <p class="note-title">Nothing to show yet</p>
        <p>Tell App Builder what the app should do. It appears here as it is built.</p>
      </div>
    {:else}
      <!-- The app itself, laid out for this box. It stays in place while it does not load, so it comes back by itself. -->
      <div
        class="app"
        class:phone={!narrow && size === "phone"}
        class:scaled
        class:hidden={stage === "failed"}
        style:width={scaled ? `${DESKTOP}px` : undefined}
        style:height={scaled ? `${boxHeight / scale}px` : undefined}
        style:transform={scaled ? `scale(${scale})` : undefined}
      >
        <host.App agent={app} onstage={(next, why) => ((stage = next), (problem = why))} />
      </div>
      {#if stage === "failed"}
        <div class="note" role="alert">
          <p class="note-title">{name} did not load</p>
          {#if problem}<p class="why">{problem}</p>{/if}
          <p>
            It shows the same on Apps until it loads again. Ask App Builder to fix it{#if undoable}, or undo its last change over the reply
              box{/if}.
          </p>
          <button type="button" class="button" disabled={!!busy} onclick={fix}>Ask App Builder to fix it</button>
        </div>
      {:else if scaled}
        <p class="pill">Shown at {Math.round(scale * 100)}%</p>
      {/if}
    {/if}
    {#if said}<p class="said" role="status">{said}</p>{/if}
  </div>

  <div
    id={`${uid}-about`}
    class="pop"
    class:sheet
    onkeydown={escape}
    popover="auto"
    role="dialog"
    aria-label={`About ${name}`}
    bind:this={aboutPop}
    ontoggle={(event) => opened(event, "about") && ((error = ""), hang(aboutPop, chip, "start", 352))}
  >
    <div class="body">
      <h3>{name}</h3>
      <p class="quiet">
        App Builder changes {name} itself. When it finishes a change, you can undo it over the reply box.
      </p>
      <dl class="facts">
        <div>
          <dt>Data</dt>
          <dd>Its own, and real: what you do here is done.</dd>
        </div>
        <div>
          <dt>Sign-ins</dt>
          <dd><strong>Real</strong>, and the app's own. A message it sends is sent.</dd>
        </div>
        <div>
          <dt>Routines</dt>
          <dd>
            {#if routines.length}Switch them on in App info. Try one now:{:else}None.{/if}
            {#each routines as routine (routine.id)}
              <span class="routine">
                <span>{routine.name}<span class="when">{routine.when} · {routine.on ? "on" : "off"}</span></span>
                <button type="button" class="button" disabled={!!busy || stage !== "open"} onclick={() => run(routine)}>Run now</button>
              </span>
            {/each}
          </dd>
        </div>
      </dl>
      {#if error}<p class="error" role="alert">{error}</p>{/if}
    </div>
  </div>
</div>

<style>
  .preview {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    height: 100%;
    color: var(--foreground);
    font-family: var(--font-sans);
    font-size: var(--text-sm);
  }
  p,
  h3,
  ul,
  dl,
  dd {
    margin: 0;
    padding: 0;
  }
  ul {
    list-style: none;
  }
  svg {
    width: 1rem;
    height: 1rem;
    flex: none;
  }
  /* One row of controls. PiSpark shows it in the bar of the panel or screen; elsewhere it stays on top of the app. */
  .bar {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 0.375rem;
    font-family: var(--font-sans);
    font-size: var(--text-sm);
    font-weight: 400;
  }
  .preview > .bar {
    flex: none;
    padding: 0.375rem 0.5rem 0.375rem 0.75rem;
    border-bottom: 1px solid var(--border);
    background: var(--background);
  }
  .grow {
    flex: 1;
  }
  button,
  .button {
    font: inherit;
    color: inherit;
    cursor: pointer;
  }
  button:disabled {
    opacity: 0.45;
    cursor: default;
  }
  button:focus-visible,
  .button:focus-visible,
  .size input:focus-visible + span {
    outline: 2px solid var(--ring);
    outline-offset: 1px;
  }
  /* How the app stands: a shape and a word, and the way to what it runs on. */
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    flex: none;
    min-height: 1.75rem;
    padding: 0 0.5rem 0 0.625rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-full);
    background: transparent;
    font-size: var(--text-sm);
    font-weight: 600;
  }
  .chip:hover,
  .chip[aria-expanded="true"],
  .tap[aria-expanded="true"],
  .tap:hover:not(:disabled) {
    background: var(--accent);
  }
  .chip svg {
    width: 0.875rem;
    height: 0.875rem;
  }
  .chip svg:last-child {
    color: var(--muted-foreground);
  }
  .dot {
    width: 0.5rem;
    height: 0.5rem;
    border: 1.5px solid currentColor;
    border-radius: var(--radius-full);
  }
  .sizes {
    display: inline-flex;
    flex: none;
    gap: 0.125rem;
    padding: 0.1875rem;
    border-radius: var(--radius-full);
    background: var(--muted);
  }
  .size {
    position: relative;
    display: inline-flex;
  }
  .size input {
    position: absolute;
    opacity: 0;
    inset: 0;
    margin: 0;
    cursor: pointer;
  }
  .size span {
    padding: 0.1875rem 0.75rem;
    border-radius: var(--radius-full);
    color: var(--muted-foreground);
  }
  .size input:checked + span {
    background: var(--background);
    color: var(--foreground);
    font-weight: 500;
    box-shadow: 0 0 0 1px var(--border);
  }
  .tap {
    display: grid;
    place-items: center;
    flex: none;
    width: 2rem;
    height: 2rem;
    padding: 0;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--muted-foreground);
  }
  .tap svg {
    width: 1.25rem;
    height: 1.25rem;
  }
  .button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    min-height: 1.875rem;
    padding: 0 0.75rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--background);
    font-size: var(--text-sm);
    font-weight: 500;
    text-decoration: none;
    white-space: nowrap;
  }
  .button:hover:not(:disabled) {
    background: var(--accent);
  }

  /* The box the app is shown in: the whole area, or a phone's width. */
  .stage {
    position: relative;
    flex: 1;
    min-height: 0;
    display: flex;
    justify-content: center;
    overflow: hidden;
    background: var(--background);
  }
  .stage[data-size="phone"] {
    padding: 1rem;
    background: var(--muted);
  }
  .app {
    display: flex;
    flex-direction: column;
    width: 100%;
    min-width: 0;
    min-height: 0;
    background: var(--background);
  }
  .app.phone {
    width: 390px;
    max-width: 100%;
    max-height: 844px;
    border: 1px solid var(--border);
    border-radius: var(--radius-lg, 1rem);
    overflow: hidden;
    box-shadow: var(--shadow-popover, 0 8px 24px rgb(0 0 0 / 0.12));
  }
  .app.scaled {
    position: absolute;
    top: 0;
    left: 0;
    flex: none;
    transform-origin: top left;
  }
  .app.hidden {
    visibility: hidden;
    position: absolute;
    inset: 0;
  }
  .note {
    align-self: center;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.5rem;
    max-width: 26rem;
    padding: 1.5rem;
    text-align: center;
    color: var(--muted-foreground);
    font-size: var(--text-md);
  }
  .note-title {
    color: var(--foreground);
    font-size: var(--text-lg);
    font-weight: 600;
  }
  .why {
    max-width: 100%;
    padding: 0.5rem 0.75rem;
    border-radius: var(--radius-sm);
    background: var(--muted);
    color: var(--foreground);
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    overflow-wrap: anywhere;
    text-align: left;
  }
  .pill,
  .said {
    position: absolute;
    padding: 0.125rem 0.5rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-full);
    background: var(--background);
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .pill {
    right: 0.75rem;
    bottom: 0.5rem;
  }
  .said {
    left: 50%;
    bottom: 1rem;
    translate: -50% 0;
    max-width: calc(100% - 2rem);
    padding: 0.5rem 0.875rem;
    border-color: transparent;
    border-radius: var(--radius-md);
    background: var(--foreground);
    color: var(--background);
    font-size: var(--text-sm);
    box-shadow: var(--shadow-popover, 0 8px 24px rgb(0 0 0 / 0.12));
  }

  /* What opens over the app, hanging from the control that opened it. */
  .pop {
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 0;
    overflow-y: auto;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--background);
    color: var(--foreground);
    font-family: var(--font-sans);
    font-size: var(--text-sm);
    box-shadow: var(--shadow-popover, 0 8px 24px rgb(0 0 0 / 0.12));
  }
  /* A small screen: the same thing, as a sheet from the bottom. */
  .pop.sheet {
    inset: auto 0 0 0;
    width: 100%;
    max-width: none;
    max-height: 85dvh;
    border-width: 1px 0 0;
    border-radius: var(--radius-lg, 1rem) var(--radius-lg, 1rem) 0 0;
    padding-bottom: env(safe-area-inset-bottom);
  }
  .pop.sheet::backdrop {
    background: rgb(0 0 0 / 0.32);
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: 0.625rem;
    padding: 0.875rem 1rem 1rem;
  }
  h3 {
    font-size: var(--text-md);
    font-weight: 600;
  }
  .quiet {
    color: var(--muted-foreground);
  }
  .error {
    color: var(--destructive);
  }
  .facts > div {
    display: grid;
    grid-template-columns: 4.5rem 1fr;
    gap: 0.75rem;
    padding: 0.5rem 0;
    border-top: 1px solid var(--border);
  }
  .facts > div:last-child {
    padding-bottom: 0;
  }
  .facts dt {
    font-weight: 600;
  }
  .facts dd {
    color: var(--muted-foreground);
  }
  .facts strong,
  .routine {
    color: var(--foreground);
  }
  .routine {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    margin-top: 0.375rem;
  }
  .when {
    display: block;
    color: var(--muted-foreground);
    font-weight: 400;
  }
</style>
