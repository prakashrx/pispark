<script lang="ts">
  /**
   * The draft, beside the conversation it is built in: the app itself, really running, at phone or
   * desktop size. One bar, then the app. The state is a chip at the start of the bar and Publish the
   * one button at its end; what they and "more" open hangs from them, over the app (a sheet from the
   * bottom on a phone). Nothing sits between the bar and the app, and nothing moves it.
   *
   * PiSpark draws the app (`host.App`); this draws what is around it.
   */
  import type { Component } from "svelte";

  type Stage = "open" | "none" | "failed" | "opening";
  type Version = { n: number; at: string; what: string[]; data: boolean };
  type Routine = { id: string; name: string; when: string; fresh: boolean };
  type Host = {
    call: (name: string, data?: unknown) => Promise<unknown>;
    /** Puts an element in the bar of the panel or screen this view is shown in. */
    bar?: (node: HTMLElement) => void;
    /** An app, as it shows at its own address. */
    App: Component<{ agent: string; onstage?: (stage: Stage, problem?: string) => void }>;
  };
  let {
    app = "",
    draft = "",
    name = "",
    home = false,
    published = false,
    changed = true,
    runs,
    versions = [],
    copied,
    changes = [],
    routines = [],
    host,
  }: {
    app?: string;
    draft?: string;
    name?: string;
    home?: boolean;
    published?: boolean;
    changed?: boolean;
    runs?: number;
    versions?: Version[];
    copied?: string;
    changes?: string[];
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
  let view = $state<"menu" | "versions" | "rollback" | "discard">("menu");
  let rolling = $state<number>();
  let withData = $state(false);
  /** A small screen: what opens is a sheet from the bottom. */
  let sheet = $state(false);
  let boxWidth = $state(0);
  let boxHeight = $state(0);
  let chip = $state<HTMLElement>();
  let more = $state<HTMLElement>();
  let publishButton = $state<HTMLElement>();
  let aboutPop = $state<HTMLElement>();
  let publishPop = $state<HTMLElement>();
  let morePop = $state<HTMLElement>();

  /** The draft is what is on Home: nothing to publish. */
  const upToDate = $derived(published && !changed);
  const fresh = $derived(routines.filter((routine) => routine.fresh));
  const rolled = $derived(versions.find((version) => version.n === rolling));
  /** A screen of its own, as on a phone: the app fills it, and there is no size to choose. */
  const narrow = $derived(boxWidth > 0 && boxWidth < 480);
  const scaled = $derived(!narrow && size === "desktop" && boxWidth > 0 && boxWidth < DESKTOP);
  const scale = $derived(scaled ? boxWidth / DESKTOP : 1);
  const heading = $derived(
    view === "versions"
      ? `Versions of ${name}`
      : view === "rollback"
        ? `Roll back to version ${rolling}`
        : view === "discard"
          ? "Discard this draft?"
          : name,
  );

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
  // The menu is narrow; what it steps in to is not.
  $effect(() => {
    const width = view === "menu" ? 224 : 352;
    if (morePop?.matches(":popover-open")) hang(morePop, more, "end", width);
  });
  /** Escape closes what is open here and goes no further: the panel around this view steps back on Escape too. */
  function escape(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    const open = [aboutPop, publishPop, morePop].find((pop) => pop?.matches(":popover-open"));
    if (!open) return;
    event.preventDefault();
    event.stopPropagation();
    open.hidePopover();
    (open === aboutPop ? chip : open === publishPop ? publishButton : more)?.focus();
  }
  const close = () => {
    for (const pop of [aboutPop, publishPop, morePop]) if (pop?.matches(":popover-open")) pop.hidePopover();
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
  const publish = () =>
    act(
      "publish",
      () => host.call("publish"),
      (result) => `${name} is on Home, as version ${(result as { n: number }).n}.`,
    );
  const rollBack = () =>
    act(
      "rollback",
      () => host.call("rollBack", { n: rolling, data: withData }),
      () => `Version ${rolling} runs now${withData ? ", with its data" : ""}. Your draft is as it was.`,
    );
  const discard = () =>
    act(
      "discard",
      () => host.call("discard"),
      () => (published ? `The draft is discarded. ${name} on Home is as it was.` : "The draft is discarded."),
    );
  const copy = () =>
    act(
      "copy",
      () => host.call("copy"),
      () => "The data was copied again.",
    );
  const reload = () =>
    act(
      "reload",
      () => host.call("reload"),
      () => "The draft was loaded again.",
    );
  const run = (routine: Routine) =>
    act(
      `run ${routine.id}`,
      () => host.call("run", { id: routine.id }),
      () => `${routine.name} is running once, in the draft.`,
    );
  const fix = () =>
    act(
      "fix",
      () => host.call("fix", { problem }),
      () => "",
    );

  /** A time as a person says it: today's by the clock, an earlier one with its day. */
  function time(iso: string | undefined): string {
    const then = iso ? new Date(iso) : undefined;
    if (!then || Number.isNaN(then.getTime())) return "";
    const clock = then.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(then).setHours(0, 0, 0, 0)) / 86_400_000);
    if (days === 0) return `today, ${clock}`;
    if (days === 1) return `yesterday, ${clock}`;
    return `${then.toLocaleDateString([], days < 7 ? { weekday: "short" } : { day: "numeric", month: "short" })}, ${clock}`;
  }
</script>

{#snippet icon(name: "down" | "more" | "back" | "next" | "check" | "reload" | "clock" | "trash")}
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
    {:else if name === "more"}<path d="M6 12h.01M12 12h.01M18 12h.01" stroke-width="3" />
    {:else if name === "back"}<path d="m15 6-6 6 6 6" />
    {:else if name === "next"}<path d="m9 6 6 6-6 6" />
    {:else if name === "check"}<path d="m5 12.5 4.5 4.5L19 7.5" stroke-width="2.4" />
    {:else if name === "reload"}<path d="M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5" />
    {:else if name === "clock"}<circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" />
    {:else}<path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 12.5h9l1-12.5M10 11v5M14 11v5" />{/if}
  </svg>
{/snippet}

<div class="preview">
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="bar" use:bar onkeydown={escape}>
    <!-- The state, as a shape and a word. It opens what the draft runs on. -->
    <button
      type="button"
      class="chip"
      bind:this={chip}
      popovertarget={`${uid}-about`}
      aria-haspopup="dialog"
      aria-expanded={shown === "about"}
    >
      {#if upToDate}{@render icon("check")}Published{:else}<span class="dot" aria-hidden="true"></span>Draft{/if}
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
    <button
      type="button"
      class="tap"
      bind:this={more}
      popovertarget={`${uid}-more`}
      aria-label="More"
      title="More"
      aria-haspopup="menu"
      aria-expanded={shown === "more"}
    >
      {@render icon("more")}
    </button>
    {#if upToDate}
      <a class="button" href={`#/app/${app}`}>Open app</a>
    {:else}
      <button
        type="button"
        class="button primary"
        bind:this={publishButton}
        popovertarget={`${uid}-publish`}
        aria-haspopup="dialog"
        aria-expanded={shown === "publish"}
        disabled={!home || stage !== "open"}
        title={!home ? "Nothing to publish yet" : stage === "failed" ? "The draft did not load" : undefined}
      >
        Publish
      </button>
    {/if}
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
        <host.App agent={draft} onstage={(next, why) => ((stage = next), (problem = why))} />
      </div>
      {#if stage === "failed"}
        <div class="note" role="alert">
          <p class="note-title">The draft did not load</p>
          {#if problem}<p class="why">{problem}</p>{/if}
          <p>{published ? `${name} on Home is not affected.` : "Nothing is published yet."}</p>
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
    aria-label="About this draft"
    bind:this={aboutPop}
    ontoggle={(event) => opened(event, "about") && ((error = ""), hang(aboutPop, chip, "start", 352))}
  >
    <div class="body">
      <h3>{upToDate ? "Published" : published ? `Draft of ${name}` : "Draft"}</h3>
      {#if upToDate}
        <p class="quiet">Version {runs} is on Home, and this is it. Ask for a change and a new draft starts here.</p>
      {:else}
        <p class="quiet">
          {#if published}Version {runs} runs on Home until you publish.{:else}Not on Home yet. Publish puts it there.{/if}
        </p>
        <dl class="facts">
          <div>
            <dt>Data</dt>
            <dd>
              {#if published}
                A copy{#if copied}&nbsp;from {time(copied)}{/if}. What you do here stays here.
                <button type="button" class="button" disabled={!!busy} onclick={copy}>Copy again</button>
              {:else}Its own. It becomes the app's when you publish.{/if}
            </dd>
          </div>
          <div>
            <dt>Sign-ins</dt>
            <dd><strong>Real</strong>, and the app's own. A message this draft sends is sent.</dd>
          </div>
          <div>
            <dt>Routines</dt>
            <dd>
              {#if routines.length}Don't run from a draft. Try one:{:else}None.{/if}
              {#each routines as routine (routine.id)}
                <span class="routine">
                  <span>{routine.name}<span class="when">{routine.when}</span></span>
                  <button type="button" class="button" disabled={!!busy || stage !== "open"} onclick={() => run(routine)}>Run now</button>
                </span>
              {/each}
            </dd>
          </div>
        </dl>
      {/if}
      {#if error}<p class="error" role="alert">{error}</p>{/if}
    </div>
  </div>

  <div
    id={`${uid}-publish`}
    class="pop"
    class:sheet
    onkeydown={escape}
    popover="auto"
    role="dialog"
    aria-label={published ? `Publish update to ${name}` : `Publish ${name}`}
    bind:this={publishPop}
    ontoggle={(event) => opened(event, "publish") && ((error = ""), hang(publishPop, publishButton, "end", 352))}
  >
    <div class="body">
      <h3>{published ? `Publish update to ${name}` : `Publish ${name}`}</h3>
      {#if published}
        <p class="quiet">Replaces version {runs}, which is kept. The app keeps its own data.</p>
        {#if changes.length}<ul class="changes" aria-label="What changed">
            {#each changes as change}<li>{change}</li>{/each}
          </ul>{/if}
      {:else}
        <p class="quiet">It goes on Home, with the data it has here. Every publish is kept as a version.</p>
      {/if}
      {#each fresh as routine (routine.id)}
        <p class="aside">
          {@render icon("clock")}<span><strong>{routine.name}</strong> ({routine.when}) arrives switched off. Turn it on in App info.</span>
        </p>
      {/each}
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <button type="button" class="button primary wide" disabled={!!busy} onclick={publish}>
        {busy === "publish" ? "Publishing…" : "Publish"}
      </button>
    </div>
  </div>

  <div
    id={`${uid}-more`}
    class="pop"
    class:sheet
    onkeydown={escape}
    popover="auto"
    role="dialog"
    aria-label={heading}
    bind:this={morePop}
    ontoggle={(event) => opened(event, "more") && ((view = "menu"), (error = ""), hang(morePop, more, "end", 224))}
  >
    {#if view === "menu"}
      <ul class="menu" role="menu">
        <li>
          <button type="button" role="menuitem" class="row" disabled={!home || !!busy} onclick={reload}>
            {@render icon("reload")}Reload
          </button>
        </li>
        {#if versions.length}
          <li>
            <button type="button" role="menuitem" class="row" onclick={() => (view = "versions")}>
              {@render icon("clock")}<span class="grow">Versions</span>{@render icon("next")}
            </button>
          </li>
        {/if}
        {#if !upToDate}
          <li class="apart">
            <button type="button" role="menuitem" class="row" onclick={() => (view = "discard")}>
              {@render icon("trash")}Discard draft
            </button>
          </li>
        {/if}
      </ul>
    {:else}
      <div class="body">
        <header class="head">
          <button
            type="button"
            class="tap"
            aria-label="Back"
            onclick={() => ((error = ""), (view = view === "rollback" ? "versions" : "menu"))}
          >
            {@render icon("back")}
          </button>
          <h3>{heading}</h3>
        </header>
        {#if view === "versions"}
          <ul class="versions">
            {#each versions as version (version.n)}
              <li>
                <span class="n">Version {version.n}</span>
                <span class="at">{time(version.at)}</span>
                <span class="what">{version.what.join("; ")}</span>
                {#if version.n === runs}
                  <span class="now">{@render icon("check")}Runs now</span>
                {:else}
                  <button
                    type="button"
                    class="button"
                    onclick={() => ((rolling = version.n), (withData = false), (error = ""), (view = "rollback"))}
                  >
                    Roll back
                  </button>
                {/if}
              </li>
            {/each}
          </ul>
          <p class="foot">The last ten versions are kept.</p>
        {:else if view === "rollback" && rolled}
          <p class="quiet">It runs on Home instead of version {runs}. Your draft is not touched.</p>
          {#if rolled.data}
            <div class="choice" role="radiogroup" aria-label="The app's data">
              <label>
                <input type="radio" name={`${uid}-data`} checked={!withData} onchange={() => (withData = false)} /><span>
                  Keep the data as it is now
                </span>
              </label>
              <label>
                <input type="radio" name={`${uid}-data`} checked={withData} onchange={() => (withData = true)} />
                <span>
                  Put the data back too, as it was when version {rolled.n} was replaced<span class="when">
                    What the app saved since is lost.
                  </span>
                </span>
              </label>
            </div>
          {:else}
            <p class="aside"><span>Its data from then is not kept, so the data stays as it is now.</span></p>
          {/if}
          {#if error}<p class="error" role="alert">{error}</p>{/if}
          <button type="button" class="button primary wide" disabled={!!busy} onclick={rollBack}>Roll back to version {rolling}</button>
        {:else if view === "discard"}
          <p class="quiet">
            {#if published}{name} on Home stays as it is. This conversation stays too, and your next change starts a new draft.
            {:else}{name} was never published, so what was built is gone. This conversation stays.{/if}
          </p>
          {#if error}<p class="error" role="alert">{error}</p>{/if}
          <button type="button" class="button danger wide" disabled={!!busy} onclick={discard}>Discard draft</button>
        {/if}
      </div>
    {/if}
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
  /* The state of the draft: a shape and a word, and the way to what it runs on. */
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
  .button.primary {
    border-color: transparent;
    background: var(--primary);
    color: var(--primary-foreground);
    font-weight: 600;
  }
  .button.primary:hover:not(:disabled) {
    background: var(--interactive-hover, var(--primary));
  }
  .button.danger {
    border-color: var(--destructive);
    color: var(--destructive);
  }
  .button.wide {
    width: 100%;
    min-height: 2.25rem;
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
  .head {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    margin: -0.25rem 0 -0.25rem -0.5rem;
  }
  .head .tap svg {
    width: 1rem;
    height: 1rem;
  }
  .quiet {
    color: var(--muted-foreground);
  }
  .aside {
    display: flex;
    gap: 0.5rem;
    padding: 0.5rem 0.625rem;
    border-radius: var(--radius-sm);
    background: var(--muted);
  }
  .aside svg {
    margin-top: 0.125rem;
  }
  .error {
    color: var(--destructive);
  }
  .changes {
    padding-left: 1.125rem;
    list-style: disc;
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
  .facts dd > .button {
    display: flex;
    margin-top: 0.375rem;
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
  .menu {
    padding: 0.375rem;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    width: 100%;
    min-height: 2.25rem;
    padding: 0.375rem 0.75rem;
    border: 0;
    border-radius: var(--radius-sm);
    background: transparent;
    text-align: left;
  }
  .row:hover:not(:disabled) {
    background: var(--accent);
  }
  .row svg {
    color: var(--muted-foreground);
  }
  .apart {
    margin-top: 0.25rem;
    padding-top: 0.25rem;
    border-top: 1px solid var(--border);
  }
  .versions li {
    display: grid;
    grid-template-columns: auto 1fr auto;
    align-items: baseline;
    gap: 0.125rem 0.625rem;
    padding: 0.5rem 0;
    border-top: 1px solid var(--border);
  }
  .versions li:first-child {
    border-top: 0;
    padding-top: 0;
  }
  .n {
    font-weight: 600;
  }
  .at {
    color: var(--muted-foreground);
  }
  .what {
    grid-column: 1 / 3;
    grid-row: 2;
  }
  .versions .button,
  .now {
    grid-column: 3;
    grid-row: 1 / 3;
    align-self: center;
  }
  .now {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    font-size: var(--text-xs);
    font-weight: 600;
  }
  .now svg {
    width: 0.875rem;
    height: 0.875rem;
  }
  .foot {
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .choice {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .choice label {
    display: flex;
    gap: 0.5rem;
    align-items: baseline;
  }
</style>
