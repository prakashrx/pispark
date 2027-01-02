<script lang="ts" module>
  /** An image a conversation shows: where it is on the page, its address and its name. */
  export interface Shown {
    element: HTMLImageElement;
    src: string;
    name: string;
  }
  /** Images that open in the viewer: a tool's pictures, images in a reply's text, your own attachments. */
  export const VIEWABLE = "a.artifact img, a.md-image img, a.named-image img, img[data-viewable]";
  /** A file name for an image, from its description or its address. */
  export function nameOf(image: HTMLImageElement, index: number): string {
    const alt = image.alt?.trim();
    if (alt) return alt;
    const last = decodeURIComponent(new URL(image.src, location.href).pathname.split("/").at(-1) ?? "");
    return /\.[a-z0-9]{2,5}$/i.test(last) ? last : `Image ${index + 1}`;
  }
</script>

<script lang="ts">
  /**
   * The image viewer: the images it is given (all a conversation shows, or one file), over the
   * screen, never in a new tab. ← → or a swipe moves; a double click or tap zooms; Esc, × or a swipe
   * down closes, and the page lands on the image last looked at: scrolled to, focused and ringed for a moment.
   * Save is a download; on an iPhone it is the share sheet, which is where Photos is.
   */
  import { onMount, tick } from "svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import { isIos } from "../../lib/platform";
  import { savedFrom } from "./file-kinds";
  import { attention } from "../../shell/attention.svelte";
  import ToastHost from "../../shell/ToastHost.svelte";

  let { images, start, onclose }: { images: Shown[]; start: number; onclose: () => void } = $props();
  // svelte-ignore state_referenced_locally
  let index = $state(Math.max(0, Math.min(start, images.length - 1)));
  let zoom = $state(1);
  /** How far the zoomed image is moved, in screen pixels. */
  let pan = $state({ x: 0, y: 0 });
  let gesturing = $state(false);
  let stage = $state<HTMLDivElement>();
  let menu = $state(false);
  let box = $state<HTMLDialogElement>();
  let strip = $state<HTMLDivElement>();
  const image = $derived(images[index]);
  const touch = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

  function go(step: number) {
    const next = index + step;
    if (next < 0 || next >= images.length) return;
    index = next;
    unzoom();
  }
  /** An arrow goes away at the first and last image: the keys keep working from the viewer itself. */
  function arrow(step: number) {
    go(step);
    box?.focus();
  }
  function unzoom() {
    zoom = 1;
    pan = { x: 0, y: 0 };
  }
  /** Closing lands on the image last looked at. */
  function close() {
    const element = image?.element.closest<HTMLElement>("a, button") ?? image?.element;
    onclose();
    if (!element?.isConnected) return;
    requestAnimationFrame(() => {
      element.scrollIntoView({ block: "center", behavior: "smooth" });
      element.focus({ preventScroll: true });
      element.classList.add("image-landed");
      setTimeout(() => element.classList.remove("image-landed"), 2000);
    });
  }
  async function blobOf(shown: Shown): Promise<File> {
    const response = await fetch(shown.src);
    if (!response.ok) throw new Error();
    const blob = await response.blob();
    const extension = blob.type.split("/")[1]?.replace("svg+xml", "svg") ?? "png";
    const name = /\.[a-z0-9]{2,5}$/i.test(shown.name)
      ? shown.name
      : `${shown.name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "image"}.${extension}`;
    return new File([blob], name, { type: blob.type });
  }
  const sharing = touch && "share" in navigator && "canShare" in navigator;
  async function share(chosen: Shown[]) {
    menu = false;
    try {
      await navigator.share({ files: await Promise.all(chosen.map(blobOf)) });
    } catch (error) {
      if ((error as Error).name !== "AbortError") attention.say("Couldn’t share the image.");
    }
  }
  /**
   * Downloads from the picture's own address, which a phone app's downloads can fetch too. Shared instead
   * where a download can't reach Photos (an iPhone), or on a phone when the picture is only in the page.
   */
  async function save(chosen: Shown[]) {
    menu = false;
    if (sharing && (isIos() || chosen.some((shown) => !/^https?:/.test(new URL(shown.src, location.href).protocol)))) return share(chosen);
    for (const shown of chosen) {
      Object.assign(document.createElement("a"), { href: savedFrom(shown.src, shown.name), download: shown.name }).click();
      // A browser drops all but the last of several downloads started at once.
      if (chosen.length > 1) await new Promise((done) => setTimeout(done, 200));
    }
    attention.say(chosen.length > 1 ? `Saving ${chosen.length} images` : "Saving the image");
  }
  async function copy() {
    menu = false;
    try {
      const file = await blobOf(image!);
      await navigator.clipboard.write([new ClipboardItem({ [file.type]: file })]);
      attention.say("Image copied");
    } catch {
      attention.say("Couldn’t copy the image here.");
    }
  }
  /** The middle of the stage, where the image sits before it is moved. */
  function middle() {
    const r = stage!.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  const MAX_ZOOM = 6;
  /** Zooms to `to`, keeping what is under `at` (a point on screen) under it. */
  function zoomAt(at: { x: number; y: number }, to: number, from = { zoom, pan }, now = at) {
    const c = middle();
    const z = Math.min(MAX_ZOOM, Math.max(1, to));
    // The point of the picture under `at`, in its own unzoomed pixels from its middle.
    const u = { x: (at.x - c.x - from.pan.x) / from.zoom, y: (at.y - c.y - from.pan.y) / from.zoom };
    zoom = z;
    pan = z === 1 ? { x: 0, y: 0 } : { x: now.x - c.x - u.x * z, y: now.y - c.y - u.y * z };
  }
  /** The stage holds the press, so the double click arrives there: it zooms when the picture is under it. */
  function doubleclick(event: MouseEvent) {
    if (touch || !document.elementFromPoint(event.clientX, event.clientY)?.matches(".stage img")) return;
    zoomAt({ x: event.clientX, y: event.clientY }, zoom > 1 ? 1 : 2.5);
  }
  // Fingers on the stage: one swipes (sideways moves, down closes) or, zoomed in, moves the picture;
  // two pinch to zoom; a double tap zooms where it lands.
  const fingers = new Map<number, { x: number; y: number }>();
  let gesture: { zoom: number; pan: { x: number; y: number }; at: { x: number; y: number }; apart: number; time: number } | undefined;
  let lastTap: { x: number; y: number; time: number } | undefined;
  let dragY = $state(0);
  const apart = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
  const mid = (a: { x: number; y: number }, b: { x: number; y: number }) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  function begin() {
    const [a, b] = [...fingers.values()];
    gesture = { zoom, pan: { ...pan }, at: b ? mid(a!, b) : a!, apart: b ? apart(a!, b) : 0, time: performance.now() };
  }
  function pointerdown(event: PointerEvent) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if ((event.target as Element).closest(".nav")) return; // Capturing the press would take the arrow's click away.
    try {
      // Moves keep coming here when a finger slides off the picture.
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    } catch {
      /* A pointer the browser no longer tracks: the gesture works without capture. */
    }
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (fingers.size > 2) return;
    gesturing = true;
    begin();
  }
  function pointermove(event: PointerEvent) {
    if (!fingers.has(event.pointerId) || !gesture) return;
    fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const [a, b] = [...fingers.values()];
    if (b) zoomAt(gesture.at, (gesture.zoom * apart(a!, b)) / (gesture.apart || 1), gesture, mid(a!, b));
    else if (gesture.zoom > 1) pan = { x: gesture.pan.x + a!.x - gesture.at.x, y: gesture.pan.y + a!.y - gesture.at.y };
    else dragY = Math.max(0, a!.y - gesture.at.y);
  }
  function pointerup(event: PointerEvent) {
    const was = fingers.get(event.pointerId);
    if (!was || !gesture) return void fingers.delete(event.pointerId);
    const pinched = fingers.size > 1 || gesture.apart > 0;
    fingers.delete(event.pointerId);
    if (fingers.size) return void begin(); // One finger lifted from a pinch: the other goes on.
    gesturing = false;
    const dx = event.clientX - gesture.at.x;
    const dy = event.clientY - gesture.at.y;
    const from = gesture;
    gesture = undefined;
    dragY = 0;
    if (pinched) return void (zoom < 1.05 && unzoom());
    const tap = Math.hypot(dx, dy) < 10 && performance.now() - from.time < 300;
    if (tap && event.pointerType !== "mouse") {
      const now = performance.now();
      if (lastTap && now - lastTap.time < 320 && apart(lastTap, event) < 40) {
        lastTap = undefined;
        zoomAt({ x: event.clientX, y: event.clientY }, zoom > 1 ? 1 : 2.5);
      } else lastTap = { x: event.clientX, y: event.clientY, time: now };
      return;
    }
    if (from.zoom > 1) return;
    if (dy > 90 && Math.abs(dy) > Math.abs(dx)) close();
    else if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1);
  }
  function pointercancel(event: PointerEvent) {
    fingers.delete(event.pointerId);
    if (fingers.size) return void begin();
    gesture = undefined;
    gesturing = false;
    dragY = 0;
  }
  function wheel(event: WheelEvent) {
    if (!event.ctrlKey) return; // A trackpad pinch arrives as a wheel with Ctrl.
    event.preventDefault();
    zoomAt({ x: event.clientX, y: event.clientY }, zoom * Math.exp(-event.deltaY / 100));
  }
  function keydown(event: KeyboardEvent) {
    if (event.key === "ArrowRight") go(1);
    else if (event.key === "ArrowLeft") go(-1);
    else if (event.key === "Escape") menu ? (menu = false) : close();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
  $effect(() => {
    void index;
    tick().then(() => strip?.querySelector<HTMLElement>('[aria-current="true"]')?.scrollIntoView({ inline: "center", block: "nearest" }));
  });
  onMount(() => {
    box?.showModal?.();
    box?.focus();
  });
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<dialog
  bind:this={box}
  class="viewer"
  aria-label={`Image ${index + 1} of ${images.length}: ${image?.name ?? ""}`}
  onkeydown={keydown}
  oncancel={(event) => (event.preventDefault(), close())}
  style:--fade={1 - Math.min(dragY / 500, 0.5)}
>
  <header class="bar">
    <button type="button" class="ctl" aria-label="Close" title="Close (Esc)" onclick={close}><Icon name="close" class="h-5 w-5" /></button>
    <p class="where"><span class="count">{index + 1} / {images.length}</span><span class="name">{image?.name}</span></p>
    {#if !touch}<button type="button" class="ctl text" title="Close, at this image in the conversation" onclick={close}>
        Show in conversation
      </button>{/if}
    <button type="button" class="ctl" aria-label="Save" title="Save" onclick={() => void save([image!])}>
      <Icon name="arrowUp" class="h-5 w-5 rotate-180" />
    </button>
    <button type="button" class="ctl" aria-label="More" aria-expanded={menu} onclick={() => (menu = !menu)}>
      <Icon name="menu" class="h-5 w-5" />
    </button>
    {#if menu}
      <ul class="menu" role="menu">
        {#if images.length > 1}<li>
            <button type="button" role="menuitem" onclick={() => void save(images)}>Save all {images.length}</button>
          </li>{/if}
        {#if sharing && !isIos()}<li><button type="button" role="menuitem" onclick={() => void share([image!])}>Share…</button></li>{/if}
        <li><button type="button" role="menuitem" onclick={() => void copy()}>Copy image</button></li>
        <li>
          <a role="menuitem" href={image?.src} target="_blank" rel="noopener noreferrer" onclick={() => (menu = false)}>Open original</a>
        </li>
        {#if touch}<li><button type="button" role="menuitem" onclick={close}>Show in conversation</button></li>{/if}
      </ul>
    {/if}
  </header>
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div
    class="stage"
    bind:this={stage}
    onpointerdown={pointerdown}
    onpointermove={pointermove}
    onpointerup={pointerup}
    onpointercancel={pointercancel}
    onwheel={wheel}
    ondblclick={doubleclick}
  >
    {#if image}
      <img
        src={image.src}
        alt={image.name}
        draggable="false"
        class:zoomed={zoom > 1}
        class:gesturing
        style:transform={`translate(${pan.x}px, ${pan.y + dragY}px) scale(${zoom})`}
      />
    {/if}
    {#if !touch && index > 0}<button type="button" class="nav prev" aria-label="Previous image" onclick={() => arrow(-1)}>
        <Icon name="chevronRight" class="h-6 w-6 rotate-180" />
      </button>{/if}
    {#if !touch && index < images.length - 1}<button type="button" class="nav next" aria-label="Next image" onclick={() => arrow(1)}>
        <Icon name="chevronRight" class="h-6 w-6" />
      </button>{/if}
  </div>
  {#if images.length > 1}
    <div class="strip" bind:this={strip} role="group" aria-label="All images in this conversation">
      {#each images as shown, i (i)}
        <button type="button" class="mini" aria-current={i === index} aria-label={shown.name} onclick={() => ((index = i), unzoom())}>
          <img src={shown.src} alt="" loading="lazy" />
        </button>
      {/each}
    </div>
  {/if}
  <!-- The page's own toast is behind this dialog, and silent while it is open. -->
  <ToastHost bottom="calc(5rem + env(safe-area-inset-bottom))" />
</dialog>

<style>
  .viewer {
    position: fixed;
    inset: 0;
    z-index: 70;
    width: 100%;
    max-width: none;
    height: 100dvh;
    max-height: none;
    margin: 0;
    padding: 0;
    border: 0;
    display: flex;
    flex-direction: column;
    background: rgb(10 10 12);
    opacity: var(--fade, 1);
    color: white;
    outline: none;
    user-select: none;
  }
  .viewer::backdrop {
    background: transparent;
  }
  .bar {
    position: relative;
    display: flex;
    align-items: center;
    gap: 0.25rem;
    min-height: 3.25rem;
    padding: max(0.25rem, env(safe-area-inset-top)) 0.5rem 0.25rem;
  }
  .where {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: baseline;
    gap: 0.625rem;
    padding: 0 0.25rem;
  }
  .count {
    flex: none;
    font-size: var(--text-sm);
    font-variant-numeric: tabular-nums;
    color: rgb(255 255 255 / 0.65);
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--text-sm);
    font-weight: 500;
  }
  .ctl {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.375rem;
    min-width: 2.75rem;
    height: 2.75rem;
    border-radius: var(--radius-full);
    color: rgb(255 255 255 / 0.85);
  }
  .ctl.text {
    padding: 0 0.875rem;
    font-size: var(--text-sm);
  }
  .ctl:hover,
  .ctl:focus-visible,
  .ctl[aria-expanded="true"] {
    background: rgb(255 255 255 / 0.12);
    color: white;
  }
  .menu {
    position: absolute;
    right: 0.5rem;
    top: calc(100% - 0.25rem);
    z-index: 2;
    min-width: 12rem;
    padding: 0.25rem;
    border-radius: var(--radius-md);
    background: var(--card);
    color: var(--foreground);
    box-shadow: var(--shadow-popover);
  }
  .menu button,
  .menu a {
    display: flex;
    align-items: center;
    width: 100%;
    min-height: 2.5rem;
    padding: 0 0.75rem;
    border-radius: var(--radius-sm);
    text-align: left;
    font-size: var(--text-sm);
  }
  .menu button:hover,
  .menu a:hover {
    background: var(--muted);
  }
  .stage {
    position: relative;
    flex: 1;
    min-height: 0;
    display: grid;
    /* Definite tracks, so a tall picture's max-height is the stage's, not its own height. */
    grid-template: minmax(0, 1fr) / minmax(0, 1fr);
    place-items: center;
    overflow: hidden;
    padding: 0 4.5rem 0.75rem;
    touch-action: none;
  }
  .stage img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    border-radius: var(--radius-sm);
    background: white;
    box-shadow: 0 8px 40px rgb(0 0 0 / 0.5);
    cursor: zoom-in;
    transition: transform 0.18s ease-out;
    will-change: transform;
  }
  .stage img.gesturing {
    transition: none;
  }
  .stage img.zoomed {
    cursor: grab;
  }
  .nav {
    position: absolute;
    top: 50%;
    translate: 0 -50%;
    display: grid;
    place-items: center;
    width: 3rem;
    height: 3rem;
    border-radius: var(--radius-full);
    background: rgb(255 255 255 / 0.08);
    color: white;
  }
  .nav:hover,
  .nav:focus-visible {
    background: rgb(255 255 255 / 0.18);
  }
  .prev {
    left: 1rem;
  }
  .next {
    right: 1rem;
  }
  .strip {
    display: flex;
    align-items: center;
    justify-content: safe center;
    gap: 0.375rem;
    padding: 0.5rem 1rem max(0.75rem, env(safe-area-inset-bottom));
    overflow-x: auto;
    scrollbar-width: none;
  }
  .mini {
    flex: none;
    width: 4.5rem;
    height: 2.875rem;
    overflow: hidden;
    border-radius: var(--radius-sm);
    opacity: 0.5;
    outline: 2px solid transparent;
    outline-offset: 1px;
    line-height: 0;
  }
  .mini img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: top;
  }
  .mini:hover {
    opacity: 0.8;
  }
  .mini[aria-current="true"] {
    opacity: 1;
    outline-color: white;
  }
  @media (max-width: 599.98px) {
    .stage {
      padding: 0 0 0.5rem;
    }
    .stage img {
      border-radius: 0;
    }
    .mini {
      width: 3.25rem;
      height: 2.25rem;
    }
  }
</style>
