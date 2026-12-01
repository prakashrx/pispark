# PiSpark's look

Use this only when the person asks for it: an app that looks like PiSpark itself, or that follows the theme they chose in PiSpark. By default an app has a look of its own.

## The theme's colours

PiSpark's theme is in CSS custom properties that every component can read. They change with the person's theme, light and dark included, so an app built on them follows it without more work.

| Role | Property |
| --- | --- |
| Page background, text | `--background`, `--foreground` |
| A quieter surface, its text | `--muted`, `--muted-foreground` |
| A card | `--card` |
| Lines | `--border`; a field's edge `--input` |
| Hover | `--accent` |
| The one main button | `--primary` with `--primary-foreground`; its hover `--interactive-hover` |
| Something destroyed or wrong | `--destructive` |
| Focus | `--ring` |

## Shapes and type

- Corners: `--radius-sm`, `--radius-md`, `--radius-lg`, `--radius-full`.
- Text sizes: `--text-xs`, `--text-sm`, `--text-md`, `--text-base`, `--text-lg`, `--text-xl`.
- Faces: `--font-sans`, `--font-mono`.
- A popover's shadow: `--shadow-popover`; a light one `--shadow-sm`.

## How PiSpark itself looks

- Quiet: white or near-white space, thin borders, no gradients, one primary button per screen.
- Text at `--text-md`, headings at `--text-lg` to `--text-xl`, weight 600.
- Buttons 2.25 rem high, `--radius-md`, a 1 px `--border`, `--background` fill; the primary one `--primary`.
- Lists as rows separated by `--border` lines, not cards.

## A header like PiSpark's bar

PiSpark no longer draws a bar above an app. An app that wants one draws it:

```svelte
<header class="bar">
  <span class="name">{name}</span>
  <nav aria-label="Pages">
    {#each session.views as view (view.key)}
      <button type="button" aria-current={view.key === session.shownView ? "page" : undefined} onclick={() => session.showView(view.key)}>{view.title}</button>
    {/each}
  </nav>
</header>

<style>
  .bar { display: flex; align-items: center; gap: 0.5rem; min-height: 3rem; padding: 0 0.75rem 0 3.25rem; border-bottom: 1px solid var(--border); }
  .name { font-weight: 600; }
  nav button { min-height: 2rem; padding: 0 0.75rem; border-radius: var(--radius-sm); color: var(--muted-foreground); font-size: var(--text-sm); }
  nav button[aria-current="page"] { background: var(--muted); color: var(--foreground); font-weight: 600; }
  @container (max-width: 40rem) {
    nav { position: sticky; bottom: 0; display: flex; border-top: 1px solid var(--border); background: var(--background); }
    nav button { flex: 1; min-height: 3rem; border-radius: 0; }
  }
</style>
```
