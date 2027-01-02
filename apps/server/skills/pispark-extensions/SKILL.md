---
name: pispark-extensions
description: Design, write, or troubleshoot ordinary Pi extensions hosted by PiSpark. Read before adding tools, extension-owned state, custom rendering, or Svelte panels, views and controls. Covers scope, loading, and how to verify an extension in a live session.
---

# Extensions in PiSpark

Use an ordinary Pi extension for executable behavior. Register tools with Pi for things the session's agent needs to do. Add a browser component only when the person needs a display or control. A tool does not need a component, and a read-only panel does not need a model turn. PiSpark hosts both; the extension owns its behavior and state. There is no separate manifest or runtime.

## Pi essentials

This covers most extensions. Don't read Pi's whole extension guide first.

```ts
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export default function (pi: ExtensionAPI) {
  pi.registerTool({
    name: "board_move",
    label: "Move",
    description: "Play a move on the board",
    parameters: Type.Object({ cell: Type.Integer({ minimum: 0, maximum: 8 }) }),
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      return { content: [{ type: "text", text: `Played ${params.cell}` }], details: { cell: params.cell } };
    },
  });
  pi.on("session_start", async (_event, ctx) => {
    // Restore state from ctx.sessionManager.getBranch(); offer views (below).
  });
}
```

- `execute` returns `content` for the model and `details` for renderers and state; throw for errors.
- State that follows the conversation branch: rebuild it in `session_start` from `ctx.sessionManager.getBranch()`, either from your tool results' `details` or from `pi.appendEntry('<name>-state', data)` entries.
- A slash command for the person: `pi.registerCommand(name, { description, handler: async (args, ctx) => {} })`.
- Don't hook `agent_before_settle` or `turn_end`: while any extension does, Pi stops keeping the prompt cache warm between messages, and every pause costs a full resend. To add something when the model's run ends (a reminder, a check), send it from `agent_end` with `pi.sendMessage(message, { deliverAs: "followUp" })`: Pi answers it in the same run.
- Start from the closest example in Pi's `examples/extensions/`: `hello.ts` (smallest tool), `todo.ts` (tool state in result details), `tic-tac-toe.ts` and `snake.ts` (games with saved state). Their display uses Pi's terminal UI; in PiSpark, show a browser view instead (below).

## Choose where it loads before writing

- **Named agent:** put the extension under `<PiSpark data folder>/agents/<id>/extensions/<name>/index.ts`. All sessions that resolve that resource can load it on start or reload, including agents that inherit it. For an isolated dev agent, use its own folder and select it in a separate dev workspace; don't add trials to Default. Agent layering controls where code loads, not what it can access. Extensions run with the host user's permissions; their components run in the PiSpark page.
- **One session:** write the editable source under `sessions/<id>/extension-drafts/<name>/`. This folder never auto-loads. Use `pispark_extension` with `{ action: "apply", name: "<name>" }` after the user authorizes building and running the draft in this session. Don't copy a session prototype into the project or edit the host's revision storage. Use `agent/extensions` only for explicitly configured, normally loaded resources; there is no built-in promotion action to a named agent.
- Give a folder extension an icon: a square `icon.svg` or `icon.png` (at most 256 KB) beside its entry point, drawn to fill its tile: a soft gradient in its own colour and one simple white shape, no text. Settings › Extensions shows it in place of the initial.
- Declare runtime npm dependencies in the draft's package.json and include an npm package-lock.json. Apply prepares the locked registry packages without install scripts. Keep the draft source-only and use ordinary imports.
- A component needs a folder extension: keep its `.svelte` file and helpers beside the entry point. Resolve paths with `new URL('./…', import.meta.url)`, not the person's project folder. Confirm the target and what the code will do before editing. Work on the agent in its intended data home; use work records for plans and evidence, not as a second source tree.

## Tools, components, and state

1. **Register tools in the extension's default export**, not only when a view opens. This lets the agent editor discover them without starting a session. Keep registration free of session-specific reads, writes and background work. Give tools a bounded input schema and concise description; honor cancellation and return a useful result or a clear error.
2. **Read the session's state in the tool's `ctx` or in `session_start`.** Use the same backend functions for a tool and a panel action that do the same job. The component calls only the functions its contribution offers via `host.call(name, data)`; it should not edit state files or call unrelated workspace APIs. Calls carry JSON up to 64 KiB and time out after 30 s. Bound I/O and surface loading and errors. Do not expose secrets or raw logs in props, call results, or `host.file`. For bytes from the browser (a photo, a recording, a document), offer the placement's `files` folder with `writable: true`: the component writes one file with `await host.put(path, blob)` (at most 100 MB, inside that folder) and then tells the extension with `host.call`. To show the sessions this session started, a component reads `session.started` (rows with `title` and `ask.state`) and `session.open(id)` (that session's own `doc`, `items`, `send`, `stop`, `answer`); an opened session is followed live while it works and the component draws it (three at a time), with nothing to close.
3. **Store mutable session data with the session.** Use namespaced `pi.appendEntry` entries for small state that should follow the conversation branch, and restore them from `ctx.sessionManager.getBranch()`. Use files under `ctx.sessionManager.getSessionDir()/extensions/<name>/` for file-backed state (for example, an explicitly selected preview target). Have the extension create and manage those files through its tools; don't ship mutable state in the agent definition or ask the model to hand-edit it. If tools write files, see Pi's `withFileMutationQueue` guidance. No state should leak to another session just because it uses the same agent.

## Keys and options

An API key or option the extension needs is a Pi flag (`pi.registerFlag`), read with `pi.getFlag()` when a tool runs, never `process.env` alone. Declare it in the extension's `package.json` under `pispark.settings` (types `secret`, `text`, `number`, `boolean`, `choice`, `list`; `label`, `help`, `default`, `required`) so the person fills it in on the agent's page; a `secret` is picked from their Secrets and its value never enters the conversation. Never ask for a key with `ctx.ui.input`. See `docs/extensions.md` (Settings). A `choice` declared without `options` is filled in by the extension with `pispark.settings.choices(name, () => [{ value, label, group? }])`. A `list` holds lines the extension itself adds once the person agrees (`pispark.settings.list(name)`: `lines()`, `add`, `remove`), which they see and can remove in Settings.

For kinds of model Pi has none of, use `pispark.models`, never a key of the extension's own: `pispark.models.getAvailableOfType(kind)` lists every model of that kind from every provider the person is connected to (their own servers included), and one call uses one: `transcribe(model, { data, type })` → `{ text }` (`automatic-speech-recognition`), `speak(model, text, { voice? })` → audio (`text-to-speech`), `embed(model, texts)` → `{ vectors }` (`feature-extraction`), `rerank(model, query, documents)` → `{ scores }` (`text-ranking`). Chat, image and classifier models are Pi's (`ctx.modelRegistry`). See `docs/extensions.md` (Models of every kind).

## Start and follow work from code

An extension can say what the session's agent can, without a model turn, and hears what reaches the session first, through `pispark` (below). `pispark.sessions.start({ brief, … })` and `pispark.processes.start({ command, … })` resolve with what they started: `wait()`, `send()`, `look()`, `stop()`; `pispark.wait([a, b])` waits for several. The code takes the answer with `wait`, unless it starts with `tellAgent: true`. Hear what arrives with `pispark.self.onArrival((arrival) => …)` and return `{ skip: true }`, `{ send: text }`, or nothing. Pass `data` where an agent would pass words. A child is put away once it is done unless you start it with `keep: true`. Failures throw. Read `docs/extensions.md` (What PiSpark gives an extension; Sessions and processes from code) before building a pipeline.

## Offer a panel

Everything PiSpark adds comes from one import, typed: `pi` stays Pi's own, `pispark` is PiSpark's. Never write `pi.events.emit("pispark:…")`.

```ts
import { extension } from "@pispark/extension";

export default extension((pi, pispark) => {
  pi.on("session_start", (_event, ctx) => {
    pispark.ui.place("session.details", {
      key: "project-location",
      title: "Project location",
      component: new URL("./Location.svelte", import.meta.url),
      props: { folder: ctx.cwd },
    });
  });
});
```

```svelte
<script lang="ts">
  let { folder }: { folder: string } = $props();
</script>

<p>{folder}</p>
```

- `session.details` adds a foldable panel beside Context and Artifacts. `session.view` offers a whole view: it opens in the side panel beside the conversation (360 to 480 px wide), can be widened to the full width, and is a screen of its own on a phone. Set the extension’s own readable width or gutters, and adapt its layout to the container size, since the same view is shown narrow and wide. A view may carry `badge` (a count, or up to eight characters) to say something waits in it before it is opened. A view that shows a page or a preview asks for half the screen with `wide: true`; `sheet: true` makes a view rise as a sheet over the conversation on a phone. To ask the person something your own component draws, use `pispark.ui.ask(title, { data })`; the component answers it with `session.answer(id, text)`. Put a view’s own controls in the panel’s bar with `<div use:host.bar>`, so there is one row of controls, not two. For smaller additions, use `session.title`, `session.header`, `session.status`, or `session.input.above`, `.below` and `.actions`.
- For what is live both ways (a moving picture, a pointer), give the placement `lines` and open one with `host.line(name, { heard, closed })`. Use `calls` for anything that has an answer.
- Use `item.tool:<name>` for a tool card or `item.custom:<type>` for custom entries and messages. See the docs for what each point passes as `data` and what it replaces. Tools used many times in a row can share one component with `group`, or stay in the activity line with `activity`.
- The component can read its live `session`, contribution `data`, `host` and its own props; type them with `Session` and `Host` from `@pispark/extension`. `ui.place` returns the placement: `update(changes)` changes its props, `remove()` takes it away, and for a view `ask()` asks to be shown. Load expensive facts on demand rather than polling while the panel is closed. Use PiSpark's theme tokens and keep controls usable at both wide and narrow sizes. To show a conversation, place PiSpark's own instead of drawing one: `<host.Conversation />` for this session, `<host.Conversation session={session.open(id)} />` for one it started, in a box with a height (`100cqh` is a view's full height); `host.openSession(id)` opens the full screen.

## Reload and verify the real path

- Apply and unload take effect when the current turn ends: the session reloads and you get the outcome as a new message, so end your turn after applying instead of checking. Use `{ action: "unload", name: "<name>" }` to remove a trial's active revision while retaining its draft. For a project source, stage the exact revision and obtain approval to activate it. For normal agent resources, call `pispark_self` with `action: "reload"` the same way.
- Treat a scheduled change as pending until that message arrives, then exercise the tool or view at the scope you agreed to verify. For interactive views, perform a real interaction at the relevant width. Build for the current session when the user requests a live trial. Test changes to PiSpark itself on an isolated dev host.
- Own verification: use `pispark_self` with `action: "inspect"` to check the active revision, tools, contributions, and errors. Then actually call the tool or open and exercise the panel in a real browser; a contribution is not proof of a render. Fix routine failures yourself within the agreed scope. When someone wants to build the extension with you, do it in their session; don't hand it to a background agent. Read any startup or compile notice. If you still see old behavior after a session reload, verify the checkout/build, data home and extension path before changing code again. Reproduce against the intended dev host, not the installation serving the conversation.
- For state, change it using the tool or control, reload or reopen, and confirm the expected value. Open a second session of the same agent to check isolation. Saving files is not evidence that a tool executed or a view rendered. Report what you checked and what's still unverified.

## References

The PiSpark app root is four directories above this skill's containing directory (`apps/server/skills/pispark-extensions/`). Read its `docs/extensions.md` for the contribution contract and supported UI APIs, and `docs/agents.md` for layering. Pi's `docs/extensions.md` (in the Pi package named in the system prompt) is over 3,000 lines: don't read it whole. Search it for the heading you need, such as `pi.registerTool`, `Tool parameter schemas`, `Session Events`, `pi.appendEntry` or `ctx.sessionManager`, and read only that section. An installed build may have compiled code rather than a source checkout; do not assume a nearby checkout is the running build.
