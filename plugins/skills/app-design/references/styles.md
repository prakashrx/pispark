# Styles to start from

Worked examples of the style sheet in step 1. Every text and accent colour here meets 4.5 : 1 on its background; check again after changing one. Take one as it is, mix two, or use them to see what a complete style sheet looks like. Change the accent to suit the subject; keep the structure. Fonts named are suggestions: use a shipped file of that kind or the system stack given.

## Editorial

For reading, writing, notes, journals, long text.

- **Feel:** a calm printed page; the words are the design.
- **Colour:** background `#faf8f4`, text `#1c1b19`, quieter `#6b665e`, lines `#e6e1d8`, accent a deep ink `#7a2e1d`. Dark: `#161513`, `#ece8e1`, `#9a948a`, `#2b2925`, `#e0896f`.
- **Type:** a serif for headings (a transitional or old-style face; system `ui-serif, Georgia, serif`), a readable sans or the same serif for text. Body 18 px, line height 1.6, 65 characters a line. Headings large and light: 40–56 px, weight 500.
- **Shape:** almost no corners (2 px), no shadows, hairline dividers.
- **Space:** generous; 64 px or more between sections.
- **Motion:** fades only.
- **Do:** let one big heading lead each page; use the accent for links and the one main action. **Never:** boxes around text, more than one accent.

## Calm tool

For dashboards, admin, settings, everyday utilities.

- **Feel:** quiet, precise and dense without feeling crowded.
- **Colour:** background `#ffffff`, surface `#f6f7f9`, text `#111418`, quieter `#5d6470`, lines `#e4e7ec`, accent `#2f6fed`. Dark: `#0e1013`, `#16191e`, `#e8eaee`, `#8b93a1`, `#262a31`, `#6c9cff`.
- **Type:** one neo-grotesque sans (system `ui-sans-serif, system-ui, sans-serif`), tabular figures for numbers (`font-variant-numeric: tabular-nums`). Body 14–15 px; headings 18–24 px, weight 600.
- **Shape:** soft corners 6–8 px, 1 px lines, a light shadow only on things that float (menus, sheets).
- **Space:** compact; rows 40–44 px, 16–24 px between groups.
- **Motion:** quick (150–200 ms), no bounce.
- **Do:** flat rows separated by lines; numbers right-aligned. **Never:** a card per metric, colour as decoration.

## Bold and dark

For media, music, games, launches, anything that should feel like an event.

- **Feel:** a dark stage with one bright light.
- **Colour:** background `#0a0a0b`, surface `#151517`, text `#f5f5f4`, quieter `#a1a1a6`, lines `#26262a`, one vivid accent (`#c8ff3d`, `#ff5a36` or `#7c5cff`).
- **Type:** a condensed or wide display face, very large (56–96 px) and tight (`letter-spacing: -0.02em`, line height 1). Text in a plain sans at 16 px.
- **Shape:** either fully round pills or fully sharp corners; no in-between.
- **Space:** big contrast between huge type and small detail.
- **Motion:** confident: content rises in, 300–400 ms, ease out.
- **Do:** one accent used boldly on the main action and key numbers. **Never:** grey-on-grey low contrast, glows on everything.

## Warm and friendly

For home, family, food, habits, health, learning.

- **Feel:** soft, approachable and encouraging.
- **Colour:** background `#fff8f1`, surface `#ffffff`, text `#2a211b`, quieter `#7a6b60`, lines `#f0e3d6`, accent a warm `#c2410c`, a second gentle `#2e7d60` for success.
- **Type:** a rounded or humanist sans (system `ui-rounded, system-ui, sans-serif`). Body 16–17 px; headings 24–36 px, weight 700.
- **Shape:** round: 14–20 px corners, pill buttons, soft shadows.
- **Space:** comfortable; big tap targets (48 px+).
- **Motion:** gentle springs, small celebrations when something is done.
- **Do:** illustrate empty states; speak warmly. **Never:** dense tables, sharp corners.

## Playful

For games, kids, quizzes, toys, personal fun.

- **Feel:** bright, bouncy, a little loud.
- **Colour:** a saturated background (`#ffde4a` or `#7bdcff`), ink `#151515`, two or three flat brand colours that sit well together, thick outlines in ink.
- **Type:** a chunky display face for headings, a round sans for text. Big numbers.
- **Shape:** thick borders (2–3 px ink), hard offset shadows (`4px 4px 0 #151515`), tilted or stacked elements allowed.
- **Space:** loose; things can overlap a little on purpose.
- **Motion:** springy, quick and frequent; press states that squash.
- **Do:** make every tap answer with movement or sound. **Never:** thin grey type, subtle shadows.

## Technical

For developer tools, logs, terminals, data.

- **Feel:** a well-made instrument.
- **Colour:** background `#0d1117` or `#fbfbfa`, text high contrast, quieter mid grey, lines faint, accent a signal green (`#3fb950` on dark) or amber (`#9a6700` on light), red only for errors.
- **Type:** a monospace for data and code (system `ui-monospace, SFMono-Regular, Menlo, monospace`), a plain sans for interface text. 13–14 px.
- **Shape:** small corners (4 px), 1 px lines, no shadows.
- **Space:** dense, with strict alignment to a grid.
- **Motion:** almost none; instant feedback.
- **Do:** align columns; show exact values. **Never:** rounded bubbly controls, decorative colour.
