# Updates, backup and uninstall

## Updates

PiSpark checks for a new version once a day. When one is out, the sidebar and **Settings › About** say so. Press **Update**: PiSpark restarts on the new version in a few seconds, and your sessions, drafts and open windows carry on.

- If something is running, such as a reply or a background job, PiSpark tells you what, and offers **Update when idle** or **Update now**.
- If a new version doesn't start, PiSpark goes back to the one you had, and says why in **Settings › About**.
- Switch on **Install automatically** in **Settings › About** to update by itself whenever nothing is running. It's off at first.

**Channel:** **Stable** gets tested releases. **Latest** gets every change as soon as it's made, so you see new things first and meet the odd rough edge. Switching from Latest back to Stable keeps your version until a newer Stable comes out.

[What's new](https://github.com/prakashrx/pispark/releases) lists every release. **What's new** in **Settings › About** shows the notes for the version you have.

## The `pispark` command

PiSpark starts with your computer. To control it from a terminal:

| Command | What it does |
| --- | --- |
| `pispark open` | Opens PiSpark in your browser |
| `pispark status` | Says whether it's running, and where |
| `pispark stop` / `pispark start` | Stops it, or starts it again |
| `pispark restart` | Restarts it |
| `pispark update` | Checks for an update and installs it now |
| `pispark logs` | Shows the latest lines of its log |
| `pispark pair` | Shows a code to pair a device |

On Windows, PiSpark also has an icon by the clock to open, update, restart or quit it.

## Where your things are

Everything you make in PiSpark lives in one folder:

| | Windows | Linux |
| --- | --- | --- |
| Your data: sessions, agents, apps, settings, sign-ins | `C:\Users\<you>\.pispark` | `~/.pispark` |
| The program | `%LOCALAPPDATA%\Programs\PiSpark` | `~/.local/share/pispark` |

**Settings › About** shows both, and where the logs are.

## Backup

PiSpark has no backup feature. To keep a copy, stop PiSpark with `pispark stop`, copy the data folder somewhere safe, and start it again. The copy holds your sign-ins and keys, so keep it somewhere only you can reach.

## Uninstall

```sh
pispark uninstall
```

This removes PiSpark and keeps your data folder, in case you come back. To remove your data too, with every session, agent, app and key, use `pispark uninstall --purge`. It asks before it deletes anything.

Signing out of a provider in PiSpark doesn't cancel the access you gave it at the provider. Remove PiSpark there too if you want to.
