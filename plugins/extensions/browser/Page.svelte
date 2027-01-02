<script lang="ts">
  /**
   * The open page, as the person sees and uses it. Live, pictures come down an open line and what
   * their fingers, mouse and keys do goes up it as it happens (`line.ts`). With fingers, two zoom
   * the page, and the phone's keyboard comes when a field is tapped. The agent's pointer shows where
   * it is about to act.
   */
  import type { Host } from "@pispark/extension";
  import { tick, type Snippet } from "svelte";
  import type { Field, Size, Spot } from "./shown.svelte";

  let {
    host,
    picture,
    alt,
    size: shown,
    live,
    asleep,
    mark,
    pointer,
    box,
    onpick,
    onasked,
    children,
  }: {
    host: Host;
    /** The newest picture kept of it: what shows until the line brings one. */
    picture: string;
    alt: string;
    size: Size;
    live: boolean;
    asleep: boolean;
    /** Where a step was done, and where the agent is about to act. */
    mark?: Spot;
    pointer?: Spot;
    /** A box around what was pointed at. */
    box?: Spot & Size;
    /** While the person points at something to talk about: a tap picks it instead of pressing it. */
    onpick?: (at: Spot) => void;
    /** The page asked a question of their press, which was answered no: `yes` presses again. */
    onasked: (what: string, yes: () => void) => void;
    children?: Snippet;
  } = $props();

  /** The keys sent to the page besides letters. Tab and Escape stay with PiSpark. */
  const KEYS = ["Enter", "Backspace", "Delete", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"];
  const pointing = $derived(!!onpick);
  let sheet = $state<HTMLElement>();
  let keys = $state<HTMLInputElement | HTMLTextAreaElement>();
  let stage = $state<HTMLElement>();

  /** A place on the page, as far across and along its picture. */
  const across = (x: number) => `${(x / shown.width) * 100}%`;
  const along = (y: number) => `${(y / shown.height) * 100}%`;

  /** Where on the page a pointer is, in the page's own pixels. */
  function spot(event: MouseEvent): Spot {
    const box = sheet!.getBoundingClientRect();
    return { x: ((event.clientX - box.left) / box.width) * shown.width, y: ((event.clientY - box.top) / box.height) * shown.height };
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
  function heardPress({ at: where, asked: [first] = [], field: into }: Pressed) {
    void typeInto(into);
    if (first) onasked(first.replace(/^\w+ /, "").replace(/: declined$/, ""), () => tell("accept", where));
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
    const [aside, by] = [press.x - event.clientX, press.y - event.clientY];
    if (!press.dragged && Math.hypot(aside, by) < 8) return;
    press = { x: event.clientX, y: event.clientY, dragged: true };
    // At its own size the page has the finger; enlarged, the finger moves the picture first.
    if (through && zoom.k === 1) return tell("touchMove", spot(event));
    if (through) tell("touchCancel", spot(event));
    through = false;
    // The picture moves as far as it goes; then the page itself scrolls.
    const was = zoom.y;
    place({ k: zoom.k, x: zoom.x - aside, y: zoom.y - by });
    const left = by + (zoom.y - was);
    if (Math.abs(left) > 0.5) tell("wheel", spot(event), { by: (left / sheet!.getBoundingClientRect().height) * shown.height });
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
      // With fingers the keyboard comes once the page says a field was tapped (`typeInto`), so it does not flash at every tap.
      if (!was?.dragged && !touch) keys?.focus({ preventScroll: true });
      return tell("touchEnd", spot(event), { tap: !was?.dragged });
    }
    if (was && !was.dragged) onpick?.(spot(event));
  }
  /** With fingers, the field of the page being typed into. The keyboard writes in `keys`, unseen, and the page says the same at once. */
  const touch = matchMedia("(pointer: coarse)").matches;
  let field = $state<Field>();
  const kind = $derived(field?.type === "password" ? "password" : "text");
  const pad = $derived(
    field?.letters || field?.type === "number" ? "numeric" : field?.type === "email" ? "email" : field?.type === "tel" ? "tel" : undefined,
  );
  /** The page's keyboard is in this field now, or in none. */
  async function typeInto(into: Field | undefined) {
    if (!touch) return;
    field = into;
    await tick();
    if (!keys) return;
    wrote = keys.value = into && !into.letters ? into.value : "";
    if (!into) return keys.blur();
    keys.focus({ preventScroll: true });
    const caret = Math.min(into.caret ?? wrote.length, wrote.length);
    keys.setSelectionRange(caret, caret);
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
  /** What `keys` last told the page. */
  let wrote = "";
  /** A field says what `keys` says, which the phone's keyboard may also correct. Elsewhere, and in the one-letter boxes of a code, letters go as they come. */
  function letters() {
    const now = keys!.value;
    if (field && !field.letters) line?.send({ on: "write", text: now });
    else if (now.length < wrote.length) line?.send({ on: "press", text: "Backspace" });
    else if (now.length > wrote.length) line?.send({ on: "type", text: now.slice(wrote.length) });
    if (touch) wrote = now;
    else keys!.value = "";
  }
  function key(event: KeyboardEvent) {
    const here = field && (event.key !== "Enter" || field.lines);
    if (!KEYS.includes(event.key) || here) return;
    event.preventDefault();
    line?.send({ on: "press", text: event.key });
    if (event.key === "Enter") void typeInto(undefined);
  }
</script>

<div class="stage" bind:this={stage}>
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
    onwheel={(event) => live && !pointing && tell("wheel", spot(event), { by: event.deltaY })}
  >
    <img src={picture} {alt} draggable="false" hidden={live && streaming} />
    <canvas bind:this={canvas} hidden={!(live && streaming)}></canvas>
    {#if mark}<span class="mark" style:left={across(mark.x)} style:top={along(mark.y)} aria-hidden="true"></span>{/if}
    {#if pointer && live}
      <svg class="pointer" viewBox="0 0 24 24" style:left={across(pointer.x)} style:top={along(pointer.y)} aria-hidden="true">
        <path d="M5 3l14 8-6 1.8L10 19z" />
      </svg>
    {/if}
    {#if box && live}
      <span
        class="pointed"
        style:left={across(box.x)}
        style:top={along(box.y)}
        style:width={across(box.width)}
        style:height={along(box.height)}
        aria-hidden="true"
      ></span>
    {/if}
    {#if live && !pointing}
      {#if field?.lines}
        <textarea class="keys" aria-label="Type into the page" bind:this={keys} oninput={letters} onkeydown={key}></textarea>
      {:else}
        <input
          class="keys"
          aria-label="Type into the page"
          type={kind}
          inputmode={pad}
          autocapitalize="off"
          autocomplete="off"
          enterkeyhint="go"
          bind:this={keys}
          oninput={letters}
          onkeydown={key}
        />
      {/if}
    {/if}
    {@render children?.()}
  </div>
</div>

<style>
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
  /* The agent's pointer, which moves to where it is about to act. */
  .pointer {
    position: absolute;
    width: 1.625rem;
    height: 1.625rem;
    /* Its tip is the point. */
    margin: -0.2rem 0 0 -0.34rem;
    fill: var(--accent-fill);
    stroke: #fff;
    stroke-width: 1.6;
    stroke-linejoin: round;
    filter: drop-shadow(0 1px 3px rgb(0 0 0 / 0.35));
    transition:
      left 0.25s ease-out,
      top 0.25s ease-out;
    pointer-events: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .pointer {
      transition: none;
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
</style>
