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
   * The image viewer: every image the conversation shows, over the session, never in a new tab.
   * ← → or a swipe moves; a double click or tap zooms; Esc, × or a swipe down closes, and the
   * conversation lands on the image last looked at: scrolled to, focused and ringed for a moment.
   * Save is a download on a computer and the share sheet on a phone (Photos, Files).
   */
  import { onMount, tick } from "svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import { attention } from "../../shell/attention.svelte";

  let { images, start, onclose }: { images: Shown[]; start: number; onclose: () => void } = $props();
  // svelte-ignore state_referenced_locally
  let index = $state(Math.max(0, Math.min(start, images.length - 1)));
  let zoom = $state(1);
  let origin = $state("50% 50%");
  let menu = $state(false);
  let box = $state<HTMLDialogElement>();
  let strip = $state<HTMLDivElement>();
  const image = $derived(images[index]);
  const touch = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

  function go(step: number) {
    const next = index + step;
    if (next < 0 || next >= images.length) return;
    index = next;
    zoom = 1;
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
  function download(file: File) {
    const url = URL.createObjectURL(file);
    const link = Object.assign(document.createElement("a"), { href: url, download: file.name });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
  /** On a phone the share sheet (to Photos or Files); elsewhere a download. */
  async function save(all = false) {
    menu = false;
    try {
      const files = await Promise.all((all ? images : [image!]).map(blobOf));
      if (touch && navigator.canShare?.({ files })) {
        await navigator.share({ files });
        return;
      }
      for (const file of files) download(file);
      attention.say(all ? `Saving ${files.length} images` : `Saved ${files[0]!.name}`);
    } catch (error) {
      if ((error as Error).name !== "AbortError") attention.say("Couldn’t save the image.");
    }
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
  function toggleZoom(event: MouseEvent) {
    const r = (event.currentTarget as HTMLElement).getBoundingClientRect();
    origin = `${((event.clientX - r.left) / r.width) * 100}% ${((event.clientY - r.top) / r.height) * 100}%`;
    zoom = zoom === 1 ? 2.25 : 1;
  }
  // A swipe: sideways moves, down closes; only when not zoomed in.
  let down: { x: number; y: number } | undefined;
  let dragY = $state(0);
  function pointerdown(event: PointerEvent) {
    if (zoom === 1 && event.isPrimary) down = { x: event.clientX, y: event.clientY };
  }
  function pointermove(event: PointerEvent) {
    if (down) dragY = Math.max(0, event.clientY - down.y);
  }
  function pointerup(event: PointerEvent) {
    if (!down) return;
    const dx = event.clientX - down.x;
    const dy = event.clientY - down.y;
    down = undefined;
    dragY = 0;
    if (dy > 90 && Math.abs(dy) > Math.abs(dx)) close();
    else if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) go(dx < 0 ? 1 : -1);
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
    <button type="button" class="ctl" aria-label="Save" title="Save" onclick={() => void save()}>
      <Icon name="arrowUp" class="h-5 w-5 rotate-180" />
    </button>
    <button type="button" class="ctl" aria-label="More" aria-expanded={menu} onclick={() => (menu = !menu)}>
      <Icon name="menu" class="h-5 w-5" />
    </button>
    {#if menu}
      <ul class="menu" role="menu">
        {#if images.length > 1}<li>
            <button type="button" role="menuitem" onclick={() => void save(true)}>Save all {images.length}</button>
          </li>{/if}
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
    onpointerdown={pointerdown}
    onpointermove={pointermove}
    onpointerup={pointerup}
    onpointercancel={() => ((down = undefined), (dragY = 0))}
  >
    {#if image}
      <img
        src={image.src}
        alt={image.name}
        draggable="false"
        class:zoomed={zoom > 1}
        style:transform={`translateY(${dragY}px) scale(${zoom})`}
        style:transform-origin={origin}
        ondblclick={toggleZoom}
      />
    {/if}
    {#if !touch && index > 0}<button type="button" class="nav prev" aria-label="Previous image" onclick={() => go(-1)}>
        <Icon name="chevronRight" class="h-6 w-6 rotate-180" />
      </button>{/if}
    {#if !touch && index < images.length - 1}<button type="button" class="nav next" aria-label="Next image" onclick={() => go(1)}>
        <Icon name="chevronRight" class="h-6 w-6" />
      </button>{/if}
  </div>
  {#if images.length > 1}
    <div class="strip" bind:this={strip} role="group" aria-label="All images in this conversation">
      {#each images as shown, i (i)}
        <button type="button" class="mini" aria-current={i === index} aria-label={shown.name} onclick={() => ((index = i), (zoom = 1))}>
          <img src={shown.src} alt="" loading="lazy" />
        </button>
      {/each}
    </div>
  {/if}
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
  }
  .stage img.zoomed {
    cursor: zoom-out;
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
