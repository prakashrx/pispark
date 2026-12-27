# Agents

[VISION.md](../VISION.md) is authoritative. Pi owns agent execution, skills, prompt templates, extensions, tools, models and history. A PiSpark agent is a **blueprint of a Pi session**, made of Pi's own resources, that can be **layered** on other agents without changing them.

## An agent is a folder

```
<data folder>/agents/<id>/
├── agent.json
├── icon.svg | icon.png        its icon (optional; see below)
├── instructions/<name>.md     appended to Pi's system prompt, in file-name order
├── skills/<name>/SKILL.md     Agent Skills (with scripts/, references/ …)
├── prompts/<name>.md          prompt templates, run as /name
└── extensions/<name>.ts|.js|.mjs  or  extensions/<name>/index.ts   Pi extensions
```

```json
{
  "name": "Dev",
  "description": "Coding helper",
  "base": ["writer"],
  "on": ["tool:powershell"],
  "off": ["skill:poetry", "instruction:tone", "tool:write"],
  "mcpServers": { "jira": { "url": "https://mcp.example.com/jira" } },
  "settings": { "model": "openai/gpt-5.6-sol", "thinking": "medium" },
  "extensionSettings": { "web-research": { "tavily-api-key": "TAVILY_API_KEY" } },
  "env": { "NODE_ENV": "development" }
}
```

- The **ID** is a readable slug chosen at creation (`dev`, `dev-2`) and never changes; it is also the folder name. The name can change.
- **Items** are named by their file or folder name. The `resources` object explicitly selects the resources included in this layer. The editor saves a reference when you select an existing resource and creates a local file and reference when you add an owned resource.
- **Switches** use `type:name`: `instruction:`, `skill:`, `prompt:`, `extension:`, `mcp:` and `tool:`. `off` turns an inherited item or a tool off; `on` turns one back on (or turns a tool on).
- **Customizing** an inherited item means adding one with the same name; the later layer wins.
- `agent.json` is strict: unknown keys, malformed switches and `"default"` in `base` are refused, so typos never silently do nothing.
- `"folder"` makes it a [project agent](#project-agents); `"home"` makes it an [app agent](#app-agents).
- `"extensionSettings"` changes, for this agent, the settings an extension declares (its Pi flags, see [extensions](extensions.md#settings-keys-and-options-an-extension-needs)); the values every agent starts from are set in Settings › Extensions & MCP. A secret setting holds a secret's name, never its value.
- `"env"` gives the agent's shell commands environment variables, the same for every shell tool it has on (Pi's `bash` and `powershell`, through the spawn hook each takes). Plain values only: a value that points to a secret (`${NAME}`) is refused, since commands never see secrets.
- **MCP servers** connect in the agent's sessions through Pi's own MCP client: `mcpServers` in `agent.json` (or a server from the Shared library, `mcp/<name>.json`) in Pi's `mcpServers` format. `${NAME}`, or `${NAME.field}` for one field of a secret with several, in `env`, `headers` and `oauth.clientSecret` is filled from Secrets in memory when a session starts; other names stay for Pi to read from the environment. Pi's `mcp.json` is never read. Tools are reached through `codemode` unless a server says `"exposure": "direct"`. Sign-ins are kept in `mcp-auth.json` and server log lines in `logs/mcp.log`, in PiSpark's data folder, shared by every session.
- **Adding servers from the registry:** Settings › Extensions & MCP reads the official [MCP Registry](https://registry.modelcontextprotocol.io) through PiSpark's server (`POST /api/mcp/registry`, `/registry/picks`, `/registry/add`; icons at `GET /api/mcp/registry/icon/<name>` and `/api/mcp/icon/<server>`), so no client reaches a third party. Adding one writes an ordinary Shared library server: a hosted one by its streamable HTTP address, an npm package as `npx -y <package>@<version>`, a PyPI one as `uvx <package>==<version>` (offered when `uvx` is on the server's PATH); keys it needs are `${NAME}` references to Secrets, and an optional key is used only when Secrets has it. Entries it can't describe fully (Docker, SSE, addresses or required arguments with parts to fill in) are shown but not offered. The picks are a short list in `core/runtime/mcp-registry.ts`; their details come from the registry. Icons are read only from public https addresses, at most 256 KiB, and kept a day.

**Its icon** is `icon.svg` (a square `viewBox`) or `icon.png` (512 × 512) beside `agent.json`, at most 256 KB; the SVG wins when both are there. It is square art with its background to the edge, which PiSpark rounds. PiSpark shows it wherever the agent shows (Home, Agents, App info, the sessions it marks, Now), and its initial when there is none. `GET /api/agents/<id>/icon` serves it so it can't run anything; a summary's `icon` is its version, which changes with the file (`agentIcon` in the contract makes the address). App Builder and Agent Builder make one for everything they build; the agents that come with PiSpark have one, and so does Default (the app's mark, in `plugins/agents/default/icon.svg`, used until its own folder has one).

## Resource sources

The editor's **+** picker lists available resources. A file becomes active through a selection or an inherited selection.

- `bundled:<name>` refers to a resource shipped in the running app's `plugins/` directory, for example `plugins/extensions/web-research/`. An app update supplies the new copy. A newly bundled plugin is available to select. Bundled extensions:
  - `ask`: questions on a card you answer by tapping, and replies as buttons under a message. See [its README](../plugins/extensions/ask/README.md).
  - `web-research`: web search and reading (needs a Tavily key, set in its settings or asked for when first used).
  - `browser`: a browser of the agent's own, to open a web page, read it, act on it and check how it looks at phone and desktop size. It uses a browser already on the machine PiSpark runs on and downloads none. See [its README](../plugins/extensions/browser/README.md).
  - `voice`: a mic beside Send that turns what you say into text in the reply, at the cursor, with a speech-to-text model of a provider you're connected to (OpenRouter, OpenAI or Groq, with an API key). Off until added to an agent. See [its README](../plugins/extensions/voice/README.md).
  - `memory`: what each agent remembers across sessions: `you.md` about you, read by every agent, and the agent's own notes, open items and learned skills in `agents/<agent>/memory/`. An agent built on another inherits its setup, not its memory. See [its README](../plugins/extensions/memory/README.md).

  Bundled skills, in `plugins/skills/`:
  - `app-design`: how to give an app, page or panel a look of its own and check it: a style sheet chosen first, design and accessibility rules from their sources, ready looks to start from (`references/styles.md`) and small Svelte pieces without libraries (`references/patterns.md`). App Builder uses it.
- `shared:<name>` refers to a resource you install under `<data folder>/resources/`. Several agents can use one copy.
- `local:<name>` refers to a resource in the declaring agent or session layer. An inherited local reference still points to its owner.

Resource groups in JSON are `instructions`, `skills`, `prompts`, `extensions`, and `mcp`, which also name the directories used in each source. MCP entries are JSON files, or existing definitions inside an agent's `mcpServers` field. For example:

```json
{
  "name": "Web Dev",
  "resources": {
    "skills": ["shared:review-code", "local:ui-review"],
    "extensions": ["bundled:web-research"]
  }
}
```

An extension folder with an index entry can carry its own skills under `skills/<name>/SKILL.md`. These skills follow the extension when the session loads or reloads. An extension may also add skill and prompt folders at run time through Pi's `resources_discover` ([extensions](extensions.md#supported)); those belong to the session, not the agent, and the agent editor doesn't list them. Tool and resource changes use the current session reload flow.

### Selections

A layer selects only what its definition's `resources` names; a file in its folder that no reference names is a candidate, not a selection. A definition without `resources` selects nothing. Older definitions that relied on every file in the folder being selected are no longer read that way.

## Default and layering

`agents/default/` is created on first start with Pi's built-in tools (`read, bash, edit, write, grep, find, ls`) and the `ask` and `memory` extensions. It is always the first layer of every agent, is never listed in `base`, has no parents and can't be deleted. Edit it from **Agents → Default**; changes reach every agent unless an agent switches them off.

One rule resolves any number of parents:

```
Default → parents (flattened) → this agent → the session's own layer, if any
```

1. **Flatten:** walk `base` in order, ancestors before each agent; every agent appears once, even when two parents share it.
2. **Apply in order:** extension settings start from Settings › Extensions & MCP; then each layer adds its items (a same-name item replaces the earlier one), applies its `on`/`off` switches and merges `settings`, `extensionSettings` (per setting) and `env` (per variable) key by key. Later layers win.

Cycles and a missing parent are reported (`cycle`, `missing-parent`); at most 16 layers.

## Agents that come with PiSpark

An agent folder under the app's `plugins/agents/<id>/` ships with PiSpark: it is listed like any agent (marked **Bundled**, `bundled: true` in `AgentSummary`), its `local:` references point into its own folder, and an app update replaces it. It is read-only: `save`, the file endpoints, switches and `delete` refuse it (`built-in`), and the editor shows it without controls that change it. Other agents may build on it. Its ID is reserved: a data-folder agent of the same name is ignored, and `create` never picks it.

**Agent Builder** (`agent-builder`) helps build and improve agents in an ordinary session: start one with the agent's folder as the working folder (Settings on the agent's page shows where it's stored), or anywhere else and name the agent. It writes the agent's files directly with Pi's `read`, `edit` and `write`. It has no shell (`bash`, `powershell`) and none of PiSpark's session, schedule, process or session-extension tools. Its skills cover designing agents, instructions, skills (adapted from Anthropic's skill-creator, Apache-2.0), prompts and extensions. Its extension:

- lets `edit` and `write` run inside the working folder;
- asks the person before writing anywhere else, naming a shared resource or another agent when that's what it is, and remembers a yes for that file in the session;
- refuses files under the app's `plugins/`;
- tells the model where the agent (or, from another folder, the data folder's agents and Shared library) and PiSpark's and Pi's documentation are.

The ask is not a sandbox: it covers `edit` and `write` only.

**App Builder** (`app-builder`) builds apps with you. It is built on Agent Builder (its instructions, skills and the ask before a write outside its folder) and adds its own instructions and a skill (`building-apps`: the shape of an app, where its data and sign-ins go, pages that lay out for their space, work that needs a model and work that does not, routines, and how to check an app before saying it is ready), the bundled `app-design` skill for its look, a shell, the [browser](../plugins/extensions/browser/README.md) to look at its work, and its own extension. It is reached from Apps: **New app**, and **Change** on an app. Each opens a conversation that works in the app's own folder (`agents/<app id>/`), so what it changes is the app: there is no draft and nothing to publish. Its extension:

- **shows the app beside the conversation,** in its Preview view: the app itself ([an app in a component](extensions.md#an-app-in-a-component)), at phone or desktop size, with whether it runs, what it runs on, and why it did not load when it did not;
- **keeps one Undo** in `<data folder>/app-builder/<app id>/`: when a turn of App Builder starts, the app's files are copied aside, and a turn that changed them makes that copy what **Undo this change** over the reply box goes back to. Only the newest turn's change can be undone; a turn that changes nothing leaves the last one undoable. Undo leaves the data, the app's own `.git`, its installed packages and the person's own switches on the app (`routine:`, `hold:`) as they are, and loads the app again;
- **asks once whether the app may work on its own:** when a turn ends and the app has routines that are off, or asks to stay awake, a card over the reply box lists them ("Weekly digest · Mondays at 8:00", "Stay awake · …") with **Allow** and **Not now**. Allow switches on the same `routine:`/`hold:` switches App info does, and a hold already asked for is granted; either answer is kept in the session (`pi.appendEntry`), so it is not asked again. App Builder never switches them on itself;
- gives the agent three tools: `app_check` loads the app with its files as they are now and says whether it runs, or why not; `app_status` says how the app is doing (whether it loads, what keeps it awake, and the newest lines of [its log](extensions.md#its-log)); `app_run_routine` runs one of the app's routines once, now, on its real data.

An agent's folder is not offered as a place to start other sessions. App Builder keeps nothing else: the Undo is a copy of the app's folder, without its own `.git` and installed packages. No sandbox is claimed: the app's code runs in the server like any extension, its data and sign-ins are real while it is built, and App Builder has a shell.

**Apps used to be built in a draft** (an agent with `"draft": "<app>"` in its agent.json) and published by a button. A data folder that still has drafts has them folded in at start, once: a draft of an app that exists is moved, with its data, to `<data folder>/backups/drafts/`, and the app stays as it is; a draft of an app that never came to be becomes that app. The conversations that built them go on in the apps' own folders.

## Project agents

`"folder": "D:/dev/pispark"` in `agent.json` binds an agent to a folder on the backend host (an absolute path). An agent with a folder, its own or one a parent names, is a **project agent**.

- **It always works there.** Ask shows the folder locked ("Set by the agent") and sends none; the server uses the agent's folder and refuses a `create` command that names one.
- **It reads the folder's context files**, as Pi does in a terminal: `AGENTS.md` (or `CLAUDE.md`) in the folder and in its parent folders, through Pi's own `loadProjectContextFiles`. Sessions of every other agent read nothing from their working folder. The files are read when the session starts, and the session keeps what it was given until it compacts, also when it opens again after a while, so they aren't sent again; **Reload session** reads them again. Pi's global file is looked for in the session's own Pi folder (`sessions/<id>/pi`, never created), so terminal Pi's is never read. Project trust stays off: no skills, prompts or extensions load from the folder.
- **Inherited** like `settings`: the nearest layer that names a folder wins, and an agent cannot unset one it inherits. Default names none, because every agent builds on it. A session's own layer names none, because a session's folder is fixed when it is created.
- **Checked when it is set:** saving a folder that does not exist is refused (`folder`). One that has gone since is reported when a session starts there.
- Changing the folder affects new sessions only. Giving an agent a folder, or taking it away, changes what its sessions read, so open sessions are flagged as changed.
- Paths belong to one machine: a project agent is local to its host.

## App agents

`"home": "desk"` in `agent.json` names the app's home page: the `key` of a [`session.view`](extensions.md#views-of-a-session) one of its extensions offers. An agent with a home view, its own or one a parent names, is an **app**: it is opened rather than talked to.

- **One session is the app.** An app has one session of its own, the one opening it shows. The server chooses it (the `app` [command](session-protocol.md)), so every device opens the same one: the first time it makes one, with no first message, in the app's own place. Its summary says `app: true`, and it is not listed as a session. Archived or deleted, it stops being the app and the next opening makes a new one; the app's data is in its folder, not in the session. An agent that already had sessions when it became an app keeps them: the newest one a person started becomes the app.
- **Its own address, and the whole screen.** An app is at `#/app/<agent id>`, and a page of it at `#/app/<agent id>/view/<key>`, so a reload, Back and a link land on the same page of the same app. The app draws all of it: its name, its navigation, its colours and type. PiSpark draws no bar, no reply box and no Details. On a wide screen the sidebar stays beside it. Where the sidebar is not beside it (a phone, a tablet, a hidden sidebar), PiSpark's one control sits over the top-left corner, a small round button: Back to Apps on a phone, the sessions menu otherwise. An app leaves the start of its first row clear for it.
- **Pages.** Every view the app's session offers is a page; the home view is the one it opens on. The app draws its own way between them: it lists `session.views` and goes to one with `session.showView(key)` (`session.shownView` is the one showing), and PiSpark keeps the address. An app with one view needs no navigation. An app that draws none shows its home page only.
- **An app has a session, not a conversation.** PiSpark shows none. An app that wants one places PiSpark's own in its screen, for its session or one it started ([a conversation in a component](extensions.md#a-conversation-in-a-component)); from a session an app started, Back is the app. The session's history is still there (empty unless the app's agent takes a turn; an extension's errors land in it) and opens as an ordinary session.
- **What PiSpark still shows over an app.** A question the app's code asks through Pi's `ctx.ui` is PiSpark's question card, over the app's foot while it is open, since the session it would wait in is not on screen. Something the app's agent raised with you is shown there too, with a link to its session, where it is answered. While the session loads PiSpark says "Opening …". If no page comes (no extension offers the home view, or the session cannot run), it says the app did not open and offers its session, where the reason is. When the reason is an extension that did not load, the frame says which file and the loader's own words (`problem` on the session's row), with paths outside the extension, keys and tokens taken out.
- **Needs you.** A nudge or a notification about an app's own session is named after the app and opens the app.
- **On Apps.** An app is opened from **Apps** (`#/apps`), a screen of its own, as an icon: its mark with its name under it, in a roomy grid where there is room and four across on a phone. The **Apps** row above the sessions opens it, and is there when there are apps or they can be built; it shows a mark when an app needs you. Under the icons, **Being built** lists the conversations apps are built in (App Builder's), which the session list leaves out. New session carries no apps.
- **What its icon says,** read from the session list, so nothing has to run to draw Apps. On its corner: a mark when the app needs you or its last run failed; otherwise how many notes the app left since you last looked at it (its own session's `notes`, which looking clears); otherwise a mark while it works. A home view's own [`badge`](extensions.md#views-of-a-session) shows only with its name among the views, not on the icon. One line, under its name where there is room and read out on a phone: why it needs you or what it is doing, before what the app last noted ([`note`](extensions.md)). The app speaks for its work: the sessions its own session started and the other sessions of its agent, such as its routines' runs. What any of them says (a question, a failed run, a note) opens the app from Now and from a notification, not their conversation. A note from the app is its news: it notifies a device that asked for "An app has news", unless the app is muted in its App info (on every device).
- **Examples.** Under the icons, **Examples** lists the apps PiSpark ships in `plugins/examples/apps/` (in the order `order.json` gives), each with Add: open while the person has no app of their own, folded to its heading once they do. **Add** (`POST /api/examples/<id>/add`) copies the example's folder into the data folder as a new agent named after it, with `"example": "<id>"` in its agent.json; from then on it is the person's own app, and an update of PiSpark leaves it as it is. **Remove** on an example deletes it outright (`POST /api/apps/<id>/delete`: its sessions are put away, its agent removed and its own data folder deleted), since Examples can add it again; other apps are only taken off Apps. Apps marks it **Example** under its icon. The row says Open while that copy is an app; once it is removed from Apps, Add makes a fresh copy. `GET /api/examples` lists them, `GET /api/examples/<id>/icon` serves an example's icon.
- **New app.** Where apps can be built (the bundled App Builder is there and can be used), the icons end with **New app**, and with no apps yet it is the only one. Pressed, it becomes one field where the tile was; the name opens the conversation the app is built in (the `build` [command](session-protocol.md)).
- **The icon's menu.** A right-click, a long press, the menu key or Shift+F10, or the "more" button that shows when the icon is pointed at or focused: **Open**, **Change** (where apps can be built: the conversation the app is changed in), **App info**, **Remove**. What you do to an app lives here and in App info, never inside the app.
- **App info** (`#/app/<agent id>/info`) is the one page about an app, as quiet lines, and needs nothing running. **Health:** whether it runs now and what keeps it running, why it did not load when it did not, its last error, and its recent [log](extensions.md#its-log). **On its own:** its routines, each with its switch, next run and Run now, and whether it stays awake, with Stop. **Activity:** what the app's session started (sessions, processes, schedules) and the other sessions of its agent. **Data:** where its folder is on the computer that runs PiSpark and, for its own folder, how much is in it (`GET /api/apps/<agent id>/data`, counted up to 5,000 files). **Under the hood:** its session, as an ordinary session, and its agent.
- **Remove** takes the app off Apps and stops it running on its own: it takes `home` off the agent's own definition and switches its routines off. Nothing is deleted. The agent, its sessions and its folder are kept; the agent is listed under Agents again, where it can be made an app again (ask App Builder, or set `home` in its `agent.json`) or deleted; **Undo** puts the app back as it was. An app that is one because an agent it builds on names the home view has nothing of its own to remove, and says so.
- **Not an agent to talk to.** An app is not offered where a new session's agent is chosen and is not in the Agents list; its agent's page says **Open app** in place of New session. An app whose agent cannot be used is listed under Agents, so it can be put right. Other sessions of an app's agent (its routines' runs, any from before it was an app) are not in the session list: App info lists them, and search finds them.
- **It shows its new version by itself.** When an app's files change (its extension's code, a component, its instructions), its own session reloads once it is at rest, and the app on screen shows the change. Nobody is asked: an app has no conversation to offer a reload in. While a session works in the app's own folder and is not at rest (its builder, mid-turn), the app waits: the change loads once, when that turn ends or when the builder asks how the app stands ([`host.app`](extensions.md)), not at every file it writes. Any other session of the agent is offered the reload as usual. A change that does not load leaves the app saying it did not open, and the next change that loads brings it back.
- **What it keeps.** An app keeps its data in its own folder and what must stay private in [its keys](extensions.md#keys), not in its session: the session can be replaced, and a reload clears what was only in memory.
- **Where it works.** An app with a `folder` works there (a project app). An app without one has its own folder, `<data folder>/apps/<agent id>/`, made when it is first opened; no `AGENTS.md` is read from it. A session started from Ask with an app's agent works in the folder chosen there.
- **Names.** A session of an app's agent with no title goes by the app's name; a first message, the title tool or `pi.setSessionName` names it as for any session.
- **Inherited** like `folder`, and with the same limits: Default and a session's own layer name none. It is a short key (`A-Z a-z 0-9 _ . : -`, at most 64 characters). It is no part of the setup fingerprint: the agent is the same.

There is no app object, manifest or store: an app is an agent with a home view.

## Sessions use agents live

A session records only which agent it uses; nothing is copied. When its Pi session starts, the session stores a fingerprint of the resolved setup. After any agent change, open sessions whose resolved setup differs show **"The agent changed. Reload to apply it"**; **Reload session** (there, or in the session ⋯ menu) restarts the Pi session from the same transcript. Changes never apply in the middle of a run: asked for while one runs, the reload waits for it to finish. An agent that edits its own agent asks for the reload with `pispark_self` `{action:"reload"}` and is woken with the outcome. The fingerprint covers every file of a skill folder and of an extension folder (`extensions/<name>/`: its code, helpers and Svelte components); a single-file extension is that file. Edits made outside PiSpark, in an editor, count too: the server watches the agents folder. A reload compiles changed components again.

**Editing inside a session** (Details › ⋯ › Edit agent for this session) writes the session's own layer in `sessions/<id>/agent/`, with the same folder shape and the session's agent as its base. The agent itself is unchanged. Closing the panel reloads the session (once the reply is done, if one runs).

Model choice for a new session: the one chosen under the New session composer, else the agent's preferred model (when signed in), else the default. If an extension switches the model with Pi's `setModel`, that model stays attached to this session when reopened. Other sessions, the agent's preference and the workspace default are unchanged.

## Agent page

Agents lists every agent that is not an [app](#app-agents), Default first. An agent's page has a short profile (its name and what it does, edited in place; its kind: Base, Bundled, App or Project; its preferred model, thinking level and working folder; **New session**, or **Open app** for an app), then a tab per kind of resource and **Settings**. The tabs count what's switched on.

- **Instructions, Skills, Prompts** share one layout: a list and the open item. On a phone it's the list, then the item with Back. Each item has a header with where it comes from (Only this agent, Shared · N agents, Bundled, From a parent), an on/off switch and ⋯.
  - **Instructions** are listed in reading order with word counts, and what's off last. "Everything, in order" shows the whole text and each part's share. ⋯ moves the agent's own parts up or down within its own list; inherited parts keep their layer's place.
  - **Skills** show SKILL.md beside **Use when** (its `description`, edited in place) and its other files, which open read-only.
  - **Prompts** read like the slash picker (`/name ‹args›`), with **What it's for** edited in place, and the template beside a preview where you type the arguments and see what it sends.
- **Text** uses the shared Markdown editor (`lib/markdown/MarkdownEditor.svelte`): **Preview** or **Edit**, the whole text as written with its Markdown highlighted. Changes wait for the save bar, which says where saving goes: **Save** for the agent's own file; for a shared one used by other agents, **Save for all** or **Save a copy for this agent**. Inherited and bundled text is read-only until **Make it this agent's own** copies it here, whole (a skill with its scripts and references).
- **Add** is a search dropdown of what's available and not on the agent yet (bundled, the Shared library, the agent's own folder). **Create** starts something new, named in place and saved to the Shared library (and selected here) or for this agent only.
- ⋯ also offers **Move to Shared library** for the agent's own items, and **Delete** (its own file) or **Remove from this agent** (a shared or bundled selection). Inherited items are switched off, not removed.
- **Extensions** list PiSpark's own tools first (**Built in**: Pi's built-in tools, including `codemode` and `tool_search`, on unless switched off, and those of PiSpark's own extension), then each extension with where it comes from and its tools. Opening one lists the tools it gives the agent, each with a switch. Tools are found by loading the agent's extensions without starting a session (cached by the setup's fingerprint); commands and views exist only while a session runs, so they aren't listed. Installing extensions from npm or git is not offered yet.
- **Settings:** what it builds on (Default always first, then the parents; add or remove), its environment, where it's stored, and delete (not Default, not an agent another one builds on).
- **Routines:** `routines: [{id, name, cron, prompt}]` in `agent.json` offers runs on a schedule, each a new session of the agent; inherited like the folder. Each is off until switched on with `routine:<id>` (in App info, in Details of one of its sessions, or when App Builder asks). `hold:<extension>` allows that extension to keep the agent's sessions loaded while no one watches ([hold](session-runtime.md#hold)). Both are ordinary `on`/`off` switches and are off unless switched on.
- **MCP** lists the servers the agent uses, each with where it comes from ("From Settings" for one set up in **Settings › Extensions & MCP**, which every agent uses while it's on there) and a switch for this agent. Addresses, sign-in and how tools are reached are set in Settings.

Switches and settings save immediately; text saves from the save bar. Saves are revision-checked against the file's hash: if the file changed elsewhere, the save is refused and the latest version is shown. A session's own layer (Details › ⋯ › Edit agent for this session) is edited with the same tabs, saving to that session only ("Only this session", "Make it this session's own"); it has no profile or settings.

## HTTP

All endpoints use the shared loopback Host/Origin/Fetch Metadata guard and exact JSON keys. A target is `{ "agent": id }` or `{ "session": uuid }`.

| Endpoint                            | Body → result                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/agents`                   | → `{agents: AgentSummary[]}`, Default first; each has `folder` when it is a project agent and `home` when it is an app agent                                                                                                                                                                                                                                                      |
| `POST /api/agents/read`             | `{target}` → `AgentView` (definition, revision, layers, resolved items and tools, settings, folder and home; `error` when unresolvable). Each item's `path` is inside where its file lives (its layer, the Shared library or `plugins/`); a skill lists its other `files`; a shared item has `usedBy`, how many agents select it themselves (not counting agents that inherit it) |
| `POST /api/agents/resources`        | `{target, type}` → `{resources}`, the eligible local, shared, and bundled resources; shared ones with `usedBy`                                                                                                                                                                                                                                                                    |
| `POST /api/agents/resource/select`  | `{target, type, reference, on, expectedRevision}` → `{revision}`. Saves or removes the direct selection                                                                                                                                                                                                                                                                           |
| `POST /api/agents/resource/copy`    | `{target, type, name, from, expectedRevision}` → `{revision}`. Copies an item whole (a skill or extension folder with all its files) from `from` (`{library: "shared" \| "bundled"}` or another layer) into this layer and selects it there, where it replaces the original by name. `exists` when this layer already has one                                                     |
| `POST /api/agents/resource/promote` | `{target, type, name, expectedRevision}` → `{revision}`. Moves one of the agent's own items (its file or folder) into the Shared library and turns `local:<name>` into `shared:<name>`; agents built on it keep it. `exists` when the library already has that name                                                                                                               |
| `POST /api/agents/create`           | `{name, description?, base?}` → `{id, revision}`                                                                                                                                                                                                                                                                                                                                  |
| `POST /api/agents/save`             | `{target, expectedRevision, definition}` → `{revision}`; `""` creates a session's layer                                                                                                                                                                                                                                                                                           |
| `POST /api/agents/delete`           | `{id}`                                                                                                                                                                                                                                                                                                                                                                            |
| `POST /api/agents/file/read`        | `{target, path}` → `{text, revision}`; `target` may also be `{library: "shared" \| "bundled"}`                                                                                                                                                                                                                                                                                    |
| `POST /api/agents/file/write`       | `{target, path, expectedRevision \| null, text}` → `{text, revision}`; `target` may also be `{library: "shared"}`, which changes the file for every agent that selects it and selects nothing                                                                                                                                                                                     |
| `POST /api/agents/file/delete`      | `{target, path, expectedRevision}`; a skill is removed with its folder                                                                                                                                                                                                                                                                                                            |

Editable paths are `instructions/<name>.md`, `prompts/<name>.md` and `skills/<name>/SKILL.md`; any other file in a skill's folder can be read. Reordering a layer's instructions is a `save` with its `resources.instructions` in the new order. Failures are `{error, requestId, detail?}` with safe codes; details are agent IDs, never file contents.

## Trust

Agents can enable tools, extensions and commands, and extensions are ordinary Pi extensions running in the server process with the user's permissions. Extension data folders are a convention, not a sandbox. This is a trusted single-user local app; keep it on loopback.
