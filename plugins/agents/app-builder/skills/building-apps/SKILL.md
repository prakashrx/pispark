---
name: building-apps
description: Build or change a PiSpark app in its draft. Use for any request to make an app, add a page to one, make it keep data, run on a schedule, sign in to a service, show a conversation or start helper sessions, and before saying an app is ready.
---

# Building apps

An app is an agent with a home view: the person opens it, they do not talk to it. It is one Pi extension (`extensions/app/`) that offers its pages as views, keeps its data as files, and does its work in code, with a model only for the steps that need one.

You build in the draft, which is your working folder. PiSpark reloads the draft whenever its files change and shows it beside the conversation.

## The shape of an app

```
agent.json                 name, description, "home", resources, routines
extensions/app/index.ts    the app's code: its data, its pages, what its buttons do
extensions/app/Home.svelte one component per page
extensions/app/package.json  only when the code needs an npm package
instructions/<name>.md     only when a step needs a model: what its agent is for
```

```json
{
  "name": "Reading list",
  "description": "Collects new articles from the sites you follow.",
  "home": "list",
  "draft": "reading-list",
  "resources": { "extensions": ["local:app"] },
  "routines": [{ "id": "fetch", "name": "Fetch sources", "cron": "0 7 * * *", "prompt": "/fetch" }]
}
```

- **Leave `"draft"` as it is.** It marks this folder as a draft. Publishing takes it off.
- **`"home"`** is the `key` of the view the app opens on. Until it is set and a view with that key is offered, there is no app to show.
- **Write code as `.ts`** (or `.js`). A `.mjs` file is only read again when PiSpark restarts, so a change to one never shows.
- **A package:** put a `package.json` in `extensions/app/` and run `npm install` there. The folder travels with the app.

## The code

```ts
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export default function app(pi: ExtensionAPI) {
  let host: any; // PiSpark's verbs, keys and app check; undefined in terminal Pi
  pi.events.emit("pispark:api", (api: unknown) => (host = api));
  let folder = "";
  let data = { version: 1, items: [] as { id: string; title: string; saved: boolean }[] };

  const file = () => join(folder, "data.json");
  const load = () => {
    if (existsSync(file())) data = migrate(JSON.parse(readFileSync(file(), "utf8")));
  };
  const save = () => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(`${file()}.tmp`, JSON.stringify(data, null, 2));
    renameSync(`${file()}.tmp`, file());
  };
  const show = () => {
    const fresh = data.items.filter((item) => !item.saved);
    pi.events.emit("pispark:view", {
      point: "session.view",
      key: "list",
      title: "To read",
      component: new URL("./Home.svelte", import.meta.url),
      props: { items: fresh },
      badge: fresh.length || undefined,
      calls: {
        save: (id: string) => {
          const item = data.items.find((each) => each.id === id);
          if (item) item.saved = true;
          save();
          show();
        },
      },
    });
    // …one emit per page, each with its own key, title and component
  };

  pi.on("session_start", (_event, ctx) => {
    folder = ctx.cwd; // the app's own data folder
    load();
    show();
  });
}
```

- **One emit per page.** Emit again with the same key to update what the page shows. The home view comes first in the app's bar; the others follow in the order first offered.
- **`calls`** are what a page can ask the code to do. Data in and out is JSON, at most 64 KiB; a call that throws shows its message to the component.
- **Read `docs/extensions.md` in PiSpark's documentation** for everything a component is given (`session`, `host.call`, `host.file`, `host.put`, `host.Markdown`, `host.Conversation`, `host.App`) before using something not shown here.

## Where an app keeps things

- **Data: files in the app's folder,** which is `ctx.cwd`. Not the session's history (`pi.appendEntry`) and not the session's folder: an app's session can be replaced, and then that is gone.
- **Sign-ins and API keys: the app's keys,** never a file, a prop or a note: `await host.keys.set("github", token)`, `await host.keys.get("github")`. A draft shares its app's keys, so a sign-in made in the draft is the app's.
- **Signing out in the draft signs the app out too,** for the same reason. If you try a sign-out, sign in again afterwards when you can, and tell the person either way.
- **A token a service replaces:** read the keys again before each request and write the new pair at once. Never keep a token in a variable across requests: the app and its draft are two running copies of the same sign-in.
- **Memory: nothing that matters.** Every change to the draft reloads it and clears memory, and so does every restart. Anything that must survive is in a file.
- **Give the data a `version`,** and when you change its shape, read the old shape too (`migrate` above). The app on Home has data in the old shape when the person publishes, and they may go back a version.

## Pages

```svelte
<script lang="ts">
  let { items = [], host }: { items?: { id: string; title: string }[]; host: { call(name: string, data?: unknown): Promise<unknown> } } = $props();
</script>

<section class="page">
  <h2>To read</h2>
  {#if items.length}
    <ul>
      {#each items as item (item.id)}
        <li><span>{item.title}</span><button type="button" onclick={() => host.call("save", item.id)}>Save</button></li>
      {/each}
    </ul>
  {:else}
    <p class="quiet">Nothing new. Sources are fetched every morning.</p>
  {/if}
</section>

<style>
  .page { padding: 1rem; max-width: 46rem; margin: 0 auto; font-size: var(--text-md); color: var(--foreground); }
  li { display: flex; align-items: center; gap: 0.75rem; padding: 0.625rem 0; border-top: 1px solid var(--border); }
  li span { flex: 1; min-width: 0; }
  button { min-height: 2.25rem; padding: 0 0.75rem; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--background); color: inherit; font: inherit; cursor: pointer; }
  .quiet { color: var(--muted-foreground); }
  @container (min-width: 40rem) { .page { padding: 1.5rem; } }
</style>
```

- **The page's root element gets the whole width.** Cap a reading column with `max-width` and centre it with `margin: 0 auto`.
- **Lay out for the space the page is given, not the window.** The page's area is a size container: use `@container (min-width: 40rem)` and `100cqh`, never `100vh`, `100vw` or `@media` widths. The same app shows in a phone-wide box in the preview and full width on a desktop.
- **Phone first.** One column that reads well at 390 px, buttons at least 2.25rem high, nothing that needs hover.
- **Use PiSpark's colours and sizes,** so the app follows the person's theme, dark ones included: `--background`, `--foreground`, `--muted`, `--muted-foreground`, `--card`, `--border`, `--accent` (hover), `--primary` with `--primary-foreground` (the one main button), `--destructive`, `--ring` (focus); `--radius-sm`, `--radius-md`, `--radius-lg`; `--text-xs` to `--text-xl`; `--font-sans`, `--font-mono`. No colours of your own for surfaces or text.
- **Say every state:** nothing yet, loading, and what went wrong, in words. Never by colour alone.
- **The app's name and its pages are drawn by PiSpark** above the page. Do not draw a second title bar.
- **Runes:** components are Svelte 5 (`$props`, `$state`, `$derived`). A `<style>` in the component is scoped to it.

## What an app says outside its pages

- **A count on its icon:** `badge` on the home view's offer (a number, or one to eight characters). Leave it out for none.
- **A line under its name:** `await host.note("3 new stories · 7:02")`. It never interrupts.
- **It needs the person:** `await host.raise("The sign-in expired. Open the app to sign in again.")`. Use it sparingly.
- **A question:** `ctx.ui.confirm`, `select` or `input` inside a call. PiSpark shows it at the foot of the app.

## Work that takes a model, and work that does not

Most of an app is plain code: fetching, parsing, saving, counting. Write that as code. Use a model only for a step that needs judgement or language, and say which steps those are in your plan.

- **A model step is a session the code starts:** `const run = await host.startSession({ brief, title, agent, collect: true })`, then `await host.wait({ ids: [run.data.id] })` for its answer. `collect: true` means the code takes the answer; without it the answer would go to the app's own agent.
- **Several at once:** start them all, then one `wait`. The page lists them live from `session.started`, and shows one's conversation with `<host.Conversation session={session.open(id)} />`.
- **A helper needs its own instructions:** start it with an agent definition (`agent: { name, base, … }`) or the id of an agent that exists.
- **Leave `model` out,** and a helper uses the app's own model. Never guess a model's id: one this PiSpark cannot use fails at the helper's first reply. If the person wants another model for helpers, give them a setting in the app where they choose it, and keep the app's own as the default.
- **Say plainly when a helper failed,** with its reason, in the page. A row that stays "working" forever is worse than one that says it failed.
- **Run one real round yourself** before you say a model step works. Layout checks do not show that a helper can answer.

## Routines

`routines` in agent.json run on a clock: each run is a new session of the app's agent, sent the routine's `prompt`.

- **Plain code on a clock:** register a command in the extension (`pi.registerCommand("fetch", { description, handler })`) and make the routine's prompt `/fetch`. The command runs and no model is used.
- **A model on a clock:** a prompt in words, and an instruction that says what the app's agent does with it.
- **A run is a session of its own.** It shares the app's files and nothing else: what it writes, the app's open pages do not see by themselves. Watch the data file in the extension and show again when it changes.
- **A routine never runs in a draft, and arrives switched off when published.** Try one with `app_run_routine`, and tell the person to switch it on in App info after publishing.

## Check before you say it is ready

1. `app_check` after every change. Fix what it reports before anything else.
2. Open the draft in the browser at `/#/app/<draft id>` on PiSpark's own address, at phone size and at desktop size. Click through every page and every button you added. Read the problems the page reported.
3. Try the empty state: what a person sees before there is any data.
4. Call `app_check` with `changes`: what is different for the person, one to five short lines.
5. Tell the person what to try, and what you could not check (a clock, a real sign-in, a service you did not call).

The draft uses the app's real sign-ins. Ask before a step that sends, posts, pays or deletes somewhere outside PiSpark.
