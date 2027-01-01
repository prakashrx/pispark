<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  /**
   * A sheet that rises from the bottom of a phone's screen over what is there, which dims behind it.
   * Escape, Back (its owner closes it), a tap outside or dragging its handle down closes it; focus
   * stays inside while it is open and returns where it was. It keeps a little of the screen above
   * it in view, so it reads as on top of the screen rather than in its place; `full` covers it all,
   * for work that needs the room.
   */
  let { label, full = false, onclose, children }: { label: string; full?: boolean; onclose: () => void; children: Snippet } = $props();
  let dialog: HTMLDialogElement;
  let panel: HTMLDivElement;
  let pulled = $state(0);
  onMount(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.showModal();
    (dialog.querySelector<HTMLElement>("h2[tabindex], button:not(:disabled)") ?? dialog).focus({ preventScroll: true });
    return () => {
      dialog.close();
      previous?.focus({ preventScroll: true });
    };
  });
  // Dragging the handle down moves the sheet with the finger; far enough, it closes.
  function drag(event: PointerEvent) {
    const handle = event.currentTarget as HTMLElement;
    const start = event.clientY;
    handle.setPointerCapture(event.pointerId);
    const move = (next: PointerEvent) => (pulled = Math.max(0, next.clientY - start));
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      if (pulled > Math.min(120, panel.offsetHeight / 4)) onclose();
      pulled = 0;
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events -->
<dialog
  bind:this={dialog}
  class="sheet"
  aria-label={label}
  oncancel={(event) => {
    event.preventDefault();
    onclose();
  }}
  onclick={(event) => event.target === dialog && onclose()}
>
  <div
    class="panel"
    class:full
    bind:this={panel}
    style:transform={pulled ? `translateY(${pulled}px)` : undefined}
    class:pulling={pulled > 0}
  >
    {#if !full}<div class="handle" role="presentation" onpointerdown={drag}><span></span></div>{/if}
    {@render children()}
  </div>
</dialog>

<style>
  .sheet {
    position: fixed;
    inset: 0;
    width: 100%;
    max-width: none;
    height: 100%;
    max-height: none;
    margin: 0;
    padding: 0;
    border: 0;
    background: transparent;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
  }
  .sheet::backdrop {
    background: rgb(0 0 0 / 0.45);
  }
  .panel {
    display: flex;
    flex-direction: column;
    max-height: calc(100dvh - 4.5rem);
    min-height: 40dvh;
    background: var(--background);
    color: var(--foreground);
    border-radius: var(--radius-lg) var(--radius-lg) 0 0;
    box-shadow: var(--shadow-popover);
    padding-bottom: env(safe-area-inset-bottom);
    transition: transform 0.2s ease;
    animation: rise 0.2s ease;
  }
  .panel.full {
    max-height: 100dvh;
    border-radius: 0;
    padding-top: env(safe-area-inset-top);
  }
  .panel.pulling {
    transition: none;
  }
  .handle {
    flex-shrink: 0;
    display: grid;
    place-items: center;
    height: 1.25rem;
    touch-action: none;
    cursor: grab;
  }
  .handle span {
    width: 2.25rem;
    height: 0.25rem;
    border-radius: var(--radius-full);
    background: var(--border-strong, var(--border));
  }
  @keyframes rise {
    from {
      transform: translateY(2rem);
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .panel {
      animation: none;
      transition: none;
    }
  }
</style>
