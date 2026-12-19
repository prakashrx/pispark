---
name: app-design
description: Give a web app, page or panel a look of its own that is polished, readable and works on a phone and a desktop. Use before choosing how something looks, when building or restyling any interface, and to check one before saying it is ready.
---

# App design

Good design here means three things: it has **one clear idea** of how it looks, it is **easy to use**, and it is **carried through** to every page and state. Most interfaces that look machine-made fail the first: safe grey defaults, everything the same size, a gradient for character. Decide the look first, then build.

## 1. Choose a look, then commit

Before any code, pick a direction that suits what the thing is and who uses it, and write it down as a short style sheet: a line on the feel, then the values.

- **Feel:** one line, such as "a calm, editorial reader" or "a loud, playful game score".
- **Colour:** a background, a surface, text, quieter text, a line colour and **one accent** (two at most). Add a colour for danger and one for success only if they are needed.
- **Type:** one face, or a display face for headings and a readable face for text. A scale with real steps between levels (for example 13, 15, 18, 24, 32, 48 px), not 14, 15, 16.
- **Shape:** one corner radius family (sharp, soft or round), borders or none, shadows or none. The same choices everywhere.
- **Space:** one scale on a 4 px base (4, 8, 12, 16, 24, 32, 48, 64).
- **Motion:** how things move, if at all.
- **Do / never:** two or three of each that keep it on course ("hairline dividers, never boxes", "the accent only on the one main action").

Put the values in CSS custom properties at the root and use only those. A change of look then changes one place. `references/styles.md` has worked examples to start from or to mix; ask the person when the brief leaves the feel open and it matters.

## 2. Principles professional designers use

Each comes from a well-known source; apply them as checks, not theory.

- **Hierarchy** (NN/g): one thing on each page is clearly the most important. Make it with size, weight and contrast of lightness first, colour last. If everything is bold, nothing is.
- **Grouping by space** (Gestalt proximity, NN/g): related things sit close, unrelated things further apart. Space separates better than boxes, lines or colour. Check groups still hold when columns stack on a phone.
- **Alignment and rhythm:** every element lines up with something. Spacing comes only from the scale; inside a group is tighter than between groups.
- **Restraint** (Nielsen: aesthetic and minimalist design): every element competes with the rest. Remove what does not help the person's task; hide rare actions behind a menu.
- **Readable text:** body 15–18 px, line height about 1.5, lines of 45–90 characters (Butterick, *Practical Typography*). Headings tighter.
- **Contrast** (WCAG 2.2 AA): text at least 4.5 : 1 against its background, large text (24 px, or about 19 px bold) 3 : 1. Control edges, icons that carry meaning and the focus ring 3 : 1.
- **Targets** (WCAG 2.2, Material): anything tapped is at least 44 px, 48 px where there is room, with space between neighbours. Big and near is easier to hit (Fitts's law).
- **Fewer choices** (Hick's law): one main action per screen; offer a few options well rather than all of them at once.
- **Familiar patterns** (Jakob's law): people expect things to work as elsewhere. A list scrolls, a sheet slides up, Escape closes, a back control goes back. Be original in the look, not in how controls behave.
- **Visible status** (Nielsen): every action answers. Under 0.1 s feels instant; up to 1 s keeps the flow; longer needs progress shown, and over about 10 s a way to cancel (NN/g response times).
- **Forgiving** (Nielsen: user control, error prevention): undo rather than "are you sure", unless something can't be undone. Errors say what happened and what to do, in plain words.
- **Recognition over recall** (Nielsen): show options, recent items and current values rather than making people remember them.
- **Not colour alone:** status and meaning also show as words, an icon or a shape.
- **Motion with a purpose** (Material): show what changed, where something came from or went. About 200–300 ms for most changes, up to 400–500 ms for large ones that cross the screen; leaving is faster than arriving; ease out on enter. Honour `prefers-reduced-motion` by removing movement, keeping fades.
- **Looks matter** (aesthetic-usability effect): people find a polished interface easier and forgive it more. Polish is in the details: consistent spacing, aligned edges, crisp icons, careful empty states.

## 3. Lay it out for every size

- **Phone first:** one column that reads well at 360–390 px wide, nothing that needs hover, main actions within thumb reach.
- **Then use the room:** on a wide screen add columns, a side list, larger type and more space; do not just stretch the phone layout. Cap reading width.
- **Lay out for the space you are given**, which may not be the window: prefer container queries (`@container`, `cqw`) when your component can be placed in a panel.
- **Fluid sizes** with `clamp()` for headings and page padding, so there are fewer jumps between breakpoints.
- **Safe areas:** `env(safe-area-inset-*)` at the screen's edges on phones.

## 4. Design every state

Each page has: nothing yet (say what will appear and how to start), loading (a skeleton in the shape of the content, not a lone spinner, for anything over about half a second), working, done, partial, and failed (what went wrong and what to do). Long text, many items and a single item all still look right.

## 5. Build it plainly

- Semantic elements first: `button`, `a`, `nav`, `main`, `ul`, `dialog`, `label`. They bring keyboard and screen reader support for free.
- Every control has a visible `:focus-visible` style in the look's own terms, and a name (visible text or `aria-label`).
- Icons as inline SVG at one stroke weight and size family. Fonts ship with the work or use system fonts.
- Light and dark: decide. A strong look may keep one; otherwise a palette for each with `prefers-color-scheme`.
- No framework or component library is needed. `references/patterns.md` has small Svelte and CSS versions of common pieces: a bottom sheet, toasts, a command menu, an animated number, skeletons, a segmented control.

## 6. Avoid what looks machine-made

- Purple-to-blue gradients, glowing borders and glass everywhere, as a substitute for an idea.
- Cards inside cards; every section in a box with a shadow.
- Grey text on grey, or text over a busy image without a scrim.
- Everything centred; everything the same size and weight.
- Emoji as icons (unless that is the look), a different icon style on each page.
- Several accent colours fighting; the accent on things that are not actions.
- Buttons that say "Submit" or "OK". Say what happens: "Save list", "Send".
- Placeholder text as the only label.

## 7. Check before you say it is ready

Look at it in a real browser at phone size (390 × 844) and desktop size (1440 × 900), in light and dark if both exist, and go through:

- [ ] The squint test: blur your eyes. Is the most important thing still the most visible?
- [ ] Spacing comes from the scale; edges line up.
- [ ] Every colour pair meets the contrast above.
- [ ] Tab through it: focus is always visible and in a sensible order; Escape closes what opened.
- [ ] Every target is at least 44 px on a phone.
- [ ] Empty, loading and error states are designed, with words.
- [ ] Nothing overflows or wraps badly at 360 px; nothing stretches thinly at 1440 px.
- [ ] It still matches the style sheet you wrote in step 1.

Fix what fails, then look again.
