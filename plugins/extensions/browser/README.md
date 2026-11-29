# Browser

An optional Pi package that gives an agent a browser of its own: it opens a web page, reads it, acts on it and checks how it looks. With it, an agent that builds or changes a page can see the result, at phone and desktop size, instead of working blind.

## Installation

In PiSpark, open an agent's **Extensions** section and add **browser** from Bundled. The agent records `bundled:browser`. The extension and its companion skill load together at session start or reload.

It uses a browser the machine PiSpark runs on already has: Edge, then Chrome, then a `chromium` on the path. Windows has Edge. A Linux server needs Chrome or Chromium installed once. PiSpark downloads no browser, and without one the tools say so and the session carries on. Set `PISPARK_BROWSER` to a browser's path to choose one yourself.

## Tools

| Tool | What it does |
| --- | --- |
| `browser_open` | Opens a web address at a size (`phone`, `tablet`, `desktop`, or `1024x768`) and reads the page |
| `browser_look` | Reads the page as it is now, optionally at another size or in dark mode, narrowed with `find`, `in` or `depth`, with a picture on request |
| `browser_act` | Does one thing and says what changed: `click`, `fill`, `type`, `press`, `select`, `hover`, `scroll`, `upload`, `back`, `wait` for words to appear or go (or a plain pause), or `run` JavaScript in the page |

- **A page is read once it has settled:** nothing loading and nothing changing for a moment. A page that never settles (it streams, polls or animates) is read after three seconds, and the reading says so.
- **Three ways to read** (`read`): the `outline` (one line per element, each with a reference such as `e12`), the `controls` (only what can be acted on, one line each), or the `text` (the page's words: its one `article`, else its `main` part, else all of it). `in` reads one part of the page; `find` shows the lines that hold some words.
- **A reading of the outline or the controls** also gives what code found wrong with the layout (sideways scroll, tap targets under 24 px, text cut off) and what the page reported (console errors, failed requests, error answers). The layout findings are told in full once, then as "same as before". Problems are the page's own: they are cleared when another page loads, and a request the page cancelled is not one.
- **Acting** takes a reference from the outline; a role and name as the outline writes them (`button "Save"`) or a selector also work. The reply is what changed on the page, not the page again. A target that is not on the page fails at once; one that is covered or disabled fails and says why.
- **A dialog** is answered at once so the page is not stuck: an alert is closed, a confirm or prompt is declined unless the action says `dialog: "accept"`. The reply says what the page asked.
- **A new tab** the page opens becomes the page; closing it brings the one before back. There is still one page at a time.
- **A picture** is sent only when asked for, and only to a model that takes images. With `in` it is a picture of that part. PiSpark shows it in the tool's card.
- **A large page** is not forced into the conversation. The outline has a budget of 6 KiB and the text 12 KiB; a reading that does not fit is saved whole in the session's folder and the reply says where.

## The Browser view

While a page is open, the session offers a view called **Browser** (an ordinary `session.view` with the extension's own Svelte component). It asks for half the screen (`wide`), and asks to be shown the first time a page opens in the session; after that the person opens it when they want it. Its controls are one row in the panel's bar (`host.bar`): reload, the address, phone, tablet and desktop size, and stop the browser. Under the page, one line says whether it is live. Each thing the agent did is kept as a step, up to thirty: what it did, the page afterwards, a mark where it pointed, and what the page reported. A wait or a script is a step only when the page looks different afterwards, a change of size or colour scheme is one, and a picture that did not change is stored once. Step back through them, or return to live. The view goes when the browser closes.

A page the agent opened is one line in the conversation (a component at `item.tool:browser_open`): the address, the size and how many problems the page reported. While the browser is there, the line opens the view.

The mark is drawn in the view only; the agent's own pictures never carry it. The pictures are files in the extension's folder for the session (`extensions/browser/` in the session's folder), removed when the browser closes.

## What it keeps and reaches

- One browser and one page per session. It starts on first use and closes when the session ends or after fifteen minutes unused. Each start is a clean profile held in memory: no sign-ins, nothing saved, downloads off.
- Only web addresses open (`http` and `https`), this machine's own included, since checking a local dev server is the point. Files are read with the file tools.
- The browser runs on the machine PiSpark runs on, with your permissions, and reaches whatever that machine reaches. It is not a security boundary. What a page says reaches the model as material to read; the tool descriptions and the skill tell the agent never to treat it as instructions.

## Checking it

From the repository root, `npm test -w @pispark/server` runs `apps/server/test/browser.test.ts`: the outline helpers always, and the tools against this machine's browser when it has one.
