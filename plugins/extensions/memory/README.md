# memory

What your agents remember across sessions, kept by PiSpark outside your projects. A new workspace has it on for every agent (Default lists `bundled:memory`); an existing one can add it to Default or to any agent.

## Two scopes

| Scope       | What it holds                                                                               | Seen by                           |
| ----------- | ------------------------------------------------------------------------------------------- | --------------------------------- |
| **You**     | how you like things done: your rules, taste, preferences, and procedures that hold anywhere | every agent, in every place       |
| **A place** | how a project is now, what is open, and its own procedures                                  | every agent working in that place |

What belongs to one agent's role stays with that agent: its instructions, skills and settings, on its agent page. Memory doesn't keep a copy.

A **place** is the repository a session's folder is in, with all its worktrees counting as the same place, or the folder itself outside a repository. A session loads **you** and **its place**, nothing else: work in `D:\dev\shop` never sees what was kept for `D:\dev\blog`.

## What it keeps

```
<data folder>/memory/
  you.md                                   your rules and preferences                    1,500 characters
  skills/<name>/SKILL.md                   a procedure for every place                   8,000
  places/<place>/
    place.json                             which folder this is, and its git remote      (kept by memory)
    notes.md                               how this place is now                         2,000
    tasks.md                               ## Open and ## Done lately, a line per item   1,500
    tasks/<name>.md, notes/<name>.md       detail, opened when needed                    8,000 each
    skills/<name>/SKILL.md                 a procedure for this place                    8,000
  .history/                                every earlier version
```

A place's folder is named after the project's own folder (`places/pispark/`); a second project with the same name gets `pispark-2`. If a repository moves, its git remote says it is the same place, and its memory follows it.

## How it works

- **Loaded at the start of each session.** `you.md`, the place's `notes.md` and `tasks.md`, and a list of its detail files go into the agent's instructions under "Memory", with their paths, and stay the same all session so the model's prompt cache holds. Skills load like any other skill: the agent sees each one's name and description, and opens it when it is needed.
- **Written with ordinary file tools.** There are no memory tools. Every write into the memory folder is checked first:
  - a write over a file's limit is refused, with what to do instead (merge, shorten, move detail out), and nothing is trimmed silently;
  - the task list keeps its two sections, one line per item, and the ten newest done lines;
  - a skill needs its name (the folder's) and a description of what it does and when to use it;
  - only this session's scopes can be written: never another place's memory, nor history.
    Every version a write replaces is kept in `.history/`.
- **Your rules are caught.** After each message of yours, a short background step on the session's model reads it against memory and adds any lasting rule or preference to `you.md`, or to the place's notes when it only concerns that project. The agent doesn't have to remember to save it.
- **Your rules are acted on.** A run that did work ends with one hidden check: your rules are quoted, and the agent does now what they call for (committing, how things look) and brings memory up to date.
- **Kept true.** After a run that saved something, a background tidy fixes lines in the place's notes and tasks that newer lines contradict. It keeps history, and won't shrink a file by more than half.
- **Procedures become skills.** When you ask an agent to remember how to do something, or it follows the same steps a second time, it writes a skill: in the place's `skills/` when it is about that project, in `skills/` when it holds anywhere. A skill that turns out to belong to one agent's role moves into that agent (`agents/<agent>/skills/`) after the agent asks you once; an agent's skill that holds for any agent can move into memory.
- **Older detail is in the sessions.** The files never need to hold everything: the agent searches earlier sessions with `pispark_find` and reads one with `pispark_look`.

## Switching it off

- **For one session:** **Memory** in the status line under the message box. From the next message nothing is shown to the agent and nothing is saved, until you turn it on again; the choice is kept with the session.
- **For an agent:** switch the extension off in that agent's settings.
- **Sessions started by another session** work without memory unless you turn it on: the brief they were given is what they need. They never write it, and say in their answer what should be kept.

## Cost

With memory on, each message of yours of 16 characters or more makes one small extra model call (catching rules), and a run that saved something makes one more (the tidy), both on the session's model.

## Not yet

- A view to see and edit memory, and to put a change back from the history.
- A choice of model for the background steps.
