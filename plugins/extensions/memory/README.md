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

- **Loaded at the start of each session.** The four small files and the list of detail files are put in front of the agent, the same all session long, so the model's prompt cache holds.
- **Capped.** A write that would take a file over its limit is refused with what to do instead: merge, shorten, move detail out, or drop what no longer matters. Nothing is trimmed silently. The task list has two sections, `## Open` and `## Done lately`, one line per item, and keeps the ten newest done lines.
- **Scoped.** An agent writes only you.md, its own agent file and this place's files. A session started by another one reads memory but doesn't write it: it says what should be kept in its answer.
- **Kept.** Every version a write replaces is kept in `.history/`.
- **Reminded once.** A run that did work without saving anything gets one hidden reminder at its end.
- **Older detail is in the sessions.** The agent searches earlier sessions with PiSpark's `pispark_find` and reads one with `pispark_look`, so the files never need to hold everything.

The agent writes with its ordinary file tools; there are no special memory tools.

## Not yet

- A view to see and change memory, and to put a change back.
- Upkeep in the background (a tidy when a file nears its cap), on a model chosen in its settings.
