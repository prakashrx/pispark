# Sessions

A session is one conversation with an agent, working in a folder on the computer PiSpark runs on. It keeps going when you close the browser, and you can run as many as you like at once.

## Start one

Press **New session** (the pencil at the top of the sidebar). Under the message box, choose:

- **Folder:** where the agent works. It's a folder on the computer running PiSpark, not on the device you're using. PiSpark remembers the folders you pick.
- **Agent:** **Default** is a capable all-rounder. Pick another for a job you've set one up for. See [Build an agent](agents.md).
- **Model:** one of the models you chose in Settings. Thinking, how hard the model works before it answers, is set in the same list.

Then type and send. The session names itself from your first message. Rename it any time from its **⋯** menu.

## In the message box

- **Attach files** with **+**, or paste or drag them in. On a phone you can take a photo. Up to 20 files of 100 MB each per message.
- Type **@** to point at a file or folder in the session's folder.
- Type **/** to run a prompt or a command. `/compact` shortens a long conversation, and `/clear` starts fresh with the same setup.
- With the Voice extension, a microphone appears beside Send. See [Extensions and tools](extensions.md).
- Press the pencil on a message you sent to change it and go again. The first answer stays as another version.

While the agent works, **Send** becomes **Stop**.

## Your sessions

The sidebar lists your sessions by when they were last active: **Today**, **Yesterday**, **This week**, **Older**. Each says how it stands, in words:

- **Working:** it's on it.
- **Needs you:** it asked you something. The question waits above the message box.
- **Failed** or **Interrupted:** the last reply didn't finish, because something went wrong or PiSpark restarted. Open it to retry or carry on.
- **Bold with a dot:** something new since you looked.

**Search** finds sessions by name. When you're done with one, **Archive** it from its **⋯** menu, or with a long press on a phone. Archived sessions wait at the bottom of the list, where you can restore or delete them.

PiSpark's mark at the top of the sidebar sums it all up. It sparkles while anything works, and shows a count when sessions wait for you. Press it for **Now**: what waits for you, what didn't work, and what finished while you were away.

## When the agent asks you

Agents ask before doing things that matter: a yes or no, a choice, or a few words. The question shows above the message box, the session says **Needs you**, and with notifications on, your phone tells you too. PiSpark always asks before an agent schedules something, opens a port to your devices, starts a conversation for you or reads sessions in another folder.

## Files

Each session has its own files folder for what you attach and what the agent makes for you: reports, pictures, data. Open them under **Details** (the ⓘ in the session's top bar) › **Artifacts**. Pictures, PDFs, documents and code show in place, audio and video play, and everything has **Download**. A file the agent mentions in its reply opens with one click.

## Later, and on repeat

Ask the agent to do something later or every so often: "every weekday at 9, check the build and tell me what broke". It proposes the schedule, and nothing is set until you say yes. You can also add one yourself under **Details** › **Started here** › **+**.

A schedule can run in the same session, or start a new session under it each time to keep the conversation clean. Times follow the clock of the computer PiSpark runs on. To stop everything that runs on its own for a while, use **Pause all** in **Settings › Background**.

## Work in the background

Agents can start long jobs, like a build, a test run or a website to try, and carry on while they run. Each shows as a line in the conversation with its output and **Stop**. **Now** lists everything running in the background.

An agent can also hand a task to a helper session and keep going. The helper shows as a line in the conversation, and you can open it, talk to it or stop it.

## Context

Models can only read so much. When a conversation gets long, PiSpark summarizes the earlier part so the agent can carry on. **Details** shows how full it is, and **Compact** does it now. Forking (**⋯** › **Fork session**, or **Fork from here** on a reply) starts a new session from the same conversation, to try something else without losing your place.
