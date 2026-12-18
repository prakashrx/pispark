# Examples

Small, complete examples of what PiSpark adds to Pi. Pi's own examples cover tools, commands and events; these cover the PiSpark side, written the way PiSpark's own extensions are.

## Apps (`apps/`)

Offered on Apps under **Examples**: adding one copies it into the data folder as the person's own app ([agents](../../docs/agents.md#app-agents)).

| App | What it shows |
| --- | --- |
| `receipts` | A photo from the phone (`host.put` into a writable folder), read by the app's own model (`ctx.modelRegistry.complete` with an image); data as a file in the app's folder |
| `research-desk` | Helper sessions started from code (`pispark.sessions.start`, each `wait`), shown live with `<host.Conversation>`; a pipeline that picks up again after a reload; two pages with the app's own navigation |
| `daily-brief` | A routine (`routines` in agent.json) running a command with no model turn, plain code for the fetching and the model for the choosing, `pispark.note` for its line on Home, a file watched for what another session wrote |
| `board` | The person and the agent changing the same thing through one set of functions (tools and `calls`), with PiSpark's conversation placed under the board |

## Extensions (`extensions/`)

Each is a folder extension: copy one into an agent's `extensions/` folder and select it.

| Extension | What it shows |
| --- | --- |
| `hello` | The one import (`extension((pi, pispark) => …)`) and a panel in Details |
| `counter` | State saved with `pi.appendEntry` and restored on `session_start`; `calls` and `update` |
| `tic-tac-toe` | A whole view: `session.view`, `host.bar`, a badge, `ask()` from a command; a tool and a click sharing one function |
| `dice` | Your own card for your own tool (`item.tool:`, with progress) and for your own messages (`item.custom:`) |
| `csv-table` | Drawing a fenced block (`markdown.fence:csv`) |
| `drop-files` | Files from the browser: `writable`, `host.put`, then `host.call`; a tool for the agent to find them |
| `site-check` | Settings in `package.json` (text, choice, secret), flags read when used, a timer stopped by `pispark.signal`, `pispark.log`, a status chip |
| `debate` | Sessions started from code and waited for without a model turn, `onArrival`, a view of `session.started` |
| `read-aloud` | Models of other kinds (`pispark.models.speak`) with no key of the extension's own; an action beside Send |

## What every example does

- Registers its tools when it loads, and does session work in `session_start`.
- Keeps state where it belongs: the transcript for what follows the conversation, the session's folder for files, an app's own folder for an app's data.
- Says what went wrong in words, and has an empty state.
- Lays out for the width it is given, works by keyboard, and never shows state by colour alone.
- Uses PiSpark's theme colours, or, for an app, its own look carried through.
- Keeps secrets out of props, logs and the conversation.
