<script lang="ts">
  /**
   * The page a session's browser has open: live, asleep, or as it was after one of the steps taken
   * on it. The person and the agent use the one page. Its bar says whose turn it is, and holds the one
   * thing to do about it: pause the agent, let it carry on, or be done with what they were handed
   * (`browser_hand_over`). Everything else is behind ⋯.
   */
  import type { Host, Session } from "@pispark/extension";
  import { tick } from "svelte";
  import Icon from "./Icon.svelte";
  import Menu from "./Menu.svelte";
  import Page from "./Page.svelte";
  import { blockId, questionOf, siteOf, type Size, type Spot, type Turn } from "./shown.svelte";

  type Step = { n: number; picture: number; what: string; url: string; size: Size; at?: Spot; problems: string[] };
  type Pointed = { name: string; words: string; box: { x: number; y: number; width: number; height: number } };
  let {
    url = "",
    title = "",
    doing = "",
    size = { width: 1280, height: 800 },
    frame = 0,
    turn = "agent",
    pointer,
    steps = [],
    asleep = false,
    host,
    session,
  }: {
    url?: string;
    title?: string;
    doing?: string;
    size?: Size;
    frame?: number;
    turn?: Turn;
    /** Where the agent is about to act, or last did. */
    pointer?: Spot;
    steps?: Step[];
    asleep?: boolean;
    host: Host;
    session: Session;
  } = $props();

  // svelte-ignore state_referenced_locally
  const bar = host.bar ?? (() => {});

  /** The step being looked at; none while the page shows live. */
  let chosen = $state<number | undefined>();
  let busy = $state(false);
  let error = $state<string | undefined>();
  let pointing = $state(false);
  let pointed = $state<Pointed | undefined>();
  /** A question the page asked of the person's press: they may say yes. */
  let asked = $state<{ what: string; yes: () => void } | undefined>();

  const at = $derived(steps.findIndex((step) => step.n === chosen));
  const step = $derived(at < 0 ? undefined : steps[at]);
  const last = $derived(steps.at(-1));
  const shown = $derived(step?.size ?? size);
  const address = $derived(step?.url ?? url);
  const site = $derived(siteOf(address));
  const working = $derived(session.doc?.status === "running");
  const question = $derived(questionOf(session));
  const handed = $derived(question?.asking.browser === "hands" ? question : undefined);
  const theirs = $derived(working && !step && turn === "person");
  const paused = $derived(working && !step && turn === "paused");
  /** What the bar says: what the person is to do, the step being looked at, whose turn it is, what the agent is doing, or the page's title. */
  const heading = $derived(
    handed?.title ??
      step?.what ??
      (theirs ? "You're using the page" : paused ? "Paused" : undefined) ??
      ((working && doing) || title || site),
  );
  const under = $derived(handed ? "I'll carry on once you're through" : theirs ? "I'll carry on when you stop" : site);
  const picture = $derived(step ? host.file(`step-${step.picture}.jpg`) : frame ? host.file(`page-${frame}.jpg`) : undefined);
  /** The page can be used: it is the live one and the browser is awake. */
  const live = $derived(!step && !asleep);

  // The view is on screen: the browser stays awake, the page shows live, and the agent can be told someone is watching.
  // Saying it often lets the live pictures stop soon after the view closes or its tab is hidden.
  $effect(() => {
    const say = () => document.visibilityState === "visible" && void host.call("watching").catch(() => {});
    say();
    const timer = setInterval(say, 15_000);
    document.addEventListener("visibilitychange", say);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", say);
    };
  });
  // The box around what was pointed at is for a moment: the page moves on under it.
  $effect(() => {
    if (!pointed) return;
    const timer = setTimeout(() => (pointed = undefined), 4000);
    return () => clearTimeout(timer);
  });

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
      chosen = undefined;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }

  /** The person is done with what they were handed. */
  const finish = () => session.answer(handed!.id, "done");
  function yes() {
    asked!.yes();
    asked = undefined;
  }
  /** A question about what goes to a site is in the conversation. */
  async function toQuestion() {
    session.showView();
    await tick();
    document.getElementById(blockId(session))?.scrollIntoView({ block: "center" });
  }

  /** The person points at something: it is outlined, and words for it are added to their reply. */
  async function pick(where: Spot) {
    error = undefined;
    try {
      pointed = (await host.call("point", where)) as Pointed;
      session.setDraft(`${session.draft ? `${session.draft.trimEnd()} ` : ""}${pointed.words} `);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
  function point() {
    pointing = !pointing;
    pointed = undefined;
    chosen = undefined;
  }
</script>

<div class="browser">
  <div class="bar" use:bar>
    <p class="heading">
      <span title={heading}>{heading}</span>{#if heading !== under}<small>{under}</small>{/if}
    </p>
    {#if handed}<button type="button" class="turn" onclick={finish}>Done</button>
    {:else if paused}<button type="button" class="turn" onclick={() => host.call("pause", false)}>Carry on</button>
    {:else if working && live}<button type="button" class="turn" onclick={() => host.call("pause", true)}>Pause</button>{/if}
    <Menu
      id={`browser-menu-${session.id}`}
      {address}
      {size}
      {live}
      {asleep}
      {busy}
      {ask}
      onpoint={point}
      onsteps={steps.length ? () => (chosen = last!.n) : undefined}
    />
  </div>
  {#if error}<p class="error" role="alert">{error}</p>{/if}

  {#if picture}
    <Page
      {host}
      {picture}
      alt={step ? `The page after this step: ${step.what}` : asleep ? "The page as it last was" : "The page as it is now"}
      size={shown}
      {live}
      {asleep}
      mark={step?.at}
      pointer={working && !theirs && !paused && !handed ? pointer : undefined}
      box={pointed?.box}
      onpick={pointing ? pick : undefined}
      onasked={(what, yes) => (asked = { what, yes })}
    >
      {#if asleep && !step}
        <button type="button" class="wake words" disabled={busy} onclick={() => ask("wake")}>Wake the browser</button>
      {/if}
    </Page>
  {:else}
    <p class="quiet">Waiting for the page…</p>
  {/if}

  {#if step?.problems.length}
    <ul class="problems" aria-label="What the page reported at this step">
      {#each step.problems as problem, i (i)}<li>{problem}</li>{/each}
    </ul>
  {/if}
  {#if question?.asking.browser === "send"}
    <div class="status">
      <p class="where" role="status">{question.title}</p>
      <button type="button" class="words" onclick={toQuestion}>See what goes</button>
    </div>
  {:else if step || asked || pointed || pointing || asleep}
    <div class="status">
      <p class="where" role="status">
        {#if step}Step {at + 1} of {steps.length}
        {:else if asked}The page asked: {asked.what}
        {:else if pointed}Added to your reply: {pointed.name}
        {:else if pointing}Tap what you mean
        {:else}Asleep{/if}
      </p>
      {#if step}
        <button type="button" aria-label="Earlier step" title="Earlier step" disabled={at === 0} onclick={() => move(-1)}>
          <Icon name="earlier" />
        </button>
        <button type="button" aria-label="Later step" title="Later step" disabled={step === last} onclick={() => move(1)}>
          <Icon name="later" />
        </button>
        <button type="button" class="words" onclick={() => (chosen = undefined)}>Back to live</button>
      {:else if asked}
        <button type="button" class="words" onclick={yes}>Yes</button>
        <button type="button" class="words" onclick={() => (asked = undefined)}>No</button>
      {:else if pointing}
        <button type="button" class="words" onclick={point}>Cancel</button>
      {/if}
    </div>
  {/if}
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
  /* What the agent is doing, and where. */
  .heading {
    flex: 1;
    min-width: 0;
    padding: 0.25rem 0.5rem;
    line-height: 1.3;
    font-weight: 500;
  }
  .heading > * {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .heading small {
    font-size: var(--text-xs);
    font-weight: 400;
    color: var(--muted-foreground);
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
  button:hover:not(:disabled) {
    background: var(--accent);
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
  button.turn {
    width: auto;
    padding: 0 0.625rem;
    color: var(--foreground);
    font-weight: 500;
  }
  .wake {
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    height: 2rem;
    padding: 0 0.875rem;
    background: var(--background);
    color: var(--foreground);
    font-size: var(--text-sm);
    box-shadow:
      0 0 0 1px var(--border),
      0 2px 8px rgb(0 0 0 / 0.15);
  }
  .wake:hover:not(:disabled) {
    background: var(--background);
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
  .quiet {
    color: var(--muted-foreground);
    margin: auto;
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
    button.words,
    button.turn {
      width: auto;
    }
  }
</style>
