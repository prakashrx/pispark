<script lang="ts">
  import type { Host, Session } from "@pispark/extension";
  import Nav from "./Nav.svelte";
  import type { Question } from "./store.js";

  let { question, working, host, session }: { question?: Question; working: boolean; host: Host; session: Session } = $props();

  const COLORS = ["#3b4fd8", "#c2410c", "#0f766e"];
  let composing = $state(false);
  let draft = $state("");
  let sending = $state(false);
  let problem = $state("");
  const asking = $derived(composing || !question);

  const ago = (iso: string) => {
    const minutes = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
    return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  };
  const stage = $derived(
    !question
      ? ""
      : {
          planning: "Splitting the question into three angles…",
          researching: "Three helpers are reading, then one writes it up",
          writing: "The helpers are done; writing the report…",
          done: `${question.angles.length} helpers read; report written`,
          failed: question.error ?? "Something went wrong.",
        }[question.status],
  );
  /** A helper's own session, while it works: matched by the title it was started with. */
  const row = (title: string) => session.started.find((each) => each.title === title && each.ask?.state === "working");
  const words = (state: string, title: string) => {
    if (state === "working") return row(title)?.ask?.note ?? "Reading";
    return { waiting: "Waiting", done: "Done", failed: "Failed" }[state] ?? state;
  };

  async function submit(event: Event) {
    event.preventDefault();
    sending = true;
    problem = "";
    try {
      await host.call("ask", draft);
      draft = "";
      composing = false;
    } catch (error) {
      problem = (error as Error).message;
    } finally {
      sending = false;
    }
  }
</script>

<div class="app">
  <div class="page">
    <header class="bar">
      <span class="brand"><span class="mark" aria-hidden="true"></span><span class="name">Research desk</span></span>
      <Nav {session} />
      {#if !asking}<button type="button" class="text new" onclick={() => (composing = true)}>New question</button>{/if}
    </header>

    {#if asking}
      <form class="ask" onsubmit={submit}>
        <label for="question" class="kick">What do you want to know?</label>
        <textarea
          id="question"
          class="serif"
          rows="3"
          maxlength="600"
          placeholder="Is a heat pump worth it in a mild climate?"
          bind:value={draft}
          onkeydown={(event) => event.key === "Enter" && (event.ctrlKey || event.metaKey) && submit(event)}></textarea>
        {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
        <div class="row">
          <button type="submit" class="go" disabled={sending || draft.trim().length < 8}>Ask the desk</button>
          {#if question}<button type="button" class="text" onclick={() => (composing = false)}>Cancel</button>{/if}
          {#if working}<span class="hint">A question is already being researched; this one starts alongside it.</span>{/if}
        </div>
      </form>
    {:else if question}
      <p class="kick">Asked {ago(question.asked)}{question.sample ? " · a sample" : ""}</p>
      <h1 class="serif">{question.question}</h1>
      <p class="plan" class:failed={question.status === "failed"}>
        {stage}
        {#if question.status === "failed"}<button type="button" class="text" onclick={() => host.call("retry", question.id)}>
            Try again
          </button>{/if}
      </p>

      {#if question.angles.length}
        <div class="team">
          {#each question.angles as angle, index (angle.title)}
            {@const live = angle.state === "working" ? row(angle.title) : undefined}
            <section class="helper" style:--c={COLORS[index % 3]} aria-label={angle.title}>
              <h2><span class="dot" class:busy={angle.state === "working"}></span>{angle.title}</h2>
              <p class="state"><b>{words(angle.state, angle.title)}</b> · {angle.focus}</p>
              <div class="feed" class:live>
                {#if live}
                  <host.Conversation session={session.open(live.id)} reply={false} />
                {:else if angle.findings}
                  <host.Markdown text={angle.findings} />
                {/if}
              </div>
              {#if live}<button type="button" class="text open" onclick={() => host.openSession(live.id)}>Open conversation</button>{/if}
            </section>
          {/each}
        </div>
      {/if}

      {#if question.report}
        <article class="report serif">
          <p class="kick">Report</p>
          <host.Markdown text={question.report} />
        </article>
      {:else if question.status === "writing"}
        <p class="writing">Writing the report…</p>
      {/if}
    {/if}
  </div>
</div>

<style>
  .app {
    --bg: #f5f4f0;
    --ink: #1a1c24;
    --mute: #6c6f7e;
    --line: #e2e0da;
    --accent: #3b4fd8;
    min-height: 100cqh;
    container-type: inline-size;
    background: var(--bg);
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
  button {
    font: inherit;
    color: inherit;
    background: none;
    border: 0;
    cursor: pointer;
  }
  button:focus-visible,
  textarea:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .page {
    max-width: 75rem;
    margin: 0 auto;
    padding: 0 2.5rem 4rem;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 1.125rem;
    padding: 1.125rem 0;
    font-size: 0.875rem;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    font-weight: 650;
    font-size: 1.0625rem;
  }
  .mark {
    width: 1.75rem;
    height: 1.75rem;
    border-radius: 0.5rem;
    background: linear-gradient(160deg, #5468ff, #2a36a8);
    position: relative;
  }
  .mark::before {
    content: "";
    position: absolute;
    left: 7px;
    top: 7px;
    width: 10px;
    height: 10px;
    border: 2.5px solid #fff;
    border-radius: 50%;
  }
  .mark::after {
    content: "";
    position: absolute;
    left: 17px;
    top: 18px;
    width: 6px;
    height: 2.5px;
    background: #fff;
    transform: rotate(45deg);
  }
  .new {
    margin-left: auto;
  }
  .text {
    color: var(--accent);
    font-weight: 550;
    font-size: 0.875rem;
    padding: 0;
  }
  .kick {
    display: block;
    margin: 1.125rem 0 0;
    color: var(--mute);
    font-size: 0.8125rem;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  h1 {
    font-size: 2.5rem;
    line-height: 1.12;
    font-weight: 500;
    letter-spacing: -0.015em;
    margin: 0.5rem 0 0.625rem;
    max-width: 52rem;
  }
  .plan {
    color: var(--mute);
    font-size: 0.9rem;
    display: flex;
    gap: 0.75rem;
    align-items: baseline;
    flex-wrap: wrap;
  }
  .plan.failed {
    color: #b42318;
  }
  .ask textarea {
    display: block;
    width: 100%;
    margin: 0.75rem 0 1rem;
    padding: 0;
    border: 0;
    border-bottom: 1px solid var(--line);
    background: transparent;
    color: var(--ink);
    font-size: 2.25rem;
    line-height: 1.2;
    resize: none;
  }
  .ask textarea::placeholder {
    color: #b3b4bd;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 1.25rem;
    flex-wrap: wrap;
  }
  .go {
    background: var(--ink);
    color: #fff;
    border-radius: 999px;
    padding: 0.5625rem 1.25rem;
    font-weight: 550;
  }
  .go:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .hint {
    color: var(--mute);
    font-size: 0.8125rem;
  }
  .problem {
    color: #b42318;
    font-size: 0.875rem;
  }
  .team {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 1.375rem;
    margin: 2.25rem 0 2.75rem;
  }
  .helper {
    border-top: 2px solid var(--c);
    padding-top: 0.875rem;
    min-width: 0;
  }
  h2 {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin: 0;
    font-size: 0.9375rem;
    font-weight: 600;
  }
  .dot {
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
    background: var(--c);
    box-shadow: 0 0 0 4px color-mix(in srgb, var(--c) 18%, transparent);
  }
  .dot.busy {
    animation: pulse 1.4s ease-in-out infinite;
  }
  @keyframes pulse {
    50% {
      box-shadow: 0 0 0 7px color-mix(in srgb, var(--c) 8%, transparent);
    }
  }
  .state {
    margin: 0.125rem 0 0.75rem;
    font-size: 0.8125rem;
    color: var(--mute);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .state b {
    color: var(--c);
    font-weight: 550;
  }
  .feed {
    max-height: 14rem;
    overflow: hidden;
    color: #3d404c;
    -webkit-mask-image: linear-gradient(#000 80%, transparent);
    mask-image: linear-gradient(#000 80%, transparent);
  }
  /* A helper at work: its newest lines at the foot, the older ones fading out above. */
  .feed.live {
    height: 14rem;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    -webkit-mask-image: linear-gradient(transparent, #000 18%);
    mask-image: linear-gradient(transparent, #000 18%);
  }
  .feed.live > :global(*) {
    height: 100%;
  }
  .feed:not(.live) :global(*) {
    font-size: 0.84rem;
    line-height: 1.5;
  }
  .open {
    margin-top: 0.5rem;
    color: var(--c);
  }
  .report {
    max-width: 46rem;
    border-top: 1px solid var(--line);
    padding-top: 0.5rem;
    font-size: 1.0625rem;
    line-height: 1.65;
  }
  .report :global(:is(h2, p, li)) {
    font-family: "Iowan Old Style", "Source Serif 4", Georgia, serif;
  }
  .report :global(h2) {
    font-size: 1.75rem;
    font-weight: 500;
    line-height: 1.2;
    display: block;
    margin: 0.5rem 0 0.75rem;
  }
  .report :global(h3) {
    font-family: Inter, system-ui, sans-serif;
    font-size: 0.9375rem;
    margin: 1.375rem 0 0.375rem;
  }
  .writing {
    color: var(--mute);
  }
  @container (max-width: 44rem) {
    .page {
      padding: 0 1.25rem 3rem;
    }
    .bar {
      padding: 1rem 0 0.25rem 2.75rem;
    }
    .name {
      display: none;
    }
    h1 {
      font-size: 1.8rem;
    }
    .ask textarea {
      font-size: 1.6rem;
    }
    .team {
      grid-template-columns: 1fr;
      gap: 0;
      margin: 1.5rem 0 2rem;
    }
    .helper {
      border-top: 1px solid var(--line);
      padding: 0.75rem 0;
    }
    .feed {
      display: none;
    }
    .report :global(h2) {
      font-size: 1.4rem;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .dot.busy {
      animation: none;
    }
  }
</style>
