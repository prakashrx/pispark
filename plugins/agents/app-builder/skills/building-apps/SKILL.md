---
name: building-apps
description: Build or change a PiSpark app in place. Use for any request to make an app, add a page to one, make it keep data, run on a schedule, sign in to a service, show a conversation or start helper sessions, and before saying an app is ready.
---

# Building apps

An app is an agent with a home view: the person opens it, they do not talk to it. It is one Pi extension (`extensions/app/`) that offers its pages as views, keeps its data as files, and does its work in code, with a model only for the steps that need one.

You build in the app's own folder, which is your working folder: what you change is the app the person uses, beside the conversation and on Apps. PiSpark loads your change when you call `app_check` and when your turn ends, not at every file you write. When your turn ends, the person can undo what it changed in one click: only the newest turn's change.

## The shape of an app

```
agent.json                 name, description, "home", resources, routines
icon.svg                   the app's icon (see Its icon)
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
  "resources": { "extensions": ["local:app"] },
  "routines": [{ "id": "fetch", "name": "Fetch sources", "cron": "0 7 * * *", "prompt": "/fetch" }]
}
```

- **`"home"`** is the `key` of the view the app opens on. Until it is set and a view with that key is offered, there is no app to show.
- **Write code as `.ts`** (or `.js`). A `.mjs` file is only read again when PiSpark restarts, so a change to one never shows.
- **A package:** put a `package.json` in `extensions/app/` and run `npm install` there. The folder travels with the app.
- **Small files, one job each.** Keep `index.ts` to wiring: loading and saving in one module, each outside service in its own, each page its own component. Change files with the edit tool, not with scripts that patch them.

## The code

```ts
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export default function app(pi: ExtensionAPI) {
  let host: any; // PiSpark's verbs, keys, log and signal; undefined in terminal Pi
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
- **An API key the person gives: a secret setting,** not a sign-in screen. Register a Pi flag (`pi.registerFlag("weather-key", { type: "string" })`), read it with `pi.getFlag("weather-key")` before each request, and declare it in the extension's `package.json` under `pispark.settings` with `"type": "secret"` and `"required": true` (see `docs/extensions.md`, Settings). The person picks or pastes the key on the app agent's page, or PiSpark asks for it right in the conversation when the app first needs it; the key is kept in their Secrets and never reaches the conversation. Options the person sets once (units, a feed's address) are settings too.
- **Sign-ins: the app's keys,** never a file, a prop or a note: what a sign-in flow gives the app (an OAuth token it renews) goes in `await host.keys.set("github", token)` and `await host.keys.get("github")`. They are real while you build: trying a sign-out signs the person out. Sign in again afterwards when you can, and tell them either way.
- **A secret pasted into the conversation is not used.** Tell the person to replace it (revoke it with the service), since it is now in the conversation's history; the new one goes in the setting, where PiSpark asks for it without it entering the conversation.
- **A token a service replaces:** read the keys again before each request and write the new pair at once. Never keep a token in a variable across requests: a routine's run and the app are two running copies of the same sign-in.
- **Memory: nothing that matters.** Every change you apply reloads the app and clears memory, and so does every restart. Anything that must survive is in a file.
- **What the person told you is not code.** A name, a city, a folder or anything else from this conversation goes in a setting the app shows or learns, never written into its code.
- **Stop everything at `session_shutdown`:** timers, polling loops, watchers, requests under way. A reload or a change closes the old copy's session, and after that its `pi` must not be used: an `emit` from a loop that ends after shutdown fails. Pass `host.signal` to every `fetch` and long poll (it aborts when the copy closes), set a `closed` flag at shutdown, and check it before anything that runs after an `await` or on a timer calls `show()`.
- **Say what background work did, in the app's log:** `host.log("info", "Fetched 12 stories")`, `host.log("error", "The feed did not answer", { status })`. It shows in App info, and `app_status` reads it. Never a key or a token.
- **Give the data a `version`,** and when you change its shape, read the old shape too (`migrate` above). The data stays when the person undoes a change, so older code may read a newer shape: keep what you do not know.
- **Try things on the real data, then put it back.** Anything you add to try a page or a call, take out again before you finish.

## Pages

An app has the whole screen and draws all of it: its name, its navigation, its colours and type. PiSpark draws nothing around it, except a small round control over the top-left corner where the sidebar is not beside the app, and a question your code asks, at the app's foot.

```svelte
<script lang="ts">
  let { items = [], host, session }: { items?: { id: string; title: string }[]; host: any; session: any } = $props();
</script>

<div class="app">
  <header>
    <p class="brand">Reading list</p>
    <nav aria-label="Pages">
      {#each session.views as view (view.key)}
        <button type="button" aria-current={view.key === session.shownView ? "page" : undefined} onclick={() => session.showView(view.key)}>
          {view.title}
        </button>
      {/each}
    </nav>
  </header>
  <main>
    {#if items.length}
      <ul>
        {#each items as item (item.id)}<li>
            {item.title} <button type="button" onclick={() => host.call("save", item.id)}>Save</button>
          </li>{/each}
      </ul>
    {:else}
      <p>Nothing new. Sources are fetched every morning.</p>
    {/if}
  </main>
</div>

<style>
  .app {
    min-height: 100cqh;
    container-type: inline-size;
  }
  header {
    padding-left: 3.25rem;
  } /* the corner is PiSpark's where its control shows */
  @container (min-width: 48rem) {
    /* … the wide layout … */
  }
</style>
```

- **The app draws its own name and navigation.** List its pages from `session.views` and go to one with `session.showView(key)`; `session.shownView` is the one showing. PiSpark keeps the address, so Back and a reload land on the same page. An app with one page needs no navigation.
- **Leave the corner clear.** Where the sidebar is not beside the app (a phone, a tablet, a hidden sidebar), PiSpark's control sits over the top-left corner: a small see-through dot (2rem, 2.5rem to tap) near the edge. Keep the first row's start clear of it: about 3.25rem.
- **The root element fills the area:** `min-height: 100cqh`. Its own background reaches every edge.
- **Lay out for the space the page is given, not the window.** The page's area is a size container: use `@container` and `cqh`/`cqw`, never `100vh`, `100vw` or `@media` widths. The same app shows in a phone-wide box in the preview and full width on a desktop.
- **Runes:** components are Svelte 5 (`$props`, `$state`, `$derived`). A `<style>` in the component is scoped to it; global CSS imports are not supported.

## How it looks

There is no house style. Choose a look that suits what the app is, and commit to it: a game can be loud and playful, a reader quiet and editorial, a dashboard dense and calm, a tool for a kitchen big and warm. Say the look in one line in your plan, before you build.

- **A clear idea, carried through.** Pick a palette of a few colours (a background, a surface, text, one or two accents), one or two typefaces, and one shape language (radius, borders or none, shadows or none), and use them everywhere. Put them in CSS custom properties at the root so they stay consistent.
- **Hierarchy first.** One thing on each page is clearly the most important. Size, weight and space do that work before colour does.
- **Type.** Use a type scale with real contrast between levels. A display face for headings and a readable face for text is often enough. Fonts must ship with the app: import a font file from the extension's folder (`@font-face` with an imported `.woff2`), or use system fonts. Nothing loads from the internet.
- **Space and rhythm.** Generous, consistent spacing from one scale. Align things to each other.
- **Motion with a purpose.** Short transitions that show what changed (an item arriving, a page changing). Honour `prefers-reduced-motion`.
- **Imagery and icons.** Inline SVG, CSS gradients and shapes, or image files shipped in the extension's folder. Emoji only when they suit the vibe.
- **Light and dark.** Decide. An app with its own strong look can keep it always; one that should follow the person can use `prefers-color-scheme` with a palette for each.
- **Readable, always.** Text against its background at least 4.5 : 1 (3 : 1 for large text). Every button and field has a visible focus. Touch targets at least 44 px. State is a shape or words, never colour alone.
- **Phone first.** One column that reads well at 390 px, nothing that needs hover. Then use the room on a desktop: columns, a sidebar of its own, larger type.
- **Every state is designed:** nothing yet, loading, working, done, and what went wrong, in words.

**When the person asks for PiSpark's look** ("make it look like PiSpark", "match my theme", "use the app's own colours"), read `references/pispark-look.md` and use it. Only then: by default an app looks like itself.

## Its icon

Every app has one: it is how the person finds the app on Apps, in the phone app and beside everything the app says. Make it when you make the app, in the app's look, and change it when the person asks ("make the icon blue").

- **One file, beside `agent.json`:** `icon.svg` (a square `viewBox`, such as `0 0 512 512`), or `icon.png` at 512 × 512. At most 256 KB. PiSpark finds it by its name; nothing else to set.
- **Square art, background to the edge.** PiSpark rounds the corners, as a phone does: never draw your own rounded tile or a border.
- **One bold symbol in the middle 70%,** no words, no thin lines: it must read at 20 px, where it marks a session in a list.
- **Its colours are the app's own.** A gradient or one strong colour behind a white or dark symbol.
- **Check it** before you say it's done: the file exists at that path, it is square, and it is under the size.

## What an app says outside its pages

- **Something new:** `await host.note("3 new stories · 7:02")`. It is the line under its name and a line in Now, and its icon counts the notes the person hasn't seen yet. It notifies the person when they want an app's news (they can mute your app), so note when there is news, not on every refresh.
- **A conversation for the person:** `await host.startSession({ brief, title, standalone: true })` starts one of their own, as New session does ("Ask about this story"): listed with their sessions under the app's mark, and it never answers the app. `host.openSession(run.data.id)` takes them there.
- **It needs the person:** `await host.raise("The sign-in expired. Open the app to sign in again.")`. Use it sparingly.
- **A question:** `ctx.ui.confirm`, `select` or `input` inside a call. PiSpark shows it over the app's foot, in its own look, while it is open.

## Work that takes a model, and work that does not

Most of an app is plain code: fetching, parsing, saving, counting. Write that as code. Use a model only for a step that needs judgement or language, and say which steps those are in your plan. Understanding what a person wrote in their own words is such a step: never a pattern that guesses dates or commands from free text.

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
- **A routine runs on its clock only once the person allows it.** When your turn ends, they are asked above the message box, once, for everything the app wants to do on its own; they can also switch it in App info. Never switch it on yourself. Try one with `app_run_routine` (it runs on the real data), and say that they will be asked.

## Apps that stay connected

An app that keeps a connection open (a chat bot's long poll, a watcher, a socket) works while its session is loaded.

- **Ask to stay awake** when the connection must outlive the person looking: `pi.events.emit("pispark:hold", { extension: "app", hold: true, reason, reply })`, where `extension` is the extension's folder name. The person is asked once: in this conversation, with its routines, when your turn ends (and at the app's foot if it asks while they use it); until they allow it, the app unloads a while after nobody looks at it. `reply` is called at once (`asked`, or `held` when already allowed) and again with their answer (`held` or `denied`): show what it last said, never ask again in a loop.
- **One connection.** Start it once, and claim the slot before the first `await`, so a second start finds it taken.
- **Retry, never give up for good.** A failed connection waits and tries again, and says on the page what is wrong in words.
- **Stop it with the copy:** pass `host.signal` to the poll, and stop at `session_shutdown` with everything else that runs on its own (see above). A reload, a change and a restart each close the old copy.
- **When something is wrong, look first:** `app_status` says whether the app loads, what keeps it awake, and the newest lines of its log.

1. `app_check` after every change. Fix what it reports before anything else.
2. Open the app in the browser at `/#/app/<app id>` on PiSpark's own address, at phone size and at desktop size. Click through every page and every button you added. Read the problems the page reported.
3. Try the empty state: what a person sees before there is any data.
4. Tell the person what to try, and what you could not check (a clock, a real sign-in, a service you did not call).

The app's sign-ins and data are real while you build. Ask before a step that sends, posts, pays or deletes somewhere outside PiSpark.
