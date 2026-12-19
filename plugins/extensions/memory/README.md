# memory

What your agents remember across sessions. A new workspace has it on for every agent (Default lists `bundled:memory`); an existing one can add it to Default or to any agent.

## The rule

> **A session remembers you, and what its own agent knows.**

- **You** (`you.md`): your rules, taste and preferences. Every agent reads it.
- **The agent's own memory**: what this agent knows, its open items, and the procedures it learned. It sits inside the agent's folder, beside its instructions and skills, and no other agent reads it.

Which agent matters; the folder a session works in doesn't. An agent built on another inherits its setup, never its memory: it starts with a memory of its own. If one agent's memory gets crowded because it covers too much, make a separate agent for that area. Facts every agent working in a repository should know belong in that repository's `AGENTS.md`.

## What it keeps

```
<data folder>/memory/
  you.md                                   your rules and preferences                   1,500 characters
  .history/                                every earlier version
<data folder>/agents/<agent>/memory/
  notes.md                                 what this agent knows                        2,000
  tasks.md                                 ## Open and ## Done lately, a line per item  1,500
  tasks/<name>.md, notes/<name>.md         detail, opened when needed                   8,000 each
  skills/<name>/SKILL.md                   procedures it learned                        8,000
```

A built-in agent (App Builder, Agent Builder) keeps its memory at the same place in your data folder. An app's memory is inside its own agent folder. Deleting an agent deletes its memory with it.

## How it works

- **Loaded at the start of each session.** `you.md`, the agent's `notes.md` and `tasks.md`, and a list of its detail files go into its instructions under "Memory", with their paths, and stay the same until the session compacts, also when it opens again, so the model's prompt cache holds and the memory isn't sent twice. A change shows in a new session, after a compaction, or after **Reload session**. The agent's skills load like any other skill: it sees each one's name and description, and opens it when it is needed.
- **Written with ordinary file tools.** There are no memory tools. Every write into memory is checked first:
  - a write over a file's limit is refused, with what to do instead (merge, shorten, move detail out), and nothing is trimmed silently;
  - the task list keeps its two sections, one line per item, and the ten newest done lines;
  - a skill needs its name (the folder's) and a description of what it does and when to use it;
  - only `you.md` and the agent's own memory can be written: never another agent's, nor the history.

  Every version a write replaces is kept in `.history/`.

- **Your rules are caught.** After each message of yours, a short background step on the session's model reads it against memory and adds any lasting rule or preference to `you.md`, or a fact about the agent's work to its `notes.md`. The agent doesn't have to remember to save it.
- **Your rules are acted on.** A run that did work ends with one hidden check: the agent goes over your rules (already in its brief; only rules added since the session began are quoted), does now what they call for (committing, how things look), and brings memory up to date.
- **Kept true.** After a run that saved something, a background tidy fixes lines in the agent's notes and tasks that newer lines contradict. It keeps history, and won't shrink a file by more than half.
- **Procedures become skills.** When you ask an agent to remember how to do something, or it follows the same steps a second time, it writes a skill into its own memory, and fixes one that turned out wrong.
- **Older detail is in the sessions.** The files never need to hold everything: the agent searches earlier sessions with `pispark_find` and reads one with `pispark_look`.

## Settings, and switching it off

Memory's settings are in Settings › Extensions & MCP (every agent) and on an agent's Extensions tab (that agent), or in `agent.json` under `extensionSettings.memory`. An app can also give them to the sessions it starts, in the agent it starts them with.

| Setting | What it does |
|---|---|
| **On in new sessions** (`memory-new-sessions`, default on) | Off: the agent's sessions start without memory, until Memory under the message box turns it on. |
| **Started by another session** (`memory-started-sessions`: `Off`, `Read`, `Read and write`; default `Off`) | What a session another one starts gets. Off: no memory unless the person turns it on, and then only to read. Read: loaded, not changed. Read and write: it keeps its agent's own memory up to date, as an app's helpers do. |
| **Additional files** (`memory-additional-files`) | More of the agent's own detail files (`notes/people.md, tasks/trip.md`) to load in full in every session, up to 16,000 characters together. Anything outside the agent's own memory is ignored. |

- **For one session:** **Memory** in the status line under the message box. From the next message nothing is shown to the agent and nothing is saved, until you turn it on again; the choice is kept with the session.
- **For an agent:** switch the extension off in that agent's settings.
- **A session another one started never changes you.md, and nothing in it is taken as your rules:** what it was told came from the session that started it, not from you. With Read or Off it says in its answer what should be kept.

## Cost

With memory on, each message of yours of 16 characters or more makes one small extra model call (catching rules), and a run that saved something makes one more (the tidy), both on the session's model.

## Not yet

- A view to see and edit memory, and to put a change back from the history.
- A choice of model for the background steps.
