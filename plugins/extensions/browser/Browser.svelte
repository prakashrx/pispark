<script lang="ts">
  /**
   * The page a session's browser has open: live, asleep, or as it was after one of the steps taken
   * on it. Live, the person can use it (click, type, scroll) and point at something to talk about.
   * Its bar says what the agent is doing and where; everything else is behind ⋯. Handed to the person
   * (`browser_hand_over`), it says what they are to do, with Done. With fingers, two zoom the page, and
   * a field chosen on it is typed into in a box above the keyboard.
   */
  import type { Host, Session } from "@pispark/extension";
  import { tick } from "svelte";
  import { blockId, questionOf, siteOf, type Field, type Size, type Spot } from "./shown.svelte";

  type Step = { n: number; picture: number; what: string; url: string; size: Size; at?: Spot; problems: string[] };
  type Pointed = { name: string; words: string; box: { x: number; y: number; width: number; height: number } };
  let {
    url = "",
    title = "",
    doing = "",
    size = { width: 1280, height: 800 },
    frame = 0,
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
    steps?: Step[];
    asleep?: boolean;
    host: Host;
    session: Session;
  } = $props();

  const SIZES = [
    ["phone", "Phone", 390],
    ["tablet", "Tablet", 768],
    ["desktop", "Desktop", 1280],
  ] as const;
  /** The keys sent to the page besides letters. Tab and Escape stay with PiSpark. */
  const KEYS = ["Enter", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"];
  // svelte-ignore state_referenced_locally
  const bar = host.bar ?? (() => {});

  /** The step being looked at; none while the page shows live. */
  let chosen = $state<number | undefined>();
  let busy = $state(false);
  let error = $state<string | undefined>();
  /** What the person is typing into the address, until they send it or leave it. */
  let going = $state<string | undefined>();
  let pointing = $state(false);
  let pointed = $state<Pointed | undefined>();
  /** A question the page asked of the person's click, and where the click was: they may say yes. */
  let asked = $state<{ what: string; at: Spot } | undefined>();
  /** The newest step, for a moment after it happened: its mark shows on the live page. */
  let fresh = $state<number | undefined>();
  let sheet = $state<HTMLElement>();
  let keys = $state<HTMLInputElement>();
  let stage = $state<HTMLElement>();
  let menu = $state<HTMLElement>();
  let more = $state<HTMLElement>();

  const at = $derived(steps.findIndex((step) => step.n === chosen));
  const step = $derived(at < 0 ? undefined : steps[at]);
  const last = $derived(steps.at(-1));
  const shown = $derived(step?.size ?? size);
  const address = $derived(step?.url ?? url);
  const site = $derived(siteOf(address));
  const working = $derived(session.doc?.status === "running");
  /** What the bar says: the step being looked at, what the agent is doing, or the page's title. */
  const question = $derived(questionOf(session));
  const handed = $derived(question?.asking.browser === "hands" ? question : undefined);
  const heading = $derived(handed?.title ?? step?.what ?? ((working && doing) || title || site));
  const picture = $derived(step ? host.file(`step-${step.picture}.jpg`) : frame ? host.file(`page-${frame}.jpg`) : undefined);
  /** The page can be used: it is the live one and the browser is awake. */
  const live = $derived(!step && !asleep);
  const mark = $derived(step ? step.at : fresh !== undefined && fresh === last?.n ? last.at : undefined);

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
  $effect(() => {
    fresh = last?.n;
    const timer = setTimeout(() => (fresh = undefined), 1500);
    return () => clearTimeout(timer);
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

  /** The menu hangs from its button, inside the window. */
  function hang() {
    const from = more!.getBoundingClientRect();
    menu!.style.top = `${from.bottom + 4}px`;
    menu!.style.right = `${Math.max(8, innerWidth - from.right)}px`;
  }
  /** Something chosen in the menu, which closes with it. */
  const choose = (then: () => unknown) => () => {
    menu?.hidePopover();
    void then();
  };

  /** What the person does on the page goes to it in the order it was done. */
  let sent = Promise.resolve();
  function send(name: string, data: unknown) {
    sent = sent
      .then(() => host.call(name, data))
      .then(
        () => void (error = undefined),
        (e) => void (error = e instanceof Error ? e.message : String(e)),
      );
  }

  /** Where on the page a pointer is, in the page's own pixels. */
  function spot(event: MouseEvent): Spot {
    const box = sheet!.getBoundingClientRect();
    return { x: ((event.clientX - box.left) / box.width) * shown.width, y: ((event.clientY - box.top) / box.height) * shown.height };
  }

  /** Scrolling is sent a few times a second, however fast the wheel or the finger moves. */
  let owed = 0;
  let scrolling: ReturnType<typeof setTimeout> | undefined;
  function scroll(where: Spot, by: number) {
    if (line) return tell("wheel", where, { by });
    owed += by;
    scrolling ??= setTimeout(() => {
      scrolling = undefined;
      send("scroll", { ...where, by: owed });
      owed = 0;
    }, 80);
  }

  /** How the page's picture is moved and enlarged in the stage: two fingers zoom it, one moves it where it is larger than the stage. */
  let zoom = $state({ k: 1, x: 0, y: 0 });
  /** Puts it there, without leaving the stage empty where the picture could fill it. */
  function place(to: { k: number; x: number; y: number }) {
    if (!sheet || !stage) return;
    const k = Math.max(1, Math.min(4, to.k));
    const keep = (at: number, start: number, length: number, room: number, loose: number) =>
      length * k <= room ? loose : Math.max(room - start - length * k, Math.min(-start, at));
    zoom = {
      k,
      x: keep(
        to.x,
        sheet.offsetLeft,
        sheet.offsetWidth,
        stage.clientWidth,
        (stage.clientWidth - sheet.offsetWidth * k) / 2 - sheet.offsetLeft,
      ),
      y: keep(to.y, sheet.offsetTop, sheet.offsetHeight, stage.clientHeight, 0),
    };
  }

  /** The line to the page while it shows live: pictures come down it, and fingers and the mouse go up it as they move. */
  let line: ReturnType<Host["line"]> | undefined;
  let canvas = $state<HTMLCanvasElement>();
  let streaming = $state(false);
  async function paint(bytes: ArrayBuffer) {
    const picture = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" }));
    if (canvas) {
      if (canvas.width !== picture.width || canvas.height !== picture.height)
        [canvas.width, canvas.height] = [picture.width, picture.height];
      canvas.getContext("2d")!.drawImage(picture, 0, 0);
      streaming = true;
    }
    picture.close();
  }
  $effect(() => {
    if (!live) return;
    let over = false;
    let again: ReturnType<typeof setTimeout>;
    const open = () => {
      line = host.line("page", {
        heard: (message) => {
          if (message instanceof ArrayBuffer) return void paint(message);
          heardPress((message as { pressed: Pressed }).pressed);
        },
        closed: () => {
          line = undefined;
          streaming = false;
          if (!over) again = setTimeout(open, 1000);
        },
      });
    };
    open();
    return () => {
      over = true;
      clearTimeout(again);
      line?.close();
    };
  });
  /** The press has gone to the page, so its release must too. */
  let through = false;
  const tell = (on: string, where: Spot, more = {}) => line?.send({ on, ...where, finger: touch, ...more });
  type Pressed = { at: Spot; asked?: string[]; field?: Field };
  function heardPress({ at: where, asked: questions, field: into }: Pressed) {
    void typeInto(into);
    const [first] = questions ?? [];
    if (first) asked = { what: first.replace(/^\w+ /, "").replace(/: declined$/, ""), at: where };
  }

  /** A press that moves is a drag, which scrolls; one that stays put is a click, or a pick while pointing. */
  let press: { x: number; y: number; dragged: boolean } | undefined;
  /** The fingers on the page; with two, where they were and how the picture was. */
  const fingers = new Map<number, Spot>();
  let pinch: { apart: number; x: number; y: number; from: typeof zoom } | undefined;
  function between() {
    const [a, b] = [...fingers.values()] as [Spot, Spot];
    const box = stage!.getBoundingClientRect();
    return {
      apart: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      x: (a.x + b.x) / 2 - box.left - sheet!.offsetLeft,
      y: (a.y + b.y) / 2 - box.top - sheet!.offsetTop,
    };
  }
  function down(event: PointerEvent) {
    if (!live) return;
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    sheet!.setPointerCapture(event.pointerId);
    if (fingers.size === 2) {
      if (through) tell("touchCancel", spot(event));
      through = false;
      press = undefined;
      pinch = { ...between(), from: zoom };
    } else {
      press = { x: event.clientX, y: event.clientY, dragged: false };
      through = !!line && !pointing;
      if (through) tell("touchStart", spot(event));
    }
  }
  function drag(event: PointerEvent) {
    if (fingers.has(event.pointerId)) fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinch && fingers.size === 2) {
      const { apart, x, y } = between();
      const k = Math.max(1, Math.min(4, (pinch.from.k * apart) / pinch.apart));
      const by = k / pinch.from.k;
      return place({ k, x: x - (pinch.x - pinch.from.x) * by, y: y - (pinch.y - pinch.from.y) * by });
    }
    if (!press || pointing) return;
    const [across, by] = [press.x - event.clientX, press.y - event.clientY];
    if (!press.dragged && Math.hypot(across, by) < 8) return;
    press = { x: event.clientX, y: event.clientY, dragged: true };
    // At its own size the page has the finger; enlarged, the finger moves the picture first.
    if (through && zoom.k === 1) return tell("touchMove", spot(event));
    if (through) tell("touchCancel", spot(event));
    through = false;
    // The picture moves as far as it goes; then the page itself scrolls.
    const was = zoom.y;
    place({ k: zoom.k, x: zoom.x - across, y: zoom.y - by });
    const left = by + (zoom.y - was);
    if (Math.abs(left) > 0.5) scroll(spot(event), (left / sheet!.getBoundingClientRect().height) * shown.height);
  }
  function lift(event: PointerEvent) {
    fingers.delete(event.pointerId);
    if (fingers.size < 2) pinch = undefined;
  }
  function up(event: PointerEvent) {
    const was = press;
    lift(event);
    press = undefined;
    if (through) {
      through = false;
      if (!was?.dragged) keys?.focus({ preventScroll: true });
      return tell("touchEnd", spot(event), { tap: !was?.dragged });
    }
    if (!was || was.dragged) return;
    if (pointing) return void pick(spot(event));
    keys?.focus({ preventScroll: true });
    click(spot(event));
  }
  /** A click on the page. If the page asks a question of it, the person is asked instead of the page being told yes. */
  function click(where: Spot, accept = false) {
    asked = undefined;
    sent = sent
      .then(() => host.call("click", { ...where, accept }))
      .then(
        (told) => {
          const { asked: questions, field: into } = (told ?? {}) as { asked?: string[]; field?: Field };
          void typeInto(into);
          const [first] = questions ?? [];
          if (first) asked = { what: first.replace(/^\w+ /, "").replace(/: declined$/, ""), at: where };
        },
        (e) => void (error = e instanceof Error ? e.message : String(e)),
      );
  }

  /** With fingers, the field being typed into and what its box says. */
  const touch = matchMedia("(pointer: coarse)").matches;
  let field = $state<Field>();
  let text = $state("");
  let box = $state<HTMLInputElement>();
  let writing: ReturnType<typeof setTimeout> | undefined;
  /** The page's keyboard is in this field now, or in none. */
  async function typeInto(into: Field | undefined) {
    if (!touch) return;
    field = into;
    text = into?.value ?? "";
    await tick();
    // The keyboard that came up with the tap stays for the box, and goes when there is nothing to type into.
    if (!into) keys?.blur();
    else box?.focus({ preventScroll: true });
    reveal();
  }
  /** Brings the field into what the keyboard leaves of the stage. */
  function reveal() {
    if (!sheet || !stage) return;
    const middle = field ? ((field.box.y + field.box.height / 2) / shown.height) * sheet.offsetHeight * zoom.k : 0;
    place({ ...zoom, y: field ? stage.clientHeight / 2 - middle : zoom.y });
  }
  $effect(() => {
    if (!stage) return;
    const resized = new ResizeObserver(() => reveal());
    resized.observe(stage);
    return () => resized.disconnect();
  });
  function write() {
    clearTimeout(writing);
    if (writing) send("write", text);
    writing = undefined;
  }
  function changed() {
    clearTimeout(writing);
    writing = setTimeout(write, field?.letters ? 1200 : 300);
  }
  /** What was typed reaches the page first. Next goes to the field after this one; Enter does what it does there. */
  function next() {
    write();
    sent = sent
      .then(() => host.call("next"))
      .then(
        (told) => typeInto((told as { field?: Field }).field),
        (e) => void (error = e instanceof Error ? e.message : String(e)),
      );
  }
  function enter() {
    write();
    send("press", "Enter");
    void typeInto(undefined);
  }
  /** The person is done with what they were handed. */
  async function finish() {
    write();
    flush();
    await sent;
    await session.answer(handed!.id, "done");
    session.showView();
  }
  /** A question about what goes to a site is in the conversation. */
  async function toQuestion() {
    session.showView();
    await tick();
    document.getElementById(blockId(session))?.scrollIntoView({ block: "center" });
  }

  /** Letters typed in quick succession go to the page together; a key such as Enter goes after them. */
  let typed = "";
  let typing: ReturnType<typeof setTimeout> | undefined;
  function flush() {
    clearTimeout(typing);
    typing = undefined;
    if (typed) send("type", typed);
    typed = "";
  }
  function letters() {
    typed += keys!.value;
    keys!.value = "";
    typing ??= setTimeout(flush, 250);
  }
  function key(event: KeyboardEvent) {
    if (!KEYS.includes(event.key)) return;
    event.preventDefault();
    flush();
    send("press", event.key);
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
    {#if name === "back"}<path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    {:else if name === "reload"}<path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" />
    {:else if name === "point"}<path d="m4 4 6.5 16 2.3-6.7L19.5 11Z" /><path d="m13 13 6 6" />
    {:else if name === "outside"}<path d="M14 4h6v6" /><path d="M20 4 10 14" /><path
        d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"
      />
    {:else if name === "phone"}<rect x="7" y="2.5" width="10" height="19" rx="2" /><path d="M11 18h2" />
    {:else if name === "tablet"}<rect x="4" y="2.5" width="16" height="19" rx="2" /><path d="M11 18h2" />
    {:else if name === "desktop"}<rect x="2.5" y="4" width="19" height="13" rx="2" /><path d="M8 21h8M12 17v4" />
    {:else if name === "sleep"}<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z" />
    {:else if name === "more"}<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="2.6" />
    {:else if name === "earlier"}<path d="m15 18-6-6 6-6" />
    {:else if name === "later"}<path d="m9 18 6-6-6-6" />
    {/if}
  </svg>
{/snippet}

<div class="browser">
  <div class="bar" use:bar>
    <p class="heading">
      <span title={heading}>{heading}</span>{#if heading !== site}<small>{site}</small>{/if}
    </p>
    {#if handed}<button type="button" class="ui-button" data-variant="primary" onclick={finish}>Done</button>{/if}
    <button
      type="button"
      aria-label="Page actions"
      title="Page actions"
      popovertarget={`browser-menu-${session.id}`}
      bind:this={more}
      onclick={hang}
    >
      {@render icon("more")}
    </button>
    <div class="menu" id={`browser-menu-${session.id}`} popover="auto" bind:this={menu}>
      <form
        onsubmit={(event) => {
          event.preventDefault();
          const to = going?.trim();
          if (to) choose(() => ask("go", to).then(() => (going = undefined)))();
        }}
      >
        <input
          class="ui-input"
          type="text"
          inputmode="url"
          autocapitalize="off"
          autocomplete="off"
          spellcheck="false"
          aria-label="Address"
          title={address}
          value={going ?? address.replace(/^https?:\/\//, "")}
          oninput={(event) => (going = event.currentTarget.value)}
        />
      </form>
      <button type="button" disabled={busy} onclick={choose(() => ask("back"))}>{@render icon("back")}Back a page</button>
      <button type="button" disabled={busy} onclick={choose(() => ask("reload"))}>{@render icon("reload")}Reload</button>
      <button type="button" disabled={!live} onclick={choose(point)}>{@render icon("point")}Point at something</button>
      <a href={address} target="_blank" rel="noreferrer" onclick={choose(() => {})}>{@render icon("outside")}Open in my own browser</a>
      <div class="sizes" role="group" aria-label="Page size">
        <span>Page size</span>
        {#each SIZES as [key, label, width] (key)}
          <button
            type="button"
            aria-label={label}
            title={`${label} · ${width} px wide`}
            aria-pressed={size.width === width}
            disabled={busy}
            onclick={choose(() => ask("size", key))}
          >
            {@render icon(key)}
          </button>
        {/each}
      </div>
      {#if steps.length}
        <button type="button" onclick={choose(() => (chosen = steps.at(-1)!.n))}>
          {@render icon("earlier")}Look back through the steps
        </button>
      {/if}
      <button type="button" disabled={busy || asleep} onclick={choose(() => ask("sleep"))}>
        {@render icon("sleep")}Put the browser to sleep
      </button>
    </div>
  </div>
  {#if error}<p class="error" role="alert">{error}</p>{/if}

  <div class="stage" bind:this={stage}>
    {#if picture}
      <!-- The page takes a pointer as a page does; the keyboard reaches it through the field inside. -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div
        class="page"
        class:live
        class:pointing
        class:asleep
        class:typing={!!field}
        style:transform={zoom.k > 1 || zoom.x || zoom.y ? `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.k})` : undefined}
        style:--w={shown.width}
        style:--h={shown.height}
        bind:this={sheet}
        onpointerdown={down}
        onpointermove={drag}
        onpointerup={up}
        onpointercancel={(event) => {
          if (through) tell("touchCancel", spot(event));
          through = false;
          lift(event);
          press = undefined;
        }}
        onwheel={(event) => live && !pointing && scroll(spot(event), event.deltaY)}
      >
        <img
          src={picture}
          alt={step ? `The page after this step: ${step.what}` : asleep ? "The page as it last was" : "The page as it is now"}
          draggable="false"
          hidden={live && streaming}
        />
        <canvas bind:this={canvas} hidden={!(live && streaming)}></canvas>
        {#if mark}
          <span
            class="mark"
            class:fresh={!step}
            style:left={`${(mark.x / shown.width) * 100}%`}
            style:top={`${(mark.y / shown.height) * 100}%`}
            aria-hidden="true"
          ></span>
        {/if}
        {#if pointed && live}
          <span
            class="pointed"
            style:left={`${(pointed.box.x / shown.width) * 100}%`}
            style:top={`${(pointed.box.y / shown.height) * 100}%`}
            style:width={`${(pointed.box.width / shown.width) * 100}%`}
            style:height={`${(pointed.box.height / shown.height) * 100}%`}
            aria-hidden="true"
          ></span>
        {/if}
        {#if live && !pointing}
          <input
            class="keys"
            aria-label="Type into the page"
            autocapitalize="off"
            autocomplete="off"
            bind:this={keys}
            oninput={letters}
            onkeydown={key}
          />
        {/if}
        {#if asleep && !step}
          <button type="button" class="wake words" disabled={busy} onclick={() => ask("wake")}>Wake the browser</button>
        {/if}
      </div>
    {:else}
      <p class="quiet">Waiting for the page…</p>
    {/if}
  </div>

  {#if field}
    <form
      class="typing-in"
      onsubmit={(event) => {
        event.preventDefault();
        enter();
      }}
    >
      <label>
        <span>{field.label}</span>
        <input
          class="ui-input"
          type={field.type === "password" ? "password" : "text"}
          inputmode={field.type === "email"
            ? "email"
            : field.type === "tel"
              ? "tel"
              : field.type === "number" || field.letters
                ? "numeric"
                : undefined}
          autocapitalize="off"
          autocomplete="off"
          spellcheck="false"
          enterkeyhint="go"
          bind:this={box}
          bind:value={text}
          oninput={changed}
        />
      </label>
      <button type="button" aria-label="Next field" title="Next field" onpointerdown={(event) => event.preventDefault()} onclick={next}>
        {@render icon("later")}
      </button>
    </form>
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
          {@render icon("earlier")}
        </button>
        <button type="button" aria-label="Later step" title="Later step" disabled={step === last} onclick={() => move(1)}>
          {@render icon("later")}
        </button>
        <button type="button" class="words" onclick={() => (chosen = undefined)}>Back to live</button>
      {:else if asked}
        <button type="button" class="words" onclick={() => click(asked!.at, true)}>Yes</button>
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
  .menu {
    position: fixed;
    inset: auto;
    width: 17rem;
    max-height: 80dvh;
    margin: 0;
    padding: 0.375rem;
    overflow: auto;
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--popover, var(--background));
    color: var(--foreground);
    box-shadow: var(--shadow-popover);
  }
  .menu form {
    margin: 0 0 0.25rem;
  }
  .menu input {
    width: 100%;
  }
  .menu > button,
  .menu > a {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    width: 100%;
    height: auto;
    min-height: 2.25rem;
    padding: 0 0.625rem;
    border-radius: var(--radius-sm);
    color: var(--foreground);
    text-decoration: none;
  }
  .menu :global(svg) {
    color: var(--muted-foreground);
  }
  .sizes {
    display: flex;
    align-items: center;
    gap: 0.125rem;
    min-height: 2.25rem;
    padding: 0 0.25rem 0 0.625rem;
  }
  .sizes span {
    flex: 1;
  }
  button:where(:not(:global(.ui-button))) {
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
  button svg,
  .menu > a svg {
    width: 1rem;
    height: 1rem;
  }
  button:where(:not(:global(.ui-button))):hover:not(:disabled),
  .menu > a:hover {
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
  button:focus-visible,
  .menu > a:focus-visible {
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
    position: relative;
    overflow: hidden;
    container-type: size;
  }
  /* On a phone the page has the whole sheet. */
  @container (max-width: 480px) {
    .stage {
      padding: 0;
    }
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
    transform-origin: 0 0;
  }
  /* The keyboard takes half the screen: the page stays as wide as it was, and the field is brought into view. */
  .page.typing {
    width: min(100cqw, calc(var(--w) * 1px));
  }
  .typing-in {
    flex: none;
    display: flex;
    align-items: flex-end;
    gap: 0.25rem;
    margin: 0;
    padding: 0.5rem 0.5rem 0.5rem 0.75rem;
    background: var(--background);
    border-top: 1px solid var(--border);
  }
  .typing-in label {
    flex: 1;
    min-width: 0;
  }
  .typing-in span {
    display: block;
    margin: 0 0 0.25rem 0.125rem;
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  /* 16 px, so a phone does not zoom in on it. */
  .typing-in input {
    width: 100%;
    height: 2.75rem;
    font-size: 16px;
  }
  /* A finger on the live page scrolls the page, not the panel around it. */
  .page.live {
    touch-action: none;
    cursor: default;
  }
  .page.pointing {
    cursor: crosshair;
  }
  .page:focus-within {
    box-shadow:
      0 0 0 2px var(--ring),
      0 1px 4px rgb(0 0 0 / 0.1);
  }
  img,
  canvas {
    display: block;
    width: 100%;
    height: 100%;
    user-select: none;
  }
  .page > [hidden] {
    display: none;
  }
  .page.asleep img {
    opacity: 0.55;
  }
  /* Where the page was pointed at, shown to the person only: a ring with a dot, so it does not rest on colour. */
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
  .mark.fresh {
    animation: browser-mark 1.5s ease-out forwards;
  }
  @keyframes browser-mark {
    60% {
      opacity: 1;
    }
    100% {
      opacity: 0;
    }
  }
  /* What the person pointed at: a box around it. */
  .pointed {
    position: absolute;
    box-sizing: border-box;
    border: 2px solid var(--accent-fill);
    border-radius: 3px;
    box-shadow: 0 0 0 2px #fff;
    pointer-events: none;
  }
  /* Takes the keyboard for the page without being seen; 16 px so a phone does not zoom in on it. */
  .keys {
    position: absolute;
    top: 0;
    left: 0;
    width: 1px;
    height: 1px;
    padding: 0;
    border: 0;
    opacity: 0;
    font-size: 16px;
    pointer-events: none;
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
    button:where(:not(:global(.ui-button))) {
      width: 2.75rem;
      height: 2.75rem;
    }
    .menu > button,
    .menu > a {
      min-height: 2.75rem;
    }
    button.words {
      width: auto;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .mark.fresh {
      animation: none;
    }
  }
</style>
