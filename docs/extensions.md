# Pi extensions in PiSpark

[VISION.md](../VISION.md) §2 and §7 are authoritative: extensions are ordinary Pi extensions, and web presentation is additive. PiSpark runs them unchanged. Whatever UI they use through Pi has a web counterpart where one exists; nothing PiSpark-specific is needed in the extension. What PiSpark adds on top, an extension takes from [`@pispark/extension`](#what-pispark-gives-an-extension-pisparkextension).

Small, complete examples of each thing below are in [`plugins/examples/`](../plugins/examples/README.md): extensions, and four whole apps.

## How it works

Each session is one Pi `AgentSession`. PiSpark binds Pi's **`rpc` mode** with its own `ExtensionUIContext` (`apps/server/src/core/extensions/extension-ui.ts`). That is the capability set Pi defines for clients that are not a terminal, so extensions keep using `ctx.hasUI` / `ctx.mode` as they already do. What extensions show is session state in the session's snapshot; the browser draws it.

Extensions style text with Pi's theme. PiSpark gives them a theme whose colors stand for a few PiSpark roles (accent, success, warning, danger, muted, subtle, border, selected), turns the terminal output into styled spans on the server, and the browser draws the spans with the current PiSpark theme's tokens (`core/extensions/styled-text.ts`, `StyledText.svelte`). Raw terminal colors an extension picks itself pass through as colors.

Pi's terminal components are just `render(width)` → lines, so PiSpark calls an extension's own renderers on the server, with no terminal, at 80 columns (`core/extensions/extension-render.ts`). The browser wraps narrower views. Components get the parts of a TUI that render-only components use (its size and `requestRender`). Extension UI updates reach the browser at most every 100 ms, so animated titles and spinners stay cheap.

## An extension's icon

A folder extension may have a square `icon.svg` or `icon.png` (at most 256 KB) beside its entry point, drawn to fill its tile, as an agent's icon is. Settings › Extensions shows it in place of the extension's initial (`ExtensionCatalogEntry.icon` is its version; `GET /api/extensions/<name>/icon` serves it, sandboxed like an agent's). PiSpark's own extensions all have one.

## Supported

| Pi API                                                                 | In PiSpark                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ctx.ui.select`, `confirm`, `input`, `editor`                          | A question card above the reply box, with one frame for every kind and one look for every question (Pi's questions do not say how much care they ask for, so PiSpark does not guess it from their words): it takes focus (a confirmation starts on the question, not on an answer; a list starts on its filter or first option), Escape or Skip skips, focus returns afterwards, a timeout shows a countdown, and a hint line names the keys. Confirmations answer to Y and N; lists scroll inside the card, filter from eight options up, answer to 1–9 and show `label — detail` as two lines; text is submitted with Enter, an editor with Ctrl+Enter. Honours Pi's `timeout` and `signal`. Cancelling or stopping the session dismisses open questions. Questions wait while no browser is watching; while one is open, the session says "Needs you" in its top bar and the session list. An answered or skipped question stays in the conversation where it was asked: the question, then the answer ("yes", "no", the option chosen, "answered", "skipped"). It is kept as data (`answered: { question, said, choice? }` on the notice), not as text; what a person typed is not kept. |
| `ctx.ui.notify`                                                        | A line in the conversation where it happened; warnings and errors are labelled and tinted. Once the session is open, notices (and each answered question and failing handler) are kept in the session's Pi session as `pispark:notice` custom entries, so they are still there after reopening or a restart and follow branches. Notices raised while a session opens are shown only for that session.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `ctx.ui.setStatus`                                                     | Not shown: terminal-style text stays out of PiSpark. The status line under the reply box holds components (`session.status`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `ctx.ui.setWidget` (lines or a component)                              | Not shown (terminal-style). Contribute a `session.input.above` or `session.input.below` component instead.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `ctx.ui.setEditorText`, `pasteToEditor`                                | Fills the reply box.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `ctx.ui.setWorkingMessage`, `setWorkingIndicator`, `setWorkingVisible` | The session's state beside its name in the top bar while it runs: the extension's message, its animation frames (none hides the mark; reduced motion shows the first frame), or nothing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `ctx.ui.setHiddenThinkingLabel`                                        | The label on collapsed thinking.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `ctx.ui.setTitle`                                                      | The browser tab title while the session is open (Pi's terminal window title).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `pi.setSessionName`                                                    | The session title (Pi's session name), in the sidebar and the top bar.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `ctx.ui.setHeader`                                                     | Not shown (terminal-style). Contribute a `session.header` component instead.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `ctx.ui.setFooter`                                                     | Not shown (terminal-style). Contribute a `session.status` component instead.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `ctx.ui.theme`                                                         | PiSpark's role theme (above).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Tool `renderCall` / `renderResult`, `registerToolRenderer`             | Shown inside the tool's card, collapsed view (`expanded: false`). Pi's built-in tools keep PiSpark's own cards.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `registerMessageRenderer`                                              | Custom messages render in the conversation; `display: false` messages stay hidden.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `registerEntryRenderer`                                                | Custom entries render among the messages, placed where they were appended.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `registerCommand`                                                      | An action of the session: listed under **Commands…** in the session's **⋯** menu in the top bar (`/name` and its description, filtered as you type), and typed as `/name` in the reply box. Choosing one from the menu sends `/name` exactly as typing it does, so it is available when a reply is. Prompt templates and skills are not listed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `resources_discover`                                                   | The skill and prompt paths an extension returns join its session, as in Pi. They are read when the session starts and again on every reload, so a skill written while the session runs is there after the next reload. On a name clash the agent's own skill or prompt wins. Theme paths are ignored: PiSpark draws with its own themes (`core/runtime/configuration.ts`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Handler errors                                                         | A notice; the session keeps working, as in Pi.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

## What PiSpark gives an extension: `@pispark/extension`

An extension that uses only Pi needs nothing from PiSpark. One that wants PiSpark's own things (its components in the workspace, sessions started from code, its agent's keys and log) imports one name and gets `pispark` beside Pi's `pi`:

```ts
import { extension } from "@pispark/extension";

export default extension((pi, pispark) => {
  pi.registerTool({ … }); // Pi, untouched
  pi.on("session_start", () => pispark.ui.place("session.status", { component: new URL("./Status.svelte", import.meta.url) }));
});
```

- **One way in.** `pi` is Pi's own object; `pispark` is everything PiSpark adds, typed (`apps/server/src/contract/extension.ts`). Nothing is said on Pi's event bus by hand: the one event between them is the handover of `pispark` when the extension loads (`HANDOVER`), which `extension()` does.
- **Only in PiSpark.** PiSpark puts its own copy (`apps/server/modules/@pispark/extension`) on Node's search path when it loads extensions (`core/runtime/pi-boundary.ts`), so an extension always runs against the PiSpark it is in; there is nothing to install. Terminal Pi does not resolve it, so an extension that imports it is for PiSpark.
- **Failures throw** with what went wrong in words. Where there is more for code, the error carries it as `data`: a start refused over its agent has `{ agents }`.
- **Load time and session time.** As in Pi, an extension says what it offers when it loads (tools, flags), and does session things (placing components, keeping awake) in the session, usually from `session_start`.

| Member | What it does |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `models.getAvailableOfType(kind, { signal? })` | Every model of a kind Pi has none of, from every provider the person is connected to with an API key whose models speak the OpenAI format (their own servers among them): `{ provider, providerName, id, name, voices? }`. Kinds are Hugging Face's task names: `automatic-speech-recognition`, `text-to-speech`, `feature-extraction` (embeddings), `text-ranking` (reranking). Chat, image and classifier (decision) models stay Pi's own (`ctx.modelRegistry`). Works while the extension loads, too. See [models of every kind](#models-of-every-kind). |
| `models.transcribe(model, audio, { signal? })` | Speech to text with one of those models: `audio` is `{ data, type }` (wav, webm, mp3, ogg or m4a, at most 25 MB). Resolves with `{ text }`; a refused key, no credit or a model the provider lacks throws, in words. |
| `models.speak(model, text, { voice?, signal? })` | Text to speech: resolves with the audio, `{ data, type }` (the type the provider sends, often `audio/mpeg`). `voice` is one of the model's `voices` where its provider names them; without it, the model's own. |
| `models.embed(model, texts, { signal? })` | Embeddings: `{ vectors }`, one per text, in order (1 to 2048 texts). |
| `models.rerank(model, query, documents, { signal? })` | Reranking: `{ scores }`, how well each document answers the query, in the documents' order; higher is better. |
| `settings.choices(setting, list)` | Fills in a `choice` setting declared without `options` (see [settings](#settings-keys-and-options-an-extension-needs)): called when the extension loads; `list({ signal })` returns `{ value, label, group? }` each time the setting is shown. |
| `ui.ask(title, { data?, signal? })` | Asks the person something [a component of your own](#a-question-your-own-component-draws) draws, where `ctx.ui` would draw a card. Resolves with the answer, or `undefined` when it was dismissed. |
| `ui.place(point, placement)` | Shows a component at a [point](#svelte-components-an-extensions-own-web-views) and returns it: `update(changes)`, `ask()` (a view asks to be shown) and `remove()`. Placing again at the same point and key changes what is there. A placement PiSpark refuses is a notice in the session, never a failure of the extension. |
| `sessions.start({ brief, title?, agent?, folder?, model?, keep?, data?, tellAgent? })` | Starts a session and resolves with it: `id` (`session-1`), `session` (its real id, for the component's [`session.open` and `host.openSession`](#the-sessions-it-started)), `look(find?)`, `wait({ seconds?, signal? })`, `send(text, { when?, data? })`, `stop()`. Its answer is the code's to take with `wait`; with `tellAgent: true` it goes to this session's agent instead, as if the agent had started it. |
| `sessions.startForPerson({ brief, title?, agent?, folder?, model? })` | A conversation of the person's own, as New session starts one ("Ask about this story"): listed with their sessions, it never answers back. `agent` is an agent's id; without `folder` it starts where New session would (the person's newest folder). The person isn't asked. Resolves with its id. |
| `sessions.get(id)`, `sessions.find(query, { folder?, agent? })` | One this session started (`session-1`), again after a reload; or another session by its link (`/#/s/<id>`), to look at or send to. `find` searches what was said in sessions. |
| `processes.start({ command, title?, folder?, stopAfterSeconds?, raiseOn?, tellAgent? })`, `processes.get(id)` | A command in the background: `look(find?)`, `wait({ until?, seconds?, signal? })`, `raiseOn(pattern)`, `stop()`. |
| `schedules.add({ prompt, cron? \| inMinutes? \| at?, run? })`, `schedules.get(id)` | A prompt later or repeatedly. The person is asked first; their no throws. |
| `wait(started, { for?, seconds?, signal? })` | Several at once: all, or the first (`for: "any"`). Resolves with `{ text, answers, raised, open }`: each answer by its id (`how`, `text`, `data`), what was raised, what is still open. |
| `raise(text, data?)`, `note(text, data?)` | To whoever started this work: a raise needs them until they answer (`raise("")` takes it back), a note leaves them a line. An app's note is its line on Home. |
| `self.info()`, `self.started()`, `self.reload()` | This session as it stands (its agent, who started it, …); what it started, one line each; a reload with its agent's current setup when the turn ends. |
| `self.keepAwake(extension, reason, told?)`, `self.letSleep(extension)` | Keeps the session loaded while no one watches, for live work of the extension's own (see [hold](session-runtime.md#hold)). Returns how it stands now; `told` hears the person's answer later. |
| `self.setResult(data)` | The data this session's answer carries up (JSON, at most 64 KiB); the last one counts. |
| `self.onArrival(listener)` | Hears what reaches the session before its agent does: an answer, a raise or a note from below, an ask or a tell from above. Return `{ skip: true }` to take it (the agent takes no turn), `{ send: text }` to give the agent other words, or nothing to let it through. |
| `keys.get/set/delete/names` | The agent's own keys: what its code must keep but never show, such as a sign-in's token. |
| `log(level, text, data?)` | A line in the agent's log, shown in App info. |
| `apps.status(agent)` | How an app stands, opened and brought up to date first. |
| `place` | Where this PiSpark is: `address` (as it reaches itself, on its own computer) and `home` (its data folder). |
| `signal` | Aborted when this copy of the session closes (a reload, a change, a restart): give it to polls and timers. |

An extension that writes its own section of the system prompt (in `before_agent_start`, `event.systemPromptOptions.sections.<name>`) keeps it the same while it can: a changed section is sent again, and stays in the conversation. `sectionSeen(ctx.sessionManager.getBranch(), name)`, also from `@pispark/extension`, gives the section as the model last saw it since the session last compacted, so the session can open again with the same one, as memory does.

## Svelte components: an extension's own web views

An extension shows its own Svelte component with `pispark.ui.place`, from its normal `index.ts`, and gives it the functions it may call. There is no manifest or second entry file.

```ts
import { extension } from "@pispark/extension";

export default extension((pi, pispark) => {
  let count = 0;
  const counter = pispark.ui.place("session.input.above", {
    component: new URL("./Counter.svelte", import.meta.url),
    props: { count },
    calls: {
      add: (by) => {
        count += Number(by);
        counter.update({ props: { count } });
        return count;
      },
    },
  });
});
```

```svelte
<script lang="ts">
  import type { Host } from "@pispark/extension";

  let { host, count }: { host: Host; count: number } = $props();
</script>

<button onclick={() => host.call("add", 1)}>Count {count}</button>
```

**One rule:** a contribution point is the name of something an extension can contribute to. Points are named for what they belong to, not for where a screen puts them: an item of a session's history (`item.*`) or the session itself (`session.*`). Components contributed to a point are drawn there instead of PiSpark's default, in the order they were contributed; with none, the default shows. Change one with `update` (or by placing again at the same point and key), and take it away with `remove`.

**One component shape:** every component gets `session` (the session it is part of, see [the session](#the-session-a-component-is-given)), `data` (what that point draws, when it has something), `host` and the props the extension sent, which can't be named `session`, `data` or `host`. `Session` and `Host` from `@pispark/extension` type them. `host.call(name, data)` runs a function its own contribution gave it and resolves with the result, or rejects with the extension's error. `host.file(path)` is the address of a file in the folder its contribution named, and `host.put(path, data)` writes one there when the contribution lets it. `host.Markdown` is the component PiSpark draws Markdown with, for an extension's own text: `<host.Markdown text={notes} />`. `host.Conversation` is PiSpark's own conversation and reply box, and `host.openSession(id)` goes to a session's own screen (see [a conversation in a component](#a-conversation-in-a-component)). A view also gets `host.bar`, which puts one of its elements in the bar of the panel or screen it is shown in, in place of the title, so its controls and PiSpark's (Back, Expand, Close) are one row: `<div use:host.bar>…</div>`.

| Point                                        | Where the workspace shows it                                                                                                                                                                                   | `data`                                                       | Pi's terminal equivalent                           |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | -------------------------------------------------- |
| `item.tool:<name>`                           | Each call of that tool (the component is the whole call: PiSpark draws no activity line, opened row, diff or pictures for it). With `activity`, the calls stay in the activity line and the component is a call's opened row. With `group`, calls one after another are one component | the call: args, status, progress, result with Pi's `details` | `renderResult`, `registerToolRenderer`             |
| `item.custom:<customType>`                   | Custom messages and entries of that type (entries are sent with their data)                                                                                                                                    | the message or entry, its data as `details`                  | `registerMessageRenderer`, `registerEntryRenderer` |
| `markdown.fence:<language>`                  | Each fenced block of that language in the session's Markdown (replies, reports, thinking), in place of the code; without one the block shows as highlighted code. Mermaid and math are drawn by PiSpark itself | `{language, code}`                                           | —                                                  |
| `session.title`                              | Small things beside the session's name in the top bar (chips) on wide screens; in Details' Session panel otherwise                                                                                             | —                                                            | —                                                  |
| `session.header`                             | Under the session's notices, in every view                                                                                                                                                                     | —                                                            | `setHeader`                                        |
| `session.status`                             | In the status line under the reply box, after the model                                                                                                                                                        | —                                                            | `setFooter`                                        |
| `session.details`                            | A panel in the session's Details, under the contribution's `title` (else its key), folded like PiSpark's own panels                                                                                            | —                                                            | —                                                  |
| `session.view`                               | A whole view of the session, shown beside the conversation (see [views](#views-of-a-session))                                                                                                                  | —                                                            | —                                                  |
| `session.input.above`, `session.input.below` | Above the reply box (in the shelf, after questions) and below it                                                                                                                                               | —                                                            | `setWidget` above or below the editor              |
| `session.input.actions`                      | Small actions beside Send (toggles, buttons)                                                                                                                                                                   | —                                                            | —                                                  |

Commands an extension registers with Pi are the session's actions (`registerCommand`, in the table above); they need nothing from PiSpark.

PiSpark owns each point's frame (chips and actions sit in a row, blocks around the reply box are spaced like widgets), and the extension owns what is inside. Thinking, answer text, summaries and notices are PiSpark's own, as they are Pi's in the terminal.

- **Placement:** `{ component, props?, calls?, lines?, files?, writable?, key?, title? }`, and for a view also `badge?`, `wide?` and `sheet?` (`Placement`), and for a tool also `activity?` or `group?`. `title` (1 to 40 characters) names the contribution where PiSpark shows a heading, such as a Details panel; a view must have one. `component` is a `file:` URL (a `URL` or its string) or absolute path of a `.svelte` file inside the extension's own folder. `key` tells several contributions to one point apart. New props for the same file update the mounted component in place.
- **Calls:** `calls[name](data, { signal })` runs in the extension, in the server. A component reaches only the functions its own placement gave it, never another extension's. Data and results are JSON of at most 64 KiB; a call is cancelled when the session closes (its `signal` aborts) and times out after 30 s; a session has at most 16 calls pending. A function that throws rejects the component's call with its message, and the session is unaffected.
- **Lines:** for what is live both ways, such as a moving picture or a pointer, `lines[name](line)` is a line that stays open. The component opens it with `const line = host.line(name, { heard(message), closed() })`; the extension returns `{ heard(message), closed() }` for its end. What either sends arrives in order: JSON, or, from the extension, bytes, which the component hears as an `ArrayBuffer`. A message from the component is at most 64 KiB. `line.waiting` is how many bytes have not left yet, so a stream of pictures can skip one on a slow connection. A line closes when either end closes it, the component goes, or the session closes; one that drops is not opened again for you. A session has at most 16. Use `calls` for anything that has an answer.
- **Files:** `files` is a folder (a `file:` URL or absolute path) the component may read from, for example the session's working folder or a data folder of the extension. `host.file("photos/1.jpg")` gives an address for an `<img>`, a `fetch` or a link; it reads the file as it is now. Only files inside that folder are served (at most 64 MiB each), as inert data: nothing in them runs. A placement that names no folder can read none.
- **Files from the component:** with `writable: true` beside `files`, the component may also write into that folder: `await host.put("photos/1.jpg", blob)` takes a `Blob` or `File`, bytes or text, and resolves with `{ size }`. This is how a photo, a recording or a document gets from the browser to the extension, where `host.call` carries only 64 KiB of JSON. It writes one whole file, new or in place of the one there, at most 100 MB; a cut upload leaves the old file. The path must stay inside the folder, in a folder that is there already (the extension makes the folders it wants). A refusal rejects with the reason. The extension is not told: the component says so with `host.call` when it is done, and the extension reads the file from the folder. Offer a folder as writable only when it is meant to be written to by whoever uses PiSpark, since a component runs as them.
- **Static files:** a component imports an image, font, sound, video or PDF of its extension (`import logo from "./logo.svg"`) and gets its address. The file must be inside the extension's folder and at most 8 MiB. JSON and text imports are bundled into the component. Global `.css` imports are not supported; a component's `<style>` is.
- **Lifetime:** placements belong to the session. A reload, a reopen or a restart starts empty, and the extension shows them again as it loads (see [keeping state](#keeping-state)).
- **Compiling:** the server compiles the file and what it imports (TypeScript, `.svelte`, `.svelte.ts` modules, npm packages from the extension's folder) with esbuild and Svelte's compiler, in runes mode. Each file compiles once per session and is served by content hash. Imports of `svelte` and its public subpaths resolve to the app's own instance (`contract/shared-svelte.ts`), so components mount inside PiSpark's tree and use its theme tokens (`var(--interactive-text)` and so on).
- **Failures:** a refused placement (a point this client doesn't draw, a file outside the extension) or a compile error is a notice in the session (with file and line). A component that throws while rendering is replaced by a short line; the rest of the session keeps working.

### The session a component is given

A session has one session object in the browser, and everything that draws the session is given it: PiSpark's own conversation and reply box, and every extension component. It is live: a component that reads it redraws when it changes.

| Member                                 | What it is                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                                   | The session's id                                                                                                                                                                                                                                                                                                                                   |
| `doc`                                  | The session's state, or `undefined` until it arrives: `status` (`idle`, `running`, `queued`, `cancelling`, `error`), `title`, `model`, `waiting` (an extension's question is open), `queued` (it waits for a turn), `queue`, `error`, and `extensions` (open questions in `dialogs`, statuses, widgets, notices, contributed views) and `commands` |
| `items`                                | The session's items, oldest first, including the message being written. Each has a stable `key`, a `role` (`user`, `assistant`, `toolResult`, `custom`, `summary`, `entry`) and `parts` (`text`, `thinking`, `toolCall`, `image`)                                                                                                                  |
| `more`, `loadEarlier()`                | Older items exist; read the next ones in                                                                                                                                                                                                                                                                                                           |
| `progress`                             | What running tools have reported so far, by call id                                                                                                                                                                                                                                                                                                |
| `connection`                           | `Live` while the session is followed                                                                                                                                                                                                                                                                                                               |
| `draft`, `setDraft(text)`              | The unsent reply, kept while other sessions are shown                                                                                                                                                                                                                                                                                              |
| `insert(text)`                         | Puts text into the reply where the cursor last was, over any selection, as pasting would (undo takes it back); at the end of the draft while the session isn't shown                                                                                                                                                                              |
| `send(text?)`                          | Sends the text (or the draft) to an idle session; resolves to whether it was accepted                                                                                                                                                                                                                                                              |
| `stop()`                               | Stops the run, or takes a waiting message off the queue                                                                                                                                                                                                                                                                                            |
| `answer(dialogId, value)`              | Answers an extension's question; `null` dismisses it                                                                                                                                                                                                                                                                                               |
| `error`                                | What went wrong with the last thing asked of the session                                                                                                                                                                                                                                                                                           |
| `views`, `shownView`, `showView(key?)` | The views offered of the session, the key of the one that shows with the conversation (none while the conversation shows alone), and opening one or, with no key, closing it                                                                                                                                                                       |
| `started`, `open(id)`                  | The sessions this one started, and one of them as a session object of its own (see [the sessions it started](#the-sessions-it-started))                                                                                                                                                                                                            |

The shapes are the ones the server sends (`apps/server/src/contract/protocol.ts`: `SessionDoc`, `Item`). `host.call`, `host.line`, `host.file` and `host.put` stay on `host`, because they reach only what the component's own placement gave it.

### The sessions it started

An extension that starts sessions (`pispark.sessions.start`, [above](#what-pispark-gives-an-extension-pisparkextension)) can show them from its component, without a function of its own for it. The component knows them by their real id: the `session` that `sessions.start` resolved with, which the extension passes on with the rest of its state.

- **`session.started`** is the sessions this session started that are listed, as rows, live: `id`, `title`, `status` and `ask`, where what each was asked stands (`ask.state` is `working`, `waiting`, `asked`, `answered`, `stopped` or `failed`; `ask.note` is its last note, `ask.question` what it raised). A session that answered and was not started with `keep: true` has been put away and is no longer in it.
- **`session.open(id)`** gives one of them as a session object like the component's own: `doc`, `items` as they stream, `connection`, `send`, `stop` and `answer`. It reaches the sessions this session started, and those they started in turn; for any other it throws.
- **Followed while it works and is drawn.** While something drawn reads an opened session, it is followed live as it works; once it is at rest it is read once and holds no connection, until it does something again or the component tells it something. When nothing reads it, it is let go. There is nothing to close, and calling `open` in a `$derived` or in the markup is fine.
- **Many at once.** Every session the page follows comes on the page's one connection, so a component can follow many: up to 16 on a page, the session on screen first; past that the others wait their turn. `session.started` shows every one's state meanwhile, so draw the list from the rows and open a session for what the row does not hold.
- **Not a boundary.** A component runs as the person using PiSpark, who can open any of their sessions. The limit keeps a component to its own work; it does not protect one session from another's extension.

### A conversation in a component

A component can show a real PiSpark conversation, with its reply box, anywhere in what it draws. It is the same conversation a session's screen shows, not a second one: Markdown, tool rows, thinking, diffs, pictures, questions, attachments, editing a message and commands all come with it, and so does whatever the conversation gains later.

- **`<host.Conversation />`** shows the component's own session. **`<host.Conversation session={session.open(id)} />`** shows a session it started.
- **What it is:** the session's notices, the conversation, a waiting question and the reply box (or the read-only note). There is no top bar, session name, Details or status line: the component draws its own heading, and `host.openSession` reaches the rest.
- **The component owns the box.** The conversation fills the height it is given and scrolls inside it, so give its box a height. A view's area is a size container: `height: 100cqh` is its full height. It lays itself out for its own width, not the window's, so a narrow column reads like a phone. The component cannot restyle the inside.
- **`reply={false}`** shows the conversation with no reply box.
- **One message box on screen.** Of the conversations on screen, one has the reply box: a session screen's own first, then the first placed conversation that asks. Any other says **Open to reply**, which opens that session. To let a person reply to one of several, show one at a time.
- **Followed live.** The conversation that has the reply box is followed like a session on screen, at rest too, so a message goes at once and its reply shows. One without the reply box is followed [as any opened session is](#the-sessions-it-started): while it works.
- **`host.openSession(id)`** goes to the full screen of the component's own session (with no `id`) or of one it started. From a session an [app](agents.md#app-agents) started, the way back there is the app, on the page it was on.

```svelte
<div class="steps">…the component's own list of the sessions it started…</div>
<div class="side">
  <button onclick={() => host.openSession(step.id)}>Open</button>
  <host.Conversation session={session.open(step.id)} />
</div>
```

```svelte
{#each session.started as row (row.id)}
  {@const worker = session.open(row.id)}
  <li>{row.title}: {row.ask?.state} <button onclick={() => worker.stop()}>Stop</button></li>
{/each}
```

### An app in a component

A component can show an [app](agents.md#app-agents) anywhere in what it draws: the app as it shows at its own address, not a picture of it.

- **`<host.App agent="feed" />`** shows the app whose agent has that id: the page it shows, which it draws whole (its own name and navigation included), and a question its code asks, at the foot. It is the app's own session, the one its icon opens, so what is done there is done in the app.
- **The component owns the box.** The app fills the box it is given, so give the box a size. It lays out for the box, not the window, as it does on a screen of its own. An app that sizes itself from the window instead of its own area looks wrong here; a view's area is a size container for that reason.
- **Its pages change in the box.** A placed app has no address of its own, so the page it is on is kept by the part, and the screen around it stays where it is.
- **Followed live,** like a session on screen, on the page's one connection. When the app's files change it [reloads by itself](agents.md#app-agents) and the box shows the change.
- **`onstage={(stage, problem) => …}`** tells the component how the app stands, whenever that changes: `open` (it shows a page), `opening`, `failed` (it did not open; `problem` says why when that can be said, as the file of the extension that did not load and the loader's words) or `none` (it is no app). The box says the same itself; this is for what the component shows around it.
- **Any app:** this is how something that builds an app shows it beside the conversation it is built in. A component runs as the person using PiSpark, who can open any of their apps; nothing is claimed as a boundary.

```svelte
<div class="preview" style:width={phone ? "390px" : "100%"}>
  <host.App agent={app} />
</div>
```

### Views of a session

A session can be looked at in more than one way. The conversation, with the reply box, is PiSpark's own view and is always there. An extension offers another at `session.view`:

```ts
pispark.ui.place("session.view", {
  key: "board",
  title: "Board",
  component: new URL("./Board.svelte", import.meta.url),
});
```

An offer does not take the session over. The person opens a view when they want it:

| Rule               | Behaviour                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Offer              | `key` and `title` are required: the key is a short name, the title is plain text of 1 to 40 characters. Placing again with the same key, or `update`, changes the offer in place; `remove` takes it away. A session has at most 6 offers. A refused offer is a notice.                                                                                                                                                                                                          |
| Where it shows     | In the session's views split, beside the conversation, with a tab for each view the session offers. The conversation and the reply box stay where they are. The split can be widened to the full width, and closed. Where two columns don't fit (a phone, an upright tablet) the views take the whole width, with their tabs under the session's bar; a view offered with `sheet: true` rises as a sheet over the conversation instead, and a swipe down or Close puts it away. |
| Room               | A column (360 to 480 px) unless the offer says `wide: true`, which asks for about half the screen: for a page, a preview, anything that is not a list. The person drags the split's edge either way, and PiSpark remembers the width; a wide view also offers "Split evenly". |
| How it is opened   | The Views button in the session's top bar, there only while the session offers a view. It opens the view with news (a badge), else the one shown last, else the first; pressed again, it closes the split. Details don't list views. |
| Default            | A session opens on the conversation alone. An [app](agents.md#app-agents) is not shown as a session: its own session's views are the app's pages, which it draws whole, the agent's home view first.                                                                                                                                                                                                                                                                           |
| Address            | The address names the view that shows (`#/s/<session>/view/<key>`), so Back, a reload and a link keep it. A view the address names that is not offered yet shows once it is. Nothing else is remembered.                                                                                                                                                                                                                                                                       |
| Badge              | An offer may carry `badge`: a count, or one to eight characters. It shows on the view's tab, and as a dot on the Views button (said in its label) while that view is closed, so a person sees that something waits before opening it. The badge of an [app](agents.md#app-agents)'s home view is the app's badge on its icon on Home, and is remembered while the app is not loaded. Zero or nothing shows none; a count above 99 shows `99+`.                                            |
| Attention          | A view asks to be shown with `ask()` on what `ui.place` returned, for example when a person runs the extension's command. If the person is looking at the session, the view opens beside the conversation, once per request; they can close it. Requests made while nobody was looking are not replayed.                                                                                                                                                                                       |
| While a view shows | It has its panel's whole area, lays itself out for that width, and scrolls when it is taller. Its root element is as wide as the area (`width: 100%`, `box-sizing: border-box`), so a `max-width` with `margin: 0 auto` centres a page as it does anywhere. On a phone, where it hides the conversation, the header says when the session waits for an answer and offers the conversation. At full width on a wider screen, a question brings the conversation back beside it. |
| Removal            | When the view that shows is removed, the conversation is alone again.                                                                                                                                                                                                                                                                                                                                                                                                          |

Asking, `badge`, `wide` and `sheet` belong to views only; other points refuse them.

### A question your own component draws

`await pispark.ui.ask("Send this?", { data, signal })` asks as `ctx.ui.confirm` does (the session waits, and the person is told with the title wherever they are), but PiSpark shows no card. Your component finds the question in `session.doc.extensions.dialogs`, with `kind: "own"` and your `data` (JSON of at most 64 KiB), and answers it with `session.answer(id, "yes")`, or `null` to dismiss it. Stopping the run dismisses it. PiSpark adds no line about the answer: what came of it is yours to show. Draw it where the person will find it, such as the tool call it belongs to.

A view is an ordinary component: `session` for the session itself, `props` for what its extension wants it to show, `calls` for what it can do (for example `pi.sendUserMessage(...)` to have the agent work; the session then shows as working and can be stopped, like a run you started), `files` for what it reads. The layout inside is the extension's. Because every view is given the same session and nothing else, a view can be a page that hardly shows the conversation, or a different session altogether (the test fixture `apps/server/test/fixtures/frontend-extension` is a session drawn as a plain log with its own input, built from `session` alone). A view that keeps its data in files in the session's working folder can watch them and emit the offer again when the agent changes them.

### Keeping state

PiSpark keeps no copy of what a component showed: props are drawn from the extension's state, and that state lives where Pi keeps an extension's state, in the session's transcript. Save it with `pi.appendEntry(customType, data)` when it changes (saved with the transcript, never sent to the model) and read it back on `session_start`, which Pi sends for a new session and when a session is resumed:

```js
let count = 0;
let counter;
pi.on("session_start", (_event, ctx) => {
  const saved = ctx.sessionManager.getBranch().findLast((e) => e.type === "custom" && e.customType === "counter");
  count = saved?.data?.count ?? 0;
  counter = pispark.ui.place("session.input.above", { component, props: { count }, calls });
});
// When it changes: count++; pi.appendEntry("counter", { count }); counter.update({ props: { count } });
```

Because the entries are on the session's branch, the state survives a restart, a reload or a session being unloaded, and follows forks: a branch shows the state it had at that point. It works the same in terminal Pi. Each save is a line in the transcript, so save on a meaningful change, not many times a second. Pi writes a new session's transcript once it has its first reply; state saved before that is kept only while the session stays open. A preference that is not part of the session (a collapsed panel) does not belong in the transcript; PiSpark has no store for that yet.

**Files for a session.** An extension that needs files for a session (too large or too many for the transcript) keeps them in `<ctx.sessionManager.getSessionDir()>/extensions/<its name>/`. In PiSpark that is the session's own folder: it is archived and deleted with the session, and PiSpark never reads it. In terminal Pi the same call returns a folder shared by every session of a working folder, so state that must work in both belongs in `pi.appendEntry`. Data shared across sessions has no PiSpark place yet; an app keeps it in its own place (its project folder, or `apps/<agent id>/`).

**What an app keeps.** An app's own session can be replaced (put away, the next opening makes a new one), and a reload clears what was only in memory. So an app keeps its data as files in its own folder, which is its working folder (`ctx.cwd`: its project folder, or `apps/<agent id>/`), and what must stay private in its keys. Then a copy of the folder is a copy of the app's data, and App info's Data line says how much there is.

### Keys

An agent has a small private place for what its code must keep but never show, such as the token a sign-in gave it and renews. A key or option the person gives is not kept here: it is a [setting](#settings-keys-and-options-an-extension-needs), and a key is one of their Secrets. They are `pispark.keys`:

```ts
const token = pispark.keys.get("github"); // undefined when there is none
pispark.keys.set("github", fresh); // replaces it
pispark.keys.delete("github");
const names = pispark.keys.names(); // the names, never the values
```

- **Where they are.** One file per agent, `<data folder>/keys/<agent id>.json`, readable by the person only. It is outside the agent's folder and its data, so it is in no copy, version or backup of either, and PiSpark never sends a value to a browser. Keep them out of props, notes and the transcript yourself.
- **Whose they are.** The agent's: every session of it reads and writes the same ones, at once, and going back to an earlier version of an app keeps them. Sessions of another agent, such as helpers an app starts with a different agent, have their own: pass them what they need.
- **Limits.** A name is letters, digits, `.`, `_` and `-`, at most 64 characters; a value is text, at most 64 KiB; an agent keeps at most 64. A refusal throws with the reason in words.
- **Removed with the agent.** Removing an agent removes its keys.
- **Not a vault.** It is a place and a rule. Code that runs as the person can read the file, as it can read the instance's `.env`.

### How an app stands

Code that works on apps (one that builds an app and wants to know that what it just wrote runs) asks `pispark.apps.status`:

```ts
const stands = await pispark.apps.status("feed");
// { ok, text, session?, pages?, problem?, errors?, held?, holdAsked?, log? }
```

- **It opens the app as its icon does,** and brings it up to date first: its own session is found or made, loaded, or reloaded once it is at rest if its agent's files changed. This is also how a builder working in the app's folder loads its change mid-turn: otherwise the app waits until the turn ends. The answer comes when it has loaded or has not, within 30 seconds.
- **`ok`** says it is loaded with the files as they are now and offers its home view. `pages` are the views it offers, the home view first; `errors` are the last five errors its code reported; `text` says all of it in words, for an agent to read.
- **`problem`** says why it did not load, when that can be said: the extension's file, from its `extensions` folder on, and the loader's own words. The same line is `problem` on the session's row and what the app's frame shows.
- **`held`** says what keeps it loaded while no one watches, and **`holdAsked`** what asks to and waits for the person's answer. **`log`** is the newest ten lines of [its log](#its-log), newest first.
- **Any app.** An extension runs as the person; nothing is claimed as a boundary.

### Its log

What an extension's code does on its own (a routine's run, a connection, a timer) happens where no one watches. It says how that goes in its agent's log:

```ts
pispark.log("info", "Fetched 12 stories");
pispark.log("error", "The feed did not answer", { status: 503 });
```

- **What it holds.** The lines the code wrote (`info`, `warn` or `error`; text up to 2,000 characters; data, as JSON, up to 4 KB), and what failed in the agent's extensions that PiSpark caught: a handler that threw, and an error nothing caught. One file per agent, `<data folder>/logs/apps/<agent id>.jsonl`, the newest kept as it grows past 256 KB. `GET /api/apps/<agent id>/log` answers the newest fifty, newest first.
- **Where it shows.** An app's App info shows the last error and the recent log under Health, and [`pispark.apps.status`](#how-an-app-stands) answers the newest lines, so whatever builds the app reads them too.
- **Not for secrets.** It is the person's, on the computer that runs PiSpark, and shown in App info: keep keys and tokens out of it.

### When the copy closes

A session's extensions run in a copy of it that closes at a reload, a change to its agent, a restart or when it is put away. `pispark.signal` is an `AbortSignal` aborted then, after `session_shutdown`: pass it to a request, a long poll or a timer, and what was under way stops with the copy instead of running on in one nobody can reach.

```ts
const updates = await fetch(url, { signal: pispark.signal });
```

Folder extensions only: a component file must live inside the extension's folder, so a single-file extension that wants a view becomes a folder (`extensions/<name>/index.ts`).

The `session.*` points in the table are the ones the workspace draws (`apps/server/src/contract/extension.ts`). The core knows the items of the history (`item.tool:`, `item.custom:`), that `session.view` takes whole views, and the points its host names; any other point is refused with a notice. `Point` in `@pispark/extension` names them all. Points for a place (a folder shared by several sessions), an agent and the whole workspace are planned ([VISION.md](../VISION.md) §7) and not built.

Earlier builds used slot names (`tool:<name>`, `session.page`, `reply.*` and the event field `slot`). They are refused like any unknown point; there are no aliases.

## Settings: keys and options an extension needs

An extension declares what it needs as ordinary Pi flags (`pi.registerFlag(name, { type, description })`) and reads them with `pi.getFlag(name)`. To have PiSpark draw them in the agent's page, list them in the extension's `package.json` under `pispark.settings`, keyed by flag name:

```json
"pispark": {
  "settings": {
    "tavily-api-key": { "type": "secret", "label": "Tavily API key", "help": "Search runs through Tavily.", "required": true },
    "results": { "type": "number", "default": 5 },
    "depth": { "type": "choice", "options": ["basic", "advanced"], "default": "basic" },
    "safe-search": { "type": "boolean", "default": true }
  }
}
```

- Types: `secret`, `text`, `number`, `boolean`, `choice`, `list`. A secret setting holds the name of one of the person's secrets (Settings › Secrets); PiSpark gives the flag the secret's value when the session starts, and the value never reaches a client or the conversation. Numbers and choices reach Pi as text.
- The values every agent starts from are set once in **Settings › Extensions & MCP** (kept in `<home>/extension-settings.json`), for the extensions any agent can use: PiSpark's own, the shared library's and Default's. An extension in one agent's own folder, such as an app's, is set on that agent's Extensions tab only. An agent changes one for itself in `agent.json` under `extensionSettings`. Per setting, the nearest value wins: Settings, then Default, then parents, then the agent. Changing one reloads the affected sessions like any other change.
- The section is optional. Without it the extension still runs, in PiSpark and in terminal Pi, and its flags keep their defaults. A single-file extension has no `package.json`, so declares none. An entry PiSpark can't read is left out.
- A secret setting is read again before each of the extension's tools runs, so a secret chosen while a session is open is used at once, without a reload. When a `required` secret setting is empty and the agent is about to use one of the extension's tools, PiSpark asks for it in the conversation: a card above the reply box where the person pastes a key (it goes straight to Secrets) or picks one they have. The session hears only the secret's name, the choice is kept in Settings (or on the agent, if the agent sets that setting itself), and the tool then runs with it. **Not now** lets the tool run without it, and the card isn't shown again in that session.
- Read the flag when a tool runs, not in the default export: flags are filled in after the extension loads. `web-research` is the example (`plugins/extensions/web-research`).
- A `choice` declared without `options` is the extension's to fill in: it calls `pispark.settings.choices(name, list)` when it loads. When the setting is shown, PiSpark loads the extension on its own, without a session (the one in the agent's setup on its page, the one Settings lists in Settings), and calls `list({ signal })` (`GET /api/extensions/<name>/choices/<setting>?agent=<id>`). The loaded extension is kept until its files change; `list` runs every time, so what it lists can change on its own. `list` has no session: use only `pispark` in it, not `pi` or a session's `ctx`. Loading and listing together get 15 seconds; a failure is logged and the setting says the options couldn't be loaded. This runs the extension's code on the server whenever its setting is shown, even when no agent uses it: trust it as you would its tools. Long lists are searchable and grouped by `group`. The value kept is the option's `value`, at most 512 characters. Voice is the example: its model setting lists every speech-to-text model of the providers the person is connected to (`plugins/extensions/voice`).

- A `list` holds lines the extension adds as the person agrees to them, such as sites it may use without asking. It is no Pi flag: `pispark.settings.list(name)` gives `lines()` (read anew each time), `add(line)` and `remove(line)`. The person sees the lines where the setting is shown and can remove each. A change is kept in Settings, or on the agent if the agent sets that list itself, and asks no session to reload. Only a setting declared as a `list` can be changed this way. At most 500 lines of up to 512 characters. The browser is the example: "Sends without asking" (`plugins/extensions/browser`).

## Models of every kind

Pi runs chat, image and classifier (decision) models, and an extension reaches them through Pi (`ctx.modelRegistry`). For kinds Pi has none of, PiSpark gives `pispark.models`, shaped like Pi's registry: find models of a kind, then use one with the call for that kind. A model's kind is the request it answers, in the OpenAI format nearly every service follows.

The models come from every provider the person is connected to with an API key whose models speak that format: OpenAI, Groq, OpenRouter, Together and the like, and their own servers (Ollama, LM Studio, vLLM, llama.cpp, llama-swap, a LiteLLM gateway). No list of providers is kept: each provider's own list of models says what each is for (the requests it serves, its type or kind, what it outputs, or as a last resort its name), read once and kept ten minutes. PiSpark uses the provider's sign-in, so an extension never asks for a key of its own. A provider signed in with an account (OAuth) is for chat and offers none of these. Your own servers' decision and image models go to Pi, as classifiers and image models (`ctx.modelRegistry.generateImages()`).

| Kind | Use | Request |
| --- | --- | --- |
| `automatic-speech-recognition` | `transcribe(model, audio)` → `{ text }` | `/audio/transcriptions` |
| `text-to-speech` | `speak(model, text, { voice? })` → `{ data, type }` | `/audio/speech` |
| `feature-extraction` | `embed(model, texts)` → `{ vectors }` | `/embeddings` |
| `text-ranking` | `rerank(model, query, documents)` → `{ scores }` | `/rerank` |

A kind is added with a name from Hugging Face's tasks, its request, and one call (`core/models`). Providers & models shows what each connected provider's models do.

## Sessions and processes from code

An extension is code inside a session, and it speaks as that session. It can say what the session's agent can, without a model turn, and it hears what reaches the session before the agent does. PiSpark decides no order: a pipeline is the extension's own code. The full account is in [the verbs](session-runtime.md#the-verbs); this is the part an extension author needs.

**Saying.** A start resolves with what it started, and that is what you wait for, send to and stop:

```ts
const review = (title: string, subject: unknown) =>
  pispark.sessions.start({ brief: `Review ${title}`, title, agent: "reviewer", data: { subject } });
const a = await review("the parser", "parser");
const b = await review("the lexer", "lexer");
const both = await pispark.wait([a, b]);
const c = await review("both reviews", [both.answers[a.id].data, both.answers[b.id].data]);
const { answers } = await c.wait();
```

- **Who takes the answer:** the code that started it, with `wait`. Its answer and raises wait until taken, and never wake the agent. With `tellAgent: true` the answer goes to the session's agent instead, as for a child the agent started.
- **What comes back:** a wait resolves with `{ text, answers, raised, open }`: each answer by its id with `how`, `text` and the child's `data`; what was raised meanwhile; and what is still open. A start refused over its agent throws, and the error's `data.agents` are the agents there are (`{ id, name }` each).
- **`keep: true`** keeps the child when it has answered, so `send` can tell it more later; `stop` then puts it away. Without it a child is put away once it is done, which is what a pipeline wants: its answer still waits for `wait`, and nothing piles up.
- **The same limits as the agent:** only what this session started, plus [other sessions](session-runtime.md#reaching-other-sessions) through `sessions.find`, and `look` or `send` on `sessions.get(link)`, which ask the person as they do for the agent. An extension in a child session cannot start sessions.
- **A note reaches the person.** In a session the person started, `pispark.note` leaves them a line: the session's row in the session list shows it under its name, with how many there were, until they open the session. It never interrupts. Use `pispark.raise` when the session needs them. An [app](agents.md#app-agents)'s last note is its line on Home and in App info, and stays until the next one.
- **A wait keeps the session loaded.** While a `wait` is under way the session is not unloaded for being idle, so code that waits for its workers outside a turn is still there when they answer. Nothing is asked of the person, and the wait's own end (`seconds`, at most seven days) bounds it; pausing unattended work lets the session go. A restart of PiSpark still ends code that was waiting: what must survive one keeps the session awake or uses a schedule.

**Hearing.** Whatever reaches the session, before its agent hears of it:

```ts
pispark.self.onArrival((arrival) => {
  // arrival: { word, from: { id?, kind, title }, how?, text, data? }
  if (arrival.word === "note") return { skip: true }; // handled here: no line, no turn
  if (arrival.word === "raise") return { send: `Decide: ${arrival.text}` }; // what the agent gets instead
});
```

`word` is `answer`, `raise` or `note` from something the session started (`from.kind` `session` or `process`, `from.id` its id), or `ask` or `tell` from the session that started this one (`from.kind` `parent`). Answer at once, or not at all to let it through. A child's extension that takes its `ask` handles the work itself: no model turn is spent, and the child answers with the data the extension set. The person's own messages are not here; Pi's `input` event is for those.

**Data.** Text is for agents and data is for extensions, both ways. Down: `data` on `sessions.start` and `send` reaches the child's extensions with the `ask` or `tell` they hear. Up: an extension in a child sets the data its answer carries with `pispark.self.setResult(data)` (the last one counts), and passes `data` as the second argument of `raise` and `note`. Data is plain JSON, at most 64 KiB.

## Not yet

- `ctx.ui.custom()` returns `undefined`, and `onTerminalInput`, `setEditorComponent` and theme switching are quiet no-ops, exactly as in Pi's own RPC mode. Extensions that need `custom()` check `ctx.mode === "tui"` and fall back (Pi's `custom-header` example only sets its header in `tui` mode, so it shows nothing here).
- `getEditorText` returns `""`, and autocomplete providers are not used yet.
- Session actions from commands: `newSession` and `switchSession` fail visibly. `ctx.navigateTree` is Pi's own, in place. `ctx.fork(entryId, {position})` makes a new PiSpark session from that point, next to this one (Pi's would replace the terminal's session), and says so in a notice; `withSession` is refused, since the fork is a session of its own, and `session_before_fork` is not sent. `ctx.reload()` works: it asks for the session's [reload](session-runtime.md#setup-changes), which happens once the command is done, so it returns before the reload. As in Pi, don't use `ctx` or `pi` after it. Extensions see `session_shutdown` and `session_start` with reason `reload`.
- Shortcuts, flags without a `pispark.settings` entry, expanded tool output, and completion of a command's arguments in the reply box. (Typing `/` in a reply offers the session's prompt templates and commands by name.)

## Code that changes

An extension's code is read again each time its session loads, so a reload picks up a change. Write it as TypeScript or JavaScript (`.ts`, `.js`): Pi reads those afresh each time. A `.mjs` file is read by Node, which keeps it as it first read it until PiSpark restarts, so a change to one shows only then. Components (`.svelte`) and their imports are compiled again whenever they change.

An extension that needs npm packages has its own `package.json` in its folder and its packages installed there (`npm install` in that folder); it imports them as any Node code does. They travel with the folder.

## Trying it

Copy some of Pi's own examples (`node_modules/@earendil-works/pi-coding-agent/examples/extensions`) unmodified into an agent's `extensions/` folder, for example `rpc-demo`, `permission-gate`, `status-line`, `widget-placement`, `entry-renderer`, `message-renderer`, `structured-output` and `hello`, and start a session with that agent. Try `/rpc-input`, `/rpc-editor`, `/rpc-prefill`, `/status-card done`, `/status warn disk`, or ask for `sudo echo hi` to see the permission gate.

### Trial an extension in one session

Use `pispark_self` with `action: "inspect"` to list this session's loaded resources, registered extension tools and commands, active tools, offered views, and recent errors. Offered views are not evidence that a browser mounted them.

`pispark_extension` is available by default unless the agent disables it. Keep session-only source in `sessions/<id>/extension-drafts/<name>/`, outside the project and any automatically loaded resource folders.

1. Put an ordinary Pi extension with a single index entry and its companion files in the draft folder. For registry dependencies include package.json and a matching npm package-lock.json. PiSpark prepares the locked runtime packages without running install scripts.
2. Use `pispark_extension` with `{action:"apply",name}`. PiSpark snapshots the draft, and when the current turn ends the session reloads with the revision and wakes the agent with the outcome, so end the turn after applying. Preparation or load failure keeps the old selection; stopping the turn skips the change.
3. Use `{action:"unload",name}` to remove the active trial when the turn ends, the same way. The draft stays available for editing. Ordinary Reload session reopens the active selection. For project sources, stage the source explicitly and use the returned revision with reload and its activation approval.

The snapshot covers the copied files, not arbitrary modules or files the extension may access at runtime. Use only code you trust. There is no sandbox and no bundled skill or prompt discovery in this workflow.

## Trust

Extensions run in the server process with the user's permissions. Their terminal text reaches the browser only as styled spans (links limited to http/https). Their Svelte components run in the PiSpark page, as trusted as the extension's server code: only extensions the session's agent enables are loaded, only files inside their folders are compiled, and nothing is claimed as isolated.

An error from an extension's code that nothing catches (a timer that throws, a promise nobody awaits) does not stop the server: PiSpark writes it to standard error, logs `extension.failure` with the agent, and writes what it said to [the agent's log](#its-log), and every session carries on. An error is the extension's when a frame of its stack is in the data folder, in the bundled `plugins/`, or outside PiSpark's install. Any other such error is PiSpark's own and stops the server, which the launcher restarts. This keeps one session's mistake from ending the others; it is not isolation, and an extension can still break the process in other ways. Stop timers and loops at `session_shutdown`: after it, using `pi` throws.

## How PiSpark draws the conversation

The conversation is a list of **segments** (`session-turns.ts`): text, thinking, tool activity, custom messages and entries, summaries, diffs, pictures, notices. PiSpark draws each with the view registered for its kind (`features/workspace/views.svelte.ts`, defaults in `default-views.ts`), and describes tool calls with the views in `tool-views.ts` ("Editing demo.ts", then "Edited demo.ts"). This registry is PiSpark's own.

An extension takes over a part of the conversation only by contributing a component to its point: `item.tool:<name>` replaces everything PiSpark draws for that tool's calls, unless its placement says `activity`, and `item.custom:<customType>` replaces the default for its custom messages and entries. Without a component, a tool result shows the extension's terminal rendering (`renderCall` / `renderResult`) inside PiSpark's default, and otherwise PiSpark's default alone.

**A tool in the activity line.** With `activity`, a tool's calls read like PiSpark's own tools: they join the quiet line with the calls around them, and a call's row opens to the component, which gets the call as `data`. The words are the extension's:

```ts
pispark.ui.place("item.tool:web_search", {
  component: new URL("./Found.svelte", import.meta.url),
  activity: {
    doing: "Searching the web for", // while it runs, before what it works on
    done: "Searched", // once it finished
    object: "query", // the argument that names what it works on
    aside: "service", // a field of the result's details, said quietly at the end of the row
    summary: ["searched the web", "searched the web {n} times"], // the line's phrase for one call and for several
  },
});
```

This reads "Searching the web for pi pricing…" while it runs, "Searched the web 3 times, ran 2 commands" with the calls around it, and "Searched pi pricing" with "Tavily" at the end of its row. `doing`, `done` and each phrase are 1 to 60 characters; `object` and `aside` are names; only `item.tool:` points take `activity`.

**Several calls as one component.** With `group` (a short name), calls one after another, of this tool and of any other placed with the same group, are one component: `data` is `{ calls, live }`, the calls in order, and whether the agent is still at it. Place the same component for each tool of the group. Words from the agent, or another tool's call, end the stretch; the next call starts a new one. A component that draws nothing takes no room. The browser extension shows its work this way: one live picture, which folds to a line. A tool takes `activity` or `group`, not both.
