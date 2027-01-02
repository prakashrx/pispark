# Browser

An optional Pi package that gives an agent a browser of its own: it opens a web page, reads it, acts on it and checks how it looks. With it, an agent that builds or changes a page can see the result, at phone and desktop size, instead of working blind.

## Installation

In PiSpark, open an agent's **Extensions** section and add **browser** from Bundled. The agent records `bundled:browser`. The extension and its companion skill load together at session start or reload.

It uses a browser the machine PiSpark runs on already has: Edge, then Chrome, then a `chromium` on the path, then the Chromium Playwright downloads for itself (`npx playwright install chromium`; the version it expects, else the newest one in its cache). Windows has Edge. A Linux server needs Chrome or Chromium installed once. PiSpark downloads no browser, and without one the tools say so and the session carries on. To choose one yourself, set **Browser** to its path in the agent's Extensions › browser settings (`PISPARK_BROWSER` in the server's environment works too).

## Tools

| Tool           | What it does                                                                                                                                                                                                        |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `browser_open` | Opens a web address at a size (`phone`, `tablet`, `desktop`, or `1024x768`) and reads the page                                                                                                                      |
| `browser_look` | Reads the page as it is now, optionally at another size or in dark mode, narrowed with `find`, `in` or `depth`, with a picture on request, of the window or the whole page, sent or saved to a file                 |
| `browser_act`  | Does one thing and says what changed: `click`, `fill`, `type`, `press`, `select`, `hover`, `scroll`, `drag`, `upload`, `back`, `wait` for words to appear or go (or a plain pause), or `run` JavaScript in the page |

- **A page is read once it has settled:** nothing loading and nothing changing for a moment. A page that has just loaded is given a little longer. A page that never settles (it streams, polls or animates) is read after three seconds, and the reading says so. What a page does on a timer cannot be seen coming, so one that fills itself in well after it loads is read before it has.
- **Three ways to read** (`read`): the `outline` (one line per element, each with a reference such as `e12`), the `controls` (only what can be acted on, one line each), or the `text` (the page's words: its one `article`, else its `main` part, else all of it). `in` reads one part of the page; `find` shows the lines that hold some words.
- **A phone is a phone.** A window as narrow as a tablet (768 px) or less is a touch device with a phone's sharpness, and tells sites it is a phone, so they send the page a phone gets: touch rules (`pointer: coarse`) apply, and a page wider than the screen is shown small, as a real phone shows it. A window is touch or not from its start, so changing between the two moves the page to a new window, with its cookies and storage, and loads it again; the agent is told.
- **What a site refused is told**: an error answer to the page itself, or a 401, 403 or 429 to something the page asked its own site for. Such a page often shows "no results" instead of an error.
- **A page someone is building** (an address on this machine or its network, or any opened with `checks: true`) is also checked: a reading of the outline or the controls gives what code found wrong with the layout (a page laid out wider than a phone's screen, sideways scroll, tap targets under 24 px, text cut off) and what the page reported (console errors, failed requests, error answers). The layout findings are told in full once, then as "same as before". Problems are the page's own: they are cleared when another page loads, and a request the page cancelled is not one.
- **A dialog, list or menu over the page is what is read**, when most of what is behind it cannot be used. Opening one tells what is in it; closing it tells what changed on the page since before.
- **Acting** takes a reference from the outline; a role and name as the outline writes them (`button "Save"`) or a selector also work. `click` and `drag` also take a point of the window (`120,300`), for a canvas or a map. The reply is what changed on the page, not the page again. A target that is not on the page fails at once; one that is covered or disabled fails and says why.
- **A dialog** is answered at once so the page is not stuck: an alert is closed, a confirm or prompt is declined unless the action says `dialog: "accept"`. The reply says what the page asked.
- **A file** the page sends, or that an address turns out to be, is saved in the extension's folder for the session and the reply says where. One that takes over a minute is given up.
- **A new tab** the page opens becomes the page; closing it brings the one before back. There is still one page at a time.
- **A picture** is sent only when asked for, and only to a model that takes images. With `in` it is a picture of that part, with `full` of the whole page. PiSpark shows it in the tool's card. `save` writes one to a `.png` or `.jpg` file in the working folder instead, to keep or to show the person.
- **A large page** is not forced into the conversation. The outline has a budget of 6 KiB and the text 12 KiB; a reading that does not fit is saved whole in the session's folder and the reply says where.

- **Before something is sent** to a site on the web, the person is asked (`sending.ts`): see below. `browser_hand_over` gives the person the page for what only they can do.

## Asking, and handing over

**Before a form or a file goes to a site**, the conversation shows what goes, field by field, with pictures as pictures, and to which site: **Send**, **Don't send**, or **Always send to this site**. What counts is read from the page before the click or Enter: a form with something typed into it, a file chosen, a button that says it pays or orders, and, outside a form, a button whose English words say it sends ("Send", "Post", "Book") near something typed. A search, a form sent as an address (`method="get"`) and a form the page itself would not let go yet do not ask. Nor does a page on this machine or its network. A password is never shown. Afterwards "Sent to …" stays in the conversation and unfolds to what went.

Sites the person always sends to are the extension's list setting, **Sends without asking**. **Ask next time**, beside what was sent, takes one back.

It is a courtesy, not a security boundary: a script the agent runs in the page, or a button that sends without saying so, goes without a question.

**A sign-in, a code or a robot check** is the person's (`browser_hand_over`). The conversation shows the page with what to do, and a tap opens it. The agent carries on by itself once they are through (`through.ts`): the page asked for a password, a code or a check and no longer does. What can't be told that way, they say with **Done**; to say no, they write a message. While it is theirs, no step or picture is kept and the agent is told only how it ended. A password left in a field is cleared before the agent reads the page. The browser stays awake while it waits.

**A password** typed on a page is never in what the agent reads of it, whoever typed it: its field says `••••••••`. A script the agent runs could still read it.

**With fingers**, two zoom the page and one moves it, and a field that is tapped is typed into where it is, with the phone's own keyboard.

## The Browser view

**In the conversation.** A stretch of browser calls is one thing (`group` at `item.tool:browser_*`, `InChat.svelte`). While the agent works it is a small live picture with what the agent is doing, in the agent's own words (the tools' `doing`); a tap opens the page. When the picture is scrolled away, one line above the reply box shows the page instead, so there is never more than one live picture. Afterwards the stretch folds to "Browsed bunnings.com.au", which opens the page, beside "5 steps", which unfolds to them as pictures.

**The page.** From the first page a session opens, it has a view called **Browser** (a `session.view`). It never opens by itself. The person opens it from the picture, from the line, or by typing `/browser`, or `/browser localhost:5173` to open an address themselves. On a phone it rises as a sheet (`sheet`); on a wider screen it takes half of it (`wide`). Its bar says whose turn it is and holds the one thing to do about it. Behind ⋯: the address, back, reload, point, open in their own browser, page size, looking back through the steps, and sleep.

**Page size.** A first page opens to fit the person's screen: on a phone, the phone's own width; otherwise desktop. The conversation says how large the screen is each time they send something from it. The agent gives a size only when it matters, such as checking a page it builds.

**Steps.** Each thing done to the page is kept as a step: what was done, the page afterwards, a mark where it happened, and what the page reported. The view goes back through the last thirty. A wait or a script is a step only when the page looks different afterwards, a change of size or colour scheme is one, and a picture that did not change is stored once.

**The person can use the page.** A click, typing, and scrolling on the live picture go to the page. It goes as it happens, over an open line (`line.ts`): pressing, holding and dragging too. All they do in one go is one step, "You used the page", and the agent's next reading starts with what they did since it last looked. A question the page asks of the person's click (a confirm) is put to the person as Yes or No. Tab and Escape stay with PiSpark, so the keyboard is never trapped in the page.

**Taking turns** (`turns.ts`). The person comes first. When they press or type, the agent finishes what it is in the middle of and waits: three seconds after their last touch, ten once they are in a field, or until they close the page. Scrolling doesn't stop it. **Pause** keeps it waiting until **Carry on**, or until it is given new work. If they changed something it had not seen, what it was about to do is not done: it is told, and reads the page again. Its pointer shows where it is about to act.

**The person can point.** While pointing, a tap on the page outlines what is there and adds a reference to the reply draft, such as `[button "Save" · #save · localhost:5173/orders]`: what the outline calls it, a selector that finds it again, the page, and the source file and line when the page records them (Svelte's development builds do). Several can go in one message.

**Sleep.** A browser left unused for fifteen minutes, with nobody watching it, closes and gives its memory back (about 370 MB for one page). The view stays, with the page as it last looked and its steps. Any use wakes it at the same address: the person's, or the agent's. Waking loads the page again, so anything unsaved in the page is gone; the agent is told. While the view or the small picture is on screen it says so every fifteen seconds; the view also keeps the browser awake. The page shows live only then: with neither on screen, or the tab hidden, the live pictures stop within about forty seconds, and the steps are still kept.

The marks are drawn in the view only; the agent's own pictures never carry them. The pictures are files in the extension's folder for the session (`extensions/browser/` in the session's folder), so the conversation can show the steps later. The newest two hundred are kept; the live picture goes when the session ends.

## What it keeps and reaches

- One page per session, in a window of the session's own. Every session's window is in the same browser, because a browser is heavy (about 330 MB with one page) and another window is not (about 130 MB). A window is a private profile held in memory: its own cookies, storage and cache, no sign-ins, nothing saved. Sessions share the browser's memory and nothing else. The window opens on first use, sleeps after fifteen minutes unused, and closes when the session ends; the browser closes with its last window.
- Only web addresses open (`http` and `https`), this machine's own included, since checking a local dev server is the point. Files are read with the file tools.
- The browser runs on the machine PiSpark runs on, with your permissions, and reaches whatever that machine reaches. It is not a security boundary. What a page says reaches the model as material to read; the tool descriptions and the skill tell the agent never to treat it as instructions.

## Checking it

From the repository root, `npm test -w @pispark/server` runs `apps/server/test/browser.test.ts` (the outline helpers, always) and the `browser-*.test.ts` files beside it (the tools, against this machine's browser when it has one).
