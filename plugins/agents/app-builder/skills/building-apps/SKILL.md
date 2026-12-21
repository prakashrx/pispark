---
name: building-apps
description: Build or change a PiSpark app in place. Use for any request to make an app, add a page to one, make it keep data, run on a schedule, sign in to a service, show a conversation or start helper sessions, and before saying an app is ready.
---

# Building apps

An app is an agent with a home view: the person opens it, they do not talk to it. It is one Pi extension (`extensions/app/`) that offers its pages as views, keeps its data as files, and does its work in code, with a model only for the steps that need one.

You build in the app's own folder, which is your working folder: what you change is the app the person uses, beside the conversation and on Apps. PiSpark loads your change when you call `app_check` and when your turn ends, not at every file you write. When your turn ends, the person can undo what it changed in one click: only the newest turn's change.

## The shape of an app

Four whole apps ship with PiSpark as examples, in `plugins/examples/apps/` beside its documentation: a photo read by the app's model (`receipts`), helper sessions shown live (`research-desk`), a routine with no model turn (`daily-brief`), and the person and the agent changing the same thing (`board`). Read the closest one before you start.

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
import { extension } from "@pispark/extension";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// `pi` is Pi's own; `pispark` is what PiSpark gives the app: pages, sessions, keys, log, signal.
export default extension((pi, pispark) => {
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
    pispark.ui.place("session.view", {
      key: "list",
      title: "To read",
      component: new URL("./Home.svelte", import.meta.url),
      props: { items: fresh },
      badge: fresh.length,
      calls: {
        save: (id) => {
          const item = data.items.find((each) => each.id === id);
          if (item) item.saved = true;
          save();
          show();
        },
      },
    });
    // …one place per page, each with its own key, title and component
  };

  pi.on("session_start", (_event, ctx) => {
    folder = ctx.cwd; // the app's own data folder
    load();
    show();
  });
});
```

```svelte
<script lang="ts">
  import type { Host } from "@pispark/extension";

  let { items, host }: { items: { id: string; title: string }[]; host: Host } = $props();
</script>
```

- **Everything from PiSpark is `pispark`,** typed: never by hand on Pi's event bus. Failures throw with what went wrong in words.
- **One `ui.place` per page.** Place again with the same key to change what the page shows; what `ui.place` returns can also `update` it and `remove` it. The home view comes first in the app's bar; the others follow in the order first offered.
- **`calls`** are what a page can ask the code to do. Data in and out is JSON, at most 64 KiB; a call that throws shows its message to the component.
- **Read `docs/extensions.md` in PiSpark's documentation** for everything a component is given (`session`, `host.call`, `host.file`, `host.put`, `host.Markdown`, `host.Conversation`, `host.App`) before using something not shown here.
- **PiSpark's own parts follow PiSpark's light or dark theme.** `host.Markdown` and `host.Conversation` draw in PiSpark's colours, so an app that shows them needs a palette for each: set `color-scheme: inherit` at its root and write its colours as `light-dark(light, dark)`. That follows PiSpark's theme in PiSpark and the system's in a plain browser. A one-palette app shows light text on its light page in dark mode.

## Where an app keeps things

- **Data: files in the app's folder,** which is `ctx.cwd`. Not the session's history (`pi.appendEntry`) and not the session's folder: an app's session can be replaced, and then that is gone.
- **An API key the person gives: a secret setting,** not a sign-in screen. Register a Pi flag (`pi.registerFlag("weather-key", { type: "string" })`), read it with `pi.getFlag("weather-key")` before each request, and declare it in the extension's `package.json` under `pispark.settings` with `"type": "secret"` and `"required": true` (see `docs/extensions.md`, Settings). The person picks or pastes the key on the app agent's page, or PiSpark asks for it right in the conversation when the app first needs it; the key is kept in their Secrets and never reaches the conversation. Options the person sets once (units, a feed's address) are settings too.
- **Sign-ins: the app's keys,** never a file, a prop or a note: what a sign-in flow gives the app (an OAuth token it renews) goes in `pispark.keys.set("github", token)` and `pispark.keys.get("github")`. They are real while you build: trying a sign-out signs the person out. Sign in again afterwards when you can, and tell them either way.
- **A secret pasted into the conversation is not used.** Tell the person to replace it (revoke it with the service), since it is now in the conversation's history; the new one goes in the setting, where PiSpark asks for it without it entering the conversation.
- **A token a service replaces:** read the keys again before each request and write the new pair at once. Never keep a token in a variable across requests: a routine's run and the app are two running copies of the same sign-in.
- **Memory: nothing that matters.** Every change you apply reloads the app and clears memory, and so does every restart. Anything that must survive is in a file.
- **What the person told you is not code.** A name, a city, a folder or anything else from this conversation goes in a setting the app shows or learns, never written into its code.
- **Stop everything at `session_shutdown`:** timers, polling loops, watchers, requests under way. A reload or a change closes the old copy's session, and after that its `pi` and `pispark` must not be used: a call from a loop that ends after shutdown fails. Pass `pispark.signal` to every `fetch` and long poll (it aborts when the copy closes), set a `closed` flag at shutdown, and check it before anything that runs after an `await` or on a timer calls `show()`.
- **Say what background work did, in the app's log:** `pispark.log("info", "Fetched 12 stories")`, `pispark.log("error", "The feed did not answer", { status })`. It shows in App info, and `app_status` reads it. Never a key or a token.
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

There is no house style: each app has a look of its own. **Read the `app-design` skill before you choose it**, and follow it: pick a look that suits the app, write its style sheet, design every state and check it at phone and desktop size. Say the look in one line in your plan, before you build.

What is particular to an app:

- **Fonts and images ship with the app:** an imported `.woff2` with `@font-face`, or system fonts; images and icons in the extension's folder or inline SVG. Nothing loads from the internet.
- **Global CSS imports are not supported:** put the look's custom properties on the app's root element.
- **Lay out with `@container`**, as Pages says; a dialog or a sheet that opens over the whole window is the exception.

**When the person asks for PiSpark's look** ("make it look like PiSpark", "match my theme", "use the app's own colours"), read `references/pispark-look.md` and use it. Only then: by default an app looks like itself.

## Its icon

Every app has one: it is how the person finds the app on Apps, in the phone app and beside everything the app says. Make it when you make the app, in the app's look, and change it when the person asks ("make the icon blue").

- **One file, beside `agent.json`:** `icon.svg` (a square `viewBox`, such as `0 0 512 512`), or `icon.png` at 512 × 512. At most 256 KB. PiSpark finds it by its name; nothing else to set.
- **Square art, background to the edge.** PiSpark rounds the corners, as a phone does: never draw your own rounded tile or a border.
- **One bold symbol in the middle 70%,** no words, no thin lines: it must read at 20 px, where it marks a session in a list.
- **Its colours are the app's own.** A gradient or one strong colour behind a white or dark symbol.
- **It stands apart from the person's other apps.** Before you draw it, read the colours their icons already use: they sit beside this app's folder (`grep -o '#[0-9a-fA-F]\{6\}' ../*/icon.svg`). Pick a colour none of them is close to. Vivid colours and rich gradients read well on a dark phone screen; muted greys and sages look alike.
- **Check it** before you say it's done: the file exists at that path, it is square, it is under the size, and its main colour is not close to another app's.

## What an app says outside its pages

- **Something new:** `await pispark.note("3 new stories · 7:02")`. It is the line under its name and a line in Now, and its icon counts the notes the person hasn't seen yet. It notifies the person when they want an app's news (they can mute your app), so note when there is news, not on every refresh.
- **A conversation for the person:** `const id = await pispark.sessions.startForPerson({ brief, title })` starts one of their own, as New session does ("Ask about this story"): listed with their sessions under the app's mark, in the person's newest folder (not the app's data) unless you give `folder`, and it never answers the app. In a page, `host.openSession(id)` takes them there.
- **It needs the person:** `await pispark.raise("The sign-in expired. Open the app to sign in again.")`. Use it sparingly.
- **A question:** `ctx.ui.confirm`, `select` or `input` inside a call. PiSpark shows it over the app's foot, in its own look, while it is open.

## Work that takes a model, and work that does not

Most of an app is plain code: fetching, parsing, saving, counting. Write that as code. Use a model only for a step that needs judgement or language, and say which steps those are in your plan. Understanding what a person wrote in their own words is such a step: never a pattern that guesses dates or commands from free text.

- **A model step is a session the code starts:** `const run = await pispark.sessions.start({ brief, title, agent })`, then `const { answers } = await run.wait()` for its answer (`answers[run.id]`). The code takes the answer; it never goes to the app's own agent.
- **Several at once:** start them all, then one `pispark.wait([a, b])`. The page lists them live from `session.started`, and shows one's conversation with `<host.Conversation session={session.open(id)} />`.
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

- **Ask to stay awake** when the connection must outlive the person looking: `pispark.self.keepAwake("app", reason, told)`, where `"app"` is the extension's folder name. The person is asked once: in this conversation, with its routines, when your turn ends (and at the app's foot if it asks while they use it); until they allow it, the app unloads a while after nobody looks at it. It returns how it stands now (`asked`, or `held` when already allowed), and `told(state)` hears their answer (`held` or `denied`): show what it last said, never ask again in a loop.
- **One connection.** Start it once, and claim the slot before the first `await`, so a second start finds it taken.
- **Retry, never give up for good.** A failed connection waits and tries again, and says on the page what is wrong in words.
- **Wait longer after each failure.** Work on a timer that fails (a session it starts, a request) waits before trying again: a minute, doubling to an hour, reset by a success. Never try again on every tick: a model out of quota for a night would otherwise start a session every few seconds until morning.
- **Stop it with the copy:** pass `pispark.signal` to the poll, and stop at `session_shutdown` with everything else that runs on its own (see above). A reload, a change and a restart each close the old copy.
- **When something is wrong, look first:** `app_status` says whether the app loads, what keeps it awake, and the newest lines of its log.

1. `app_check` after every change. Fix what it reports before anything else. When it says the home view isn't there, read what the code reported (a view that doesn't compile is said there) and fix that: don't rename the view or `home` unless they really differ.
2. Open the app in the browser at `/#/app/<app id>` on PiSpark's own address, at phone size and at desktop size. Click through every page and every button you added. Read the problems the page reported.
3. Try the empty state: what a person sees before there is any data.
4. Tell the person what to try, and what you could not check (a clock, a real sign-in, a service you did not call).

The app's sign-ins and data are real while you build. Ask before a step that sends, posts, pays or deletes somewhere outside PiSpark.
