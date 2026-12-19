# Patterns

Small Svelte 5 and CSS versions of pieces people expect, with no library. Style them in your look's own custom properties (`--bg`, `--surface`, `--text`, `--muted`, `--line`, `--accent`, `--radius` below stand for yours). Each is a starting point: keep the behaviour, change the looks.

## Bottom sheet on a phone, dialog on a desktop

A native `<dialog>` gives focus trapping, Escape to close and the backdrop. It opens over the whole window, so its breakpoint is a `@media` width, not a container.

```svelte
<script lang="ts">
  let { open = $bindable(false), title, children }: { open?: boolean; title: string; children: any } = $props();
  let dialog: HTMLDialogElement;
  $effect(() => {
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  });
</script>

<dialog bind:this={dialog} onclose={() => (open = false)} onclick={(e) => e.target === dialog && dialog.close()} aria-label={title}>
  <div class="grip" aria-hidden="true"></div>
  <h2>{title}</h2>
  {@render children()}
</dialog>

<style>
  dialog {
    margin: auto auto 0;
    width: 100%;
    max-width: 100%;
    max-height: 85dvh;
    padding: 0.5rem 1.25rem calc(1.25rem + env(safe-area-inset-bottom));
    border: 0;
    border-radius: var(--radius) var(--radius) 0 0;
    background: var(--surface);
    color: var(--text);
  }
  dialog[open] { animation: rise 250ms cubic-bezier(0.2, 0, 0, 1); }
  dialog::backdrop { background: rgb(0 0 0 / 0.4); }
  .grip { width: 2.5rem; height: 0.25rem; margin: 0 auto 0.75rem; border-radius: 1rem; background: var(--line); }
  @keyframes rise { from { transform: translateY(100%); } }
  @media (min-width: 40rem) {
    dialog { margin: auto; max-width: 28rem; border-radius: var(--radius); }
    dialog[open] { animation-name: pop; }
    .grip { display: none; }
    @keyframes pop { from { opacity: 0; transform: scale(0.97); } }
  }
  @media (prefers-reduced-motion: reduce) { dialog[open] { animation: none; } }
</style>
```

## Toasts

For "Saved", "Copied" or an undo. A polite live region so screen readers hear it; one at a time on a phone, a short stack on a desktop.

```svelte
<!-- Toasts.svelte -->
<script module lang="ts">
  type Toast = { id: number; text: string; action?: { label: string; run: () => void } };
  const toasts = $state<Toast[]>([]);
  let next = 0;
  export function toast(text: string, action?: Toast["action"], ms = 4000) {
    const id = next++;
    toasts.push({ id, text, action });
    setTimeout(() => dismiss(id), ms);
  }
  function dismiss(id: number) {
    const i = toasts.findIndex((t) => t.id === id);
    if (i >= 0) toasts.splice(i, 1);
  }
</script>

<script lang="ts">
  import { fly } from "svelte/transition";
</script>

<ol class="toasts" aria-live="polite">
  {#each toasts.slice(-3) as t (t.id)}
    <li transition:fly={{ y: 16, duration: 200 }}>
      <span>{t.text}</span>
      {#if t.action}<button type="button" onclick={() => { t.action!.run(); dismiss(t.id); }}>{t.action.label}</button>{/if}
    </li>
  {/each}
</ol>

<style>
  .toasts { position: fixed; inset: auto 1rem calc(1rem + env(safe-area-inset-bottom)); display: grid; gap: 0.5rem; justify-items: center; list-style: none; margin: 0; padding: 0; pointer-events: none; }
  li { display: flex; gap: 1rem; align-items: center; padding: 0.75rem 1rem; border-radius: var(--radius); background: var(--text); color: var(--bg); pointer-events: auto; }
  button { color: var(--accent); font-weight: 600; min-height: 2.75rem; }
</style>
```

Place `<Toasts />` once at the root, and call `import { toast } from "./Toasts.svelte"; toast("Saved", { label: "Undo", run: undo })` anywhere.

## Command menu (⌘K)

A search field over a filtered list, keyboard first.

```svelte
<script lang="ts">
  type Command = { id: string; label: string; run: () => void };
  let { commands }: { commands: Command[] } = $props();
  let open = $state(false), query = $state(""), active = $state(0);
  let dialog: HTMLDialogElement;
  const shown = $derived(commands.filter((c) => c.label.toLowerCase().includes(query.toLowerCase())));
  $effect(() => { open ? dialog.showModal() : dialog.close(); });
  function key(e: KeyboardEvent) {
    if (e.key === "ArrowDown") { active = Math.min(active + 1, shown.length - 1); e.preventDefault(); }
    if (e.key === "ArrowUp") { active = Math.max(active - 1, 0); e.preventDefault(); }
    if (e.key === "Enter" && shown[active]) { shown[active].run(); open = false; }
  }
</script>

<svelte:window onkeydown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "k") { open = !open; e.preventDefault(); } }} />

<dialog bind:this={dialog} onclose={() => { open = false; query = ""; active = 0; }} aria-label="Commands">
  <input bind:value={query} oninput={() => (active = 0)} onkeydown={key} placeholder="Type a command" aria-label="Command" role="combobox" aria-expanded="true" aria-controls="cmds" aria-activedescendant={shown[active]?.id} />
  <ul id="cmds" role="listbox">
    {#each shown as c, i (c.id)}
      <!-- the field handles the keys -->
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <li id={c.id} role="option" aria-selected={i === active} onclick={() => { c.run(); open = false; }} onmousemove={() => (active = i)}>{c.label}</li>
    {:else}
      <li class="none">Nothing matches</li>
    {/each}
  </ul>
</dialog>
```

Style: the dialog near the top (`margin-top: 15dvh`), 32 rem wide, the field large with no border, the selected row in the surface colour.

## Animated number

Counts to a new value so a change is noticed. Tabular figures keep the width steady.

```svelte
<script lang="ts">
  import { Tween } from "svelte/motion";
  import { cubicOut } from "svelte/easing";
  let { value, format = (n: number) => Math.round(n).toLocaleString() }: { value: number; format?: (n: number) => string } = $props();
  const reduce = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const shown = new Tween(0, { duration: reduce ? 0 : 400, easing: cubicOut });
  $effect(() => { shown.target = value; });
</script>

<span style="font-variant-numeric: tabular-nums">{format(shown.current)}</span>
```

## Skeleton while loading

The shape of what is coming, shimmering gently. Show it only after about 300 ms, so quick loads don't flash.

```svelte
<ul aria-busy="true" aria-label="Loading">
  {#each { length: 5 } as _}<li class="skeleton"></li>{/each}
</ul>

<style>
  .skeleton { height: 3rem; margin-block: 0.5rem; border-radius: var(--radius); background: linear-gradient(90deg, var(--surface) 25%, var(--line) 50%, var(--surface) 75%) 0 0 / 200% 100%; animation: shimmer 1.4s linear infinite; }
  @keyframes shimmer { to { background-position: -200% 0; } }
  @media (prefers-reduced-motion: reduce) { .skeleton { animation: none; } }
</style>
```

## Segmented control

Two to five options of one choice. Radio inputs give keyboard arrows for free.

```svelte
<script lang="ts">
  let { options, value = $bindable(), label }: { options: string[]; value: string; label: string } = $props();
</script>

<div class="segmented" role="radiogroup" aria-label={label}>
  {#each options as option}
    <label><input type="radio" bind:group={value} value={option} />{option}</label>
  {/each}
</div>

<style>
  .segmented { display: inline-flex; padding: 0.25rem; border-radius: var(--radius); background: var(--surface); }
  label { position: relative; padding: 0.5rem 0.875rem; min-height: 2.75rem; display: grid; place-items: center; border-radius: calc(var(--radius) - 0.25rem); color: var(--muted); cursor: pointer; }
  input { position: absolute; opacity: 0; inset: 0; }
  label:has(input:checked) { background: var(--bg); color: var(--text); box-shadow: 0 1px 2px rgb(0 0 0 / 0.08); }
  label:has(input:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; }
</style>
```

## Content entering

A list item arriving or leaving, so a change is seen. Svelte's transitions do not check `prefers-reduced-motion` themselves: pass `duration: 0` when it asks for less motion.

```svelte
<script lang="ts">
  import { fly, fade } from "svelte/transition";
  import { flip } from "svelte/animate";
</script>

{#each items as item (item.id)}
  <li in:fly={{ y: 8, duration: 200 }} out:fade={{ duration: 150 }} animate:flip={{ duration: 200 }}>{item.title}</li>
{/each}
```
