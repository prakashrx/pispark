<script lang="ts" module>
  import type { Sent, Size, Spot } from "./shown.svelte";

  interface Going {
    site: string;
    fields: Sent[];
  }

  /** A step as a picture: what the person did before a call, or what the call did. */
  interface Shot {
    picture: number;
    size: Size;
    at?: Spot;
  }

  /** One call of a browser tool, as the conversation has it. */
  export interface Call {
    id: string;
    name: string;
    args?: { doing?: string; url?: string };
    status: "running" | "done" | "error" | "blocked" | "unfinished";
    result?: {
      details?: { url?: string; yours?: Shot; step?: Shot; sent?: Going & { always?: true }; kept?: Going };
      parts?: { type: string; text?: string }[];
    };
  }
</script>

<script lang="ts">
  /**
   * What the agent and the person did in the browser without a word in between. While it goes on: one
   * small live picture with what is happening, which opens the page; with the page open, only the words. Afterwards: one line, which opens the page too,
   * and how many steps it took, which unfolds to them as pictures.
   */
  import type { Host, Session } from "@pispark/extension";
  import { tick } from "svelte";
  import Picture from "./Picture.svelte";
  import Fields from "./Fields.svelte";
  import { blockId, onScreen, pageOf, questionOf, siteOf } from "./shown.svelte";

  let { calls, live, allowed, host, session }: { calls: Call[]; live: boolean; allowed: string[]; host: Host; session: Session } = $props();
  let open = $state(false);
  /** The step shown large. */
  let large = $state<string>();
  let block = $state<HTMLElement>();
  let film = $state<HTMLElement>();

  const page = $derived(pageOf(session));
  const question = $derived(live ? questionOf(session) : undefined);
  /** What was sent to a site, or was about to be and was not. */
  const sends = $derived(
    calls.flatMap(({ id, result }) => {
      const going = result?.details?.sent ?? result?.details?.kept;
      return going ? [{ id, ...going, kept: !!result?.details?.kept, always: !!result?.details?.sent?.always }] : [];
    }),
  );
  /** The one whose fields are unfolded. */
  let shown = $state<string>();
  const current = $derived(calls.at(-1)!);
  const done = $derived(calls.filter((call) => call.status === "done"));
  /** What changed the page, by the agent or the person: a reading of it is not a step. */
  const steps = $derived(
    done.flatMap(({ id, name, args, result }) => {
      const { yours, step } = result?.details ?? {};
      const label = args?.doing ?? `Opened ${siteOf(args?.url ?? "")}`;
      return [
        ...(yours ? [{ id: `${id}-yours`, label: "You used the page", shot: yours }] : []),
        ...(step || name === "browser_open" ? [{ id, label, shot: step }] : []),
      ];
    }),
  );
  const last = $derived(steps.at(-1)?.shot);
  const sites = $derived([...new Set(done.flatMap((call) => call.result?.details?.url ?? call.args?.url ?? []).map(siteOf))]);
  /** Where the picture was taken: an address still being opened is not there yet. */
  const site = $derived(siteOf(page?.url ?? ""));
  const size = $derived(page?.size ?? last?.size ?? { width: innerWidth, height: innerHeight });
  const doing = $derived(
    page?.turn === "person"
      ? "You're using the page"
      : page?.turn === "paused"
        ? "Paused"
        : (calls.findLast((call) => call.args?.doing)?.args?.doing ?? "Opening the page"),
  );
  /** The page itself is open beside this: its picture would show twice. */
  const beside = $derived(session.shownView === "browser" && !question);
  const newestPicture = $derived(page?.frame ? `page-${page.frame}.jpg` : last && `step-${last.picture}.jpg`);
  const why = $derived(
    current.result?.parts
      ?.find((part) => part.type === "text")
      ?.text?.split("\n")[0]
      ?.trim(),
  );
  const words = $derived(sites.length > 1 ? `Browsed ${sites[0]} and ${sites.length - 1} more` : `Browsed ${sites[0] ?? "the web"}`);

  /** The step just taken marks the live picture for a moment. */
  let fresh = $state<number>();
  const newest = $derived(page?.steps.at(-1));
  $effect(() => {
    fresh = newest?.n;
    const timer = setTimeout(() => (fresh = undefined), 1500);
    return () => clearTimeout(timer);
  });

  /** Each call gives the component new data: by value, so the watching below starts once and not at each call. */
  const working = $derived(live);
  const id = $derived(session.id);
  $effect(() => {
    if (!working || !block) return;
    const at = id;
    onScreen.set(at, true);
    const watching = new IntersectionObserver((seen) => onScreen.set(at, seen.at(-1)!.isIntersecting), { threshold: 0.2 });
    watching.observe(block);
    const say = () => document.visibilityState === "visible" && void host.call("glance").catch(() => {});
    say();
    const saying = setInterval(say, 15_000);
    document.addEventListener("visibilitychange", say);
    return () => {
      watching.disconnect();
      clearInterval(saying);
      document.removeEventListener("visibilitychange", say);
      onScreen.delete(at);
    };
  });

  /** Unfolded at the end of the conversation, the steps would start above what shows. */
  async function unfold() {
    open = !open;
    await tick();
    // After the conversation has moved to keep its end in view.
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (open) film?.scrollIntoView({ block: "nearest" });
  }
  async function enlarge(id: string, step: HTMLElement) {
    large = large === id ? undefined : id;
    await tick();
    step.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  /** The page as it is now; when the browser has none any more, the one this stretch ended on. */
  function show() {
    if (page) {
      session.showView("browser");
      if (page.asleep) void host.call("wake").catch(() => {});
      return;
    }
    void host.call("show", done.at(-1)?.result?.details?.url ?? calls[0]!.args?.url).catch(() => {});
  }
</script>

{#snippet chevron(open: boolean)}
  <svg
    class="go"
    class:open
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    aria-hidden="true"
  >
    <path d="m9 18 6-6-6-6" />
  </svg>
{/snippet}

{#snippet globe()}
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
    <circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
  </svg>
{/snippet}

{#if live && beside}
  <p class="line" role="status">{@render globe()}<span class="words">{doing}</span></p>
{:else if live}
  <button type="button" class="live" id={blockId(session)} title="Show the page" bind:this={block} onclick={show}>
    <span class="box" class:upright={size.height > size.width}>
      <Picture
        src={newestPicture && host.file(newestPicture)}
        {size}
        at={fresh !== undefined && fresh === newest?.n ? newest.at : undefined}
      />
    </span>
    <span class="said">
      <span class="doing" role="status">{question?.title ?? doing}</span>
      <span class="where">{question?.asking.browser === "hands" ? "Needs you · " : ""}{question?.asking.site ?? site}</span>
    </span>
    {#if question?.asking.browser === "hands"}{@render chevron(false)}{/if}
  </button>
  {#if question?.asking.browser === "hands"}
    <button type="button" class="line skip" onclick={() => session.answer(question.id, "skip")}>Skip this</button>
  {:else if question?.asking.browser === "send"}
    {@const { id, asking } = question}
    {@const answer = (said: string) => void session.answer(id, said)}
    <div class="asks">
      <Fields fields={asking.fields} {host} />
      <p class="answers">
        <button type="button" class="ui-button" data-variant="primary" onclick={() => answer("send")}>Send</button>
        <button type="button" class="ui-button" onclick={() => answer("no")}>Don't send</button>
      </p>
      <button type="button" class="line" onclick={() => answer("always")}>Always send to this site</button>
    </div>
  {/if}
{:else if !done.length}
  <p class="line">
    {current.name === "browser_open" ? `Could not open ${siteOf(current.args?.url ?? "the page")}` : "Could not use the page"}{why &&
    current.status === "error"
      ? `: ${why}`
      : ""}
  </p>
{:else}
  <div class="browsed">
    <button type="button" class="line" title="Show the page" onclick={show}>
      {@render globe()}
      <span class="words">{words}</span>
    </button>
    {#if steps.length > 1}
      <button type="button" class="line count" aria-expanded={open} onclick={unfold}>{steps.length} steps {@render chevron(open)}</button>
    {/if}
  </div>
  {#if open}
    <ul class="film" bind:this={film}>
      {#each steps as { id, label, shot } (id)}
        <li class:upright={shot && shot.size.height > shot.size.width} class:large={large === id}>
          {#if shot}
            <button type="button" aria-pressed={large === id} onclick={(event) => enlarge(id, event.currentTarget)}>
              <span class="box"><Picture src={host.file(`step-${shot.picture}.jpg`)} size={shot.size} at={shot.at} /></span>
              {label}
            </button>
          {:else}{label}{/if}
        </li>
      {/each}
    </ul>
  {/if}
  {#each sends as { id, site, fields, kept, always } (id)}
    <div class="sent">
      <button type="button" class="line" aria-expanded={shown === id} onclick={() => (shown = shown === id ? undefined : id)}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
          <path d={kept ? "M6 6l12 12M18 6 6 18" : "m5 12.5 4.5 4.5L19 7.5"} />
        </svg>
        <span class="words">{kept ? "Not sent" : "Sent"} to {site}</span>
        {@render chevron(shown === id)}
      </button>
      {#if always && allowed.includes(site)}
        <button type="button" class="line again" onclick={() => void host.call("askAgain", site)}>Ask next time</button>
      {/if}
    </div>
    {#if shown === id}<div class="went"><Fields {fields} {host} /></div>{/if}
  {/each}
{/if}

<style>
  button:where(:not(:global(.ui-button))) {
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  button:focus-visible {
    outline: 2px solid var(--ring);
    outline-offset: 2px;
  }
  .live {
    display: flex;
    align-items: center;
    gap: 1rem;
    width: 100%;
    padding: 1px;
    border-radius: var(--radius-md);
  }
  .box {
    flex: none;
    display: block;
    width: min(14.5rem, 46%);
    aspect-ratio: 16 / 10;
    border-radius: 0.75rem;
    box-shadow:
      0 0 0 1px var(--border),
      var(--shadow-card, 0 1px 4px rgb(0 0 0 / 0.08));
  }
  .box.upright {
    width: 7rem;
    aspect-ratio: 3 / 4;
  }
  .said {
    flex: 1;
    min-width: 0;
  }
  .doing {
    display: block;
    font-weight: 500;
    line-height: 1.4;
  }
  .where {
    display: block;
    margin-top: 0.25rem;
    font-size: 0.8125rem;
    color: var(--muted-foreground);
  }
  .line {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    max-width: 100%;
    margin: 0;
    padding: 0.125rem 0.375rem 0.125rem 0;
    border-radius: var(--radius-sm);
    font-size: 0.875rem;
    color: var(--muted-foreground);
  }
  button.line:hover {
    color: var(--foreground);
  }
  .skip {
    margin-top: 0.5rem;
  }
  .asks {
    margin-top: 0.75rem;
  }
  .asks p {
    margin: 0;
  }
  .asks .answers {
    display: flex;
    gap: 0.5rem;
    margin: 0.875rem 0 0.5rem;
  }
  .browsed {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .count {
    flex: none;
  }
  .sent {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }
  button.again {
    color: var(--foreground);
  }
  .went {
    margin: 0.25rem 0 0.5rem 1.45rem;
  }
  .words {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  svg {
    flex: none;
    width: 0.95rem;
    height: 0.95rem;
  }
  svg.go {
    width: 0.8rem;
    height: 0.8rem;
    color: var(--subtle-foreground);
  }
  svg.go.open {
    transform: rotate(90deg);
  }
  /* The steps side by side, in the order they were taken: they scroll sideways when they don't fit. */
  .film {
    display: flex;
    gap: 0.75rem;
    margin: 0.5rem 0;
    scroll-margin: 3rem 0;
    padding: 2px 2px 0.5rem;
    overflow-x: auto;
    list-style: none;
  }
  .film li {
    flex: none;
    width: 13.75rem;
    font-size: 0.75rem;
    line-height: 1.35;
    color: var(--muted-foreground);
  }
  .film li.upright {
    width: 6.5rem;
  }
  .film li.large {
    width: min(100%, 40rem);
  }
  .film li.upright.large {
    width: min(100%, 20rem);
  }
  .film button {
    display: block;
    width: 100%;
    padding: 0;
    border-radius: 0.625rem;
  }
  .film .box {
    width: 100%;
    margin-bottom: 0.5rem;
    border-radius: 0.625rem;
  }
  .film .upright .box {
    aspect-ratio: 3 / 4;
  }
  .film .large .box {
    aspect-ratio: auto;
  }
  @media (pointer: coarse) {
    .line {
      min-height: 2.25rem;
    }
  }
</style>
