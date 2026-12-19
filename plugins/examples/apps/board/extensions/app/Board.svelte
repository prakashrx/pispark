<script lang="ts">
  import type { Host, Session } from "@pispark/extension";
  import type { Board, Card } from "./store.js";

  let {
    board,
    boards,
    columns,
    last,
    host,
    session,
  }: {
    board: Board;
    boards: { id: string; name: string }[];
    columns: string[];
    last?: { text: string; card?: string };
    host: Host;
    session: Session;
  } = $props();

  /** One hue per tag; the page mixes it to suit light or dark. */
  const TAGS: Record<string, string> = {
    stay: "#d97706",
    travel: "#2563eb",
    plan: "#db2777",
    food: "#16a34a",
    work: "#7c3aed",
    home: "#ca8a04",
  };
  const tag = (name: string) => TAGS[name.toLowerCase()] ?? "#8b87a3";

  let shown = $state("Doing");
  let adding = $state("");
  let dragged = $state<string>();
  let over = $state<string>();
  let open = $state<string>();
  let problem = $state("");
  let creating = $state(false);
  let named = $state("");
  // Wide: the conversation is a column beside the board. Narrow: a bar at the foot that opens it as a bottom sheet.
  let width = $state(0);
  const wide = $derived(width >= 960);
  let talking = $state(false);
  let sheet = $state<HTMLDialogElement>();
  $effect(() => {
    if (talking && sheet && !sheet.open) sheet.showModal();
    if (!talking && sheet?.open) sheet.close();
  });
  const working = $derived(session.doc?.status === "running");
  const inColumn = (name: string) => board.cards.filter((card) => card.column === name);

  const act = (name: string, data: unknown) =>
    host.call(name, data).then(
      () => (problem = ""),
      (error: Error) => (problem = error.message),
    );
  function drop(column: string) {
    if (dragged) void act("move", { card: dragged, column });
    dragged = over = undefined;
  }
  async function addCard(event: Event) {
    event.preventDefault();
    if (!adding.trim()) return;
    await act("add", { title: adding, column: "To do" });
    adding = "";
  }
  async function create(event: Event) {
    event.preventDefault();
    await act("create", named);
    named = "";
    creating = false;
  }
</script>

<div class="app" class:wide bind:clientWidth={width}>
  <div class="board">
    <header class="bar">
      <span class="brand"><span class="mark" aria-hidden="true"><i></i><i></i><i></i></span><span class="name">Board</span></span>
      <span class="boards">
        {#if creating}
          <form onsubmit={create}>
            <input aria-label="New board's name" placeholder="New board" bind:value={named} />
          </form>
        {:else}
          <select aria-label="Board" value={board.id} onchange={(event) => act("choose", event.currentTarget.value)}>
            {#each boards as each (each.id)}<option value={each.id}>{each.name}</option>{/each}
          </select>
          <button type="button" class="text" onclick={() => (creating = true)}>New board</button>
        {/if}
      </span>
    </header>
    <h1>{board.name}</h1>
    <p class="sub">
      {board.cards.length} cards{#if working}<span class="busy"> · Pi is working on the board</span>{/if}
    </p>
    {#if problem}<p class="problem" role="alert">{problem}</p>{/if}

    <div class="seg" role="tablist" aria-label="Columns">
      {#each columns as name (name)}
        <button type="button" role="tab" aria-selected={shown === name} onclick={() => (shown = name)}>
          {name}
          {inColumn(name).length}
        </button>
      {/each}
    </div>

    <div class="cols">
      {#each columns as name (name)}
        <section
          class="col"
          class:off={shown !== name}
          class:over={over === name}
          aria-label={name}
          ondragover={(event) => {
            event.preventDefault();
            over = name;
          }}
          ondrop={() => drop(name)}
        >
          <h2>{name} <em>{inColumn(name).length}</em></h2>
          {#each inColumn(name) as card (card.id)}
            {@render tile(card)}
          {/each}
          {#if name === "To do"}
            <form class="add" onsubmit={addCard}>
              <input aria-label="Add a card" placeholder="+ Add a card" bind:value={adding} />
            </form>
          {/if}
        </section>
      {/each}
    </div>

    {#if !wide}
      <button type="button" class="ask" aria-haspopup="dialog" onclick={() => (talking = true)}>
        <span class="pi" aria-hidden="true">π</span>
        <span class="ask-text">{working ? "Pi is working…" : (last?.text ?? "Ask Pi to plan something, add cards, or work on one")}</span>
      </button>
    {/if}
  </div>

  {#if wide}
    <aside class="side" aria-label="Talk to Pi">
      <p class="said">
        <span class="pi" aria-hidden="true">π</span><span>{last?.text ?? "Ask Pi to plan something, add cards, or work on one."}</span>
      </p>
      <div class="convo"><host.Conversation /></div>
    </aside>
  {:else}
    <dialog
      bind:this={sheet}
      class="sheet"
      aria-label="Talk to Pi"
      onclose={() => (talking = false)}
      onclick={(event) => event.target === sheet && sheet?.close()}
    >
      <div class="grip" aria-hidden="true"></div>
      {#if talking}<div class="convo"><host.Conversation /></div>{/if}
    </dialog>
  {/if}
</div>

{#snippet tile(card: Card)}
  <article
    class="card"
    class:done={card.column === "Done"}
    class:moving={working && last?.card === card.id}
    draggable="true"
    ondragstart={() => (dragged = card.id)}
    ondragend={() => (dragged = over = undefined)}
  >
    <button type="button" class="title" aria-expanded={open === card.id} onclick={() => (open = open === card.id ? undefined : card.id)}>
      {card.title}
    </button>
    {#if card.tag || card.note || (working && last?.card === card.id)}
      <p class="meta">
        {#if working && last?.card === card.id}<span class="who"><span class="pi" aria-hidden="true">π</span>Pi is on this</span>{/if}
        {#if card.tag}<span class="tag" style:--tag={tag(card.tag)}>{card.tag}</span>{/if}
        {#if card.note && open !== card.id}<span class="note">{card.note}</span>{/if}
      </p>
    {/if}
    {#if open === card.id}
      {#if card.note}<p class="full">{card.note}</p>{/if}
      <p class="moves">
        {#each columns.filter((each) => each !== card.column) as name (name)}
          <button type="button" class="text" onclick={() => act("move", { card: card.id, column: name })}>Move to {name}</button>
        {/each}
        <button type="button" class="text quiet" onclick={() => act("remove", card.id)}>Remove</button>
      </p>
    {/if}
  </article>
{/snippet}

<style>
  .app {
    /* One palette for light and one for dark, following PiSpark's theme: its conversation, drawn
       under the board, always matches. */
    color-scheme: inherit;
    --bg: light-dark(#f3f1fa, #131220);
    --ink: light-dark(#1e1b2e, #ecebf5);
    --body: light-dark(#4a465c, #c3c0d6);
    --mute: light-dark(#736f88, #9d99b5);
    --accent: light-dark(#6d3df2, #a58bff);
    --tile: light-dark(#fff, #1d1b2e);
    --line: light-dark(#d4cfe6, #363350);
    --well: light-dark(#e8e4f4, #23213a);
    --danger: light-dark(#b42318, #f97066);
    /* Exactly the view's height: the board scrolls inside it, and the conversation stays in reach. */
    height: 100cqh;
    box-sizing: border-box;
    container-type: inline-size;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    background: var(--bg);
    color: var(--ink);
    font:
      15px/1.45 Inter,
      system-ui,
      "Segoe UI",
      sans-serif;
  }
  button,
  select,
  input {
    font: inherit;
    color: inherit;
  }
  button {
    background: none;
    border: 0;
    padding: 0;
    cursor: pointer;
    text-align: left;
  }
  :focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 1.125rem 0 0.25rem;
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
    background: linear-gradient(160deg, #9b7bff, #5b2fd6);
    display: flex;
    gap: 2.5px;
    justify-content: center;
    padding-top: 7px;
  }
  .mark i {
    width: 4px;
    height: 12px;
    background: #fff;
    border-radius: 2px;
  }
  .mark i:nth-child(2) {
    height: 8px;
  }
  .mark i:nth-child(3) {
    height: 14px;
  }
  .boards {
    margin-left: auto;
    display: flex;
    gap: 1rem;
    align-items: center;
    font-size: 0.875rem;
    color: var(--mute);
  }
  .boards select,
  .boards input {
    border: 0;
    background: transparent;
    color: var(--mute);
    max-width: 12rem;
  }
  .boards input {
    border-bottom: 1px solid var(--line);
  }
  .text {
    color: var(--accent);
    font-weight: 550;
    font-size: 0.875rem;
  }
  .text.quiet {
    color: var(--mute);
    font-weight: 500;
  }
  h1 {
    margin: 0.875rem 0 0;
    font-size: 1.875rem;
    font-weight: 650;
    letter-spacing: -0.02em;
  }
  .sub {
    margin: 0;
    color: var(--mute);
    font-size: 0.875rem;
  }
  .busy {
    color: var(--accent);
    font-weight: 550;
  }
  .problem {
    color: var(--danger);
    font-size: 0.875rem;
  }
  .seg {
    display: none;
  }
  .cols {
    flex: 1;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 1.375rem;
    /* Room for the cards' shadows inside the scrolling area. */
    padding: 1.375rem 0 0.5rem;
    align-content: start;
    min-height: 0;
    overflow-y: auto;
  }
  .col {
    /* A grid column may shrink below a long note's width; the note then ends in an ellipsis. */
    min-width: 0;
    min-height: 8rem;
    border-radius: 0.875rem;
    transition: background 0.15s;
  }
  .col.over {
    background: var(--well);
  }
  h2 {
    margin: 0 0 0.75rem;
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--mute);
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  h2 em {
    font-style: normal;
    font-weight: 500;
  }
  .card {
    background: var(--tile);
    border-radius: 0.75rem;
    padding: 0.75rem 0.875rem;
    margin-bottom: 0.625rem;
    box-shadow:
      0 1px 2px rgb(30 20 60 / 0.06),
      0 4px 14px -8px rgb(30 20 60 / 0.18);
    cursor: grab;
    transition:
      transform 0.2s,
      box-shadow 0.2s;
  }
  .card.moving {
    box-shadow:
      0 0 0 2px var(--accent),
      0 14px 30px -12px rgb(92 47 214 / 0.45);
    transform: rotate(-1.2deg) translateY(-2px);
  }
  .title {
    display: block;
    width: 100%;
    font-weight: 550;
    line-height: 1.35;
  }
  .done .title {
    color: var(--mute);
    font-weight: 500;
    text-decoration: line-through;
    text-decoration-color: var(--line);
  }
  .meta {
    display: flex;
    gap: 0.625rem;
    align-items: center;
    margin: 0.375rem 0 0;
    font-size: 0.78rem;
    color: var(--mute);
    min-width: 0;
  }
  .note {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tag {
    flex: none;
    border-radius: 6px;
    padding: 0 0.4375rem;
    font-weight: 550;
    background: color-mix(in srgb, var(--tag) 16%, transparent);
    color: color-mix(in srgb, var(--tag) 70%, var(--ink));
  }
  .who {
    display: inline-flex;
    gap: 0.375rem;
    align-items: center;
    color: var(--accent);
    font-weight: 550;
  }
  .pi {
    flex: none;
    width: 1.125rem;
    height: 1.125rem;
    border-radius: 50%;
    background: linear-gradient(135deg, #9b7bff, #5b2fd6);
    color: #fff;
    font-size: 0.625rem;
    display: grid;
    place-items: center;
  }
  .full {
    margin: 0.5rem 0 0;
    font-size: 0.875rem;
    color: var(--body);
    white-space: pre-wrap;
  }
  .moves {
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem 1rem;
    margin: 0.625rem 0 0;
  }
  .add input {
    width: 100%;
    padding: 0.6875rem 0.875rem;
    border: 1.5px dashed var(--line);
    border-radius: 0.75rem;
    background: transparent;
  }
  .add input::placeholder {
    color: var(--mute);
  }
  .board {
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: 0 2.25rem 1.25rem;
  }
  .wide {
    grid-template-columns: minmax(0, 1fr) 26rem;
  }
  /* Wide: the conversation is a column of its own, the whole height, beside the board. */
  .side {
    display: flex;
    flex-direction: column;
    min-height: 0;
    border-left: 1px solid var(--line);
    background: var(--tile);
  }
  .said {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin: 0;
    padding: 1.25rem 1.25rem 0.75rem;
    font-size: 0.84rem;
    color: var(--mute);
  }
  .side .convo {
    flex: 1;
    min-height: 0;
  }
  /* Narrow: a bar at the foot, within thumb reach, that opens the conversation. */
  .ask {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    width: 100%;
    min-height: 3.25rem;
    margin-top: 0.75rem;
    padding: 0 1rem;
    border-radius: 999px;
    background: var(--tile);
    color: var(--mute);
    font-size: 0.9rem;
    box-shadow:
      0 1px 2px rgb(30 20 60 / 0.06),
      0 10px 30px -16px rgb(30 20 60 / 0.35);
  }
  .ask-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* The bottom sheet: the conversation at a height worth reading. */
  .sheet {
    margin: auto auto 0;
    width: 100%;
    max-width: 100%;
    height: 85dvh;
    max-height: 85dvh;
    padding: 0.5rem 0 env(safe-area-inset-bottom);
    border: 0;
    border-radius: 1.25rem 1.25rem 0 0;
    background: var(--tile);
    color: var(--ink);
  }
  .sheet[open] {
    display: flex;
    flex-direction: column;
    animation: rise 250ms cubic-bezier(0.2, 0, 0, 1);
  }
  .sheet::backdrop {
    background: rgb(0 0 0 / 0.4);
  }
  .grip {
    flex: none;
    width: 2.5rem;
    height: 0.25rem;
    margin: 0.25rem auto 0.5rem;
    border-radius: 1rem;
    background: var(--line);
  }
  .sheet .convo {
    flex: 1;
    min-height: 0;
  }
  @keyframes rise {
    from {
      transform: translateY(100%);
    }
  }
  @container (max-width: 44rem) {
    .board {
      padding: 0 1.25rem 1rem;
    }
    .bar {
      padding-left: 2.75rem;
    }
    .name,
    .boards .text {
      display: none;
    }
    h1 {
      font-size: 1.5rem;
    }
    .seg {
      display: flex;
      margin-top: 1rem;
      padding: 3px;
      border-radius: 0.625rem;
      background: var(--well);
    }
    .seg button {
      flex: 1;
      text-align: center;
      padding: 0.375rem 0;
      border-radius: 0.5rem;
      font-size: 0.84rem;
      color: var(--mute);
    }
    .seg button[aria-selected="true"] {
      background: var(--tile);
      color: var(--ink);
      font-weight: 550;
      box-shadow: 0 1px 2px rgb(0 0 0 / 0.08);
    }
    .cols {
      grid-template-columns: 1fr;
      padding-top: 0.875rem;
    }
    .col.off {
      display: none;
    }
    h2 {
      display: none;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .card,
    .col {
      transition: none;
    }
    .card.moving {
      transform: none;
    }
    .sheet[open] {
      animation: none;
    }
  }
</style>
