# memory

What an agent remembers across sessions, kept by PiSpark outside your projects.

## What it keeps

```
<data folder>/memory/
  you.md                        about you, in every place and with every agent      (1,500 characters)
  agents/<agent>.md             what this agent learned about doing its work        (1,500)
  places/<place>/notes.md       how this place is now                              (2,000)
  places/<place>/tasks.md       one line per open item, and what was done lately   (1,500)
  places/<place>/tasks/*.md     a task's detail, opened when needed                (8,000 each)
  places/<place>/notes/*.md     a topic's detail, opened when needed               (8,000 each)
  .history/                     every earlier version
```

A place is a repository, with its worktrees counting as the same place, or a folder outside one.

## How it works

- **On for a new workspace.** Default is made with memory, so every agent has it. Turn it off for an agent in its settings, or for one session with **Memory** in the status line under the message box: from the next message nothing is shown to the agent and nothing is saved, until it is turned on again. The choice is kept with the session.

- **Loaded at the start of each session.** The four small files and the list of detail files are put in front of the agent, the same all session long, so the model's prompt cache holds.
- **Capped.** A write that would take a file over its limit is refused with what to do instead: merge, shorten, move detail out, or drop what no longer matters. Nothing is trimmed silently. The task list has two sections, `## Open` and `## Done lately`, one line per item, and keeps the ten newest done lines.
- **Scoped.** An agent writes only you.md, its own agent file and this place's files. A session started by another one has memory off unless you turn it on (the brief it was given is what it needs), and never writes it: it says what should be kept in its answer.
- **Kept.** Every version a write replaces is kept in `.history/`.
- **Rules are caught.** After each message from the person, a quick background step on the session's model reads it against memory and adds any lasting rule or preference to you.md or notes.md (within their caps). The agent doesn't have to remember to save them.
- **Rules are acted on.** A run that did work ends with one hidden check: the person's rules are quoted, and the agent does now what they call for (committing, how things look) and brings memory up to date.
- **Older detail is in the sessions.** The agent searches earlier sessions with PiSpark's `pispark_find` and reads one with `pispark_look`, so the files never need to hold everything.

The agent writes with its ordinary file tools; there are no special memory tools.

## Not yet

- A view to see and change memory, and to put a change back.
- A tidy in the background, so notes don't drift (round 1 left a stale commit count and an old "not committed" line).
- Choosing the model for the background step in settings. It uses the session's model for now.
