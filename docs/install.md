# Installing, running and updating PiSpark

PiSpark installs per user with one line, runs in the background, and updates itself from GitHub Releases. Nothing else needs installing: each release brings its own Node. On Windows, PiSpark's agents run commands with Git Bash (Git for Windows); the installer offers to install it.

## Install

Windows (PowerShell):

```powershell
irm https://raw.githubusercontent.com/prakashrx/pispark/main/install/install.ps1 | iex
```

Linux:

```sh
curl -fsSL https://raw.githubusercontent.com/prakashrx/pispark/main/install/install.sh | sh
```

Options:

- **Channel:** Stable (tagged releases, the default) or Latest (every change merged to main): `$env:PISPARK_CHANNEL = "latest"` before the Windows line, `| sh -s -- --channel latest` on Linux.
- **Port:** 3000, or the next free port; set it with `PISPARK_PORT` or `--port`.
- **A second install** (dev, test) beside the main one: `PISPARK_NAME=dev` or `--name dev`. It is "PiSpark (dev)" with its own program folder (`Programs\PiSpark-dev`, `~/.local/share/pispark-dev`), data folder (`~/.pispark-dev`), the next free port, login entry (`PiSpark-dev` Run entry, `pispark-dev.service`), Start menu entry and command (`pispark-dev`). It updates on its own channel, independently.
- **Version:** a specific version, `PISPARK_VERSION=0.2.0` or `--version 0.2.0`. It installs that release (any channel) and keeps PiSpark there until you resume updates.
- **Data folder:** `PISPARK_HOME`.
- **Login start:** `--no-autostart` (`PISPARK_NO_AUTOSTART=1` on Windows) skips starting at login.

Running the line again repairs the install, or updates it.

The installer:

1. downloads the newest release for your OS and CPU;
2. checks it against the release's `SHA256SUMS`;
3. unpacks it;
4. hands over to the launcher's `pispark setup`. That sets up starting at login, adds the Start menu entry (Windows) and the `pispark` command, starts PiSpark and opens it.

|                   | Windows                              | Linux                                     |
| ----------------- | ------------------------------------ | ----------------------------------------- |
| Program           | `%LOCALAPPDATA%\Programs\PiSpark`    | `~/.local/share/pispark`                  |
| Starts at login   | a per-user Run entry (no admin)      | a systemd user service, `pispark.service` |
| `pispark` command | `<program>\bin` (added to your PATH) | `~/.local/bin/pispark`                    |
| Your data         | `~\.pispark`                         | `~/.pispark`                              |

## On a server (VPS)

The same install line works on a server, as your own user (not root). PiSpark has no login of its own and never listens on the internet: you reach it from your own devices through [Tailscale](https://tailscale.com), a private network between them.

**1. Set up Tailscale on the server, once.** Skip this if it is already there. It is the only step that needs your password:

```sh
curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up --operator=$USER
```

Open the link it prints and sign in. `--operator=$USER` lets PiSpark, running as you, publish itself on Tailscale. If Tailscale was already set up without it, run `sudo tailscale set --operator=$USER`.

**2. Install PiSpark:**

```sh
curl -fsSL https://raw.githubusercontent.com/prakashrx/pispark/main/install/install.sh | sh
```

With no desktop to open, the installer:

- keeps PiSpark running after you log out (no password needed for that);
- turns on remote access, at `https://<server>.<tailnet>.ts.net`;
- shows a 6-digit code and a QR code, and waits.

**3. Pair your phone.** Install Tailscale on the phone and sign in to the same account. Scan the QR code, or open the address and type the code, give the device a name and press **Pair**. In the phone's browser menu, choose **Add to Home screen** to use PiSpark like an app.

The first time, Tailscale may say Serve isn't switched on for your tailnet: the installer shows the Tailscale admin link that switches it on. Open it, then run `pispark remote on`.

If something is missing, the installer says what to run and carries on; nothing fails. Afterwards:

```sh
pispark remote          # on or off, the address, the paired devices
pispark remote on       # or off
pispark pair            # pair another phone or computer
```

**Without Tailscale**, reach PiSpark from your own computer through SSH, then open <http://127.0.0.1:3300>:

```sh
ssh -N -L 3300:127.0.0.1:3000 you@your-server
```

Any free local port works in place of 3300. Don't open PiSpark's port to the internet, or put it behind a reverse proxy: PiSpark refuses requests addressed to any other name.

## On your phone or another computer

On a computer with a desktop, use Settings → Remote access. Install [Tailscale](https://tailscale.com/download) on that computer and on your phone, and sign both in to the same account. Then press **Turn on**: PiSpark asks Tailscale to serve it at `https://<computer>.<tailnet>.ts.net` (with the install's port, such as `:3100`, when it isn't on port 3000). The first time, Tailscale may say Serve isn't switched on for your tailnet; the page links to the Tailscale admin page that switches it on.

Press **Pair a device** and scan the QR code with the phone (or open the address on it and type the 6-digit code), name the device and press Pair. In the phone's browser menu, choose Add to Home screen to use PiSpark like an app. Remove a device on the same page; [security](../SECURITY.md) has the details. `pispark remote` and `pispark pair` do the same from a terminal.

## Server environment

PiSpark reads an optional `<data folder>/.env` when the server starts. Variables already set in the server environment take precedence. Keep API keys in **Settings › Secrets** instead: there they are encrypted and can be chosen per provider, extension and agent (keys left in the environment still show there, read-only). Set `PISPARK_HOME` before starting PiSpark to select the data folder.

## The program folder

```text
versions/<version>/   one folder per version: node/, app/, release.json
current               the running version (a junction on Windows, a symlink on Linux)
state.json            channel, port, automatic updates, data folder
update/               failed versions and why; the version being tried during a launcher switch, and
                      rolled-back when pispark-start put the previous one back (Linux)
downloads/            release archives while they download and are checked
logs/                 launcher.log, server.log (the newest 5 MB, then one older file)
bin/                  Windows only: pispark.cmd, the pispark command (on Linux it is ~/.local/bin/pispark)
pispark-start         Linux only: what systemd runs (see below)
```

The newest two versions are kept, so a failed update can switch straight back.

## The launcher

`pispark` (in `apps/launcher`) runs the server as its child process.

- **Crashes:** it restarts the server after a crash, and gives up after five quick crashes.
- **Graceful stop:** it stops the server over Node's IPC channel, which works on Windows, where a child process gets no SIGTERM.
- **Windows:** it runs from `node/pispark.exe`, which it makes from the release's Node when installed. It is the same program with its header marked windowed, so Windows opens no console for it. It also shows the tray.
- **Control channel:** the command line talks to the running launcher over a named pipe (Windows) or a socket in the program folder (Linux).

```text
pispark start | open | status | stop | restart | update | logs | uninstall [--purge]
pispark remote [on | off] | pair
pispark install <version>
```

## A specific version

`pispark install <version>` installs that version, older or newer, from either channel, then keeps PiSpark there: no update checks until you press **Resume updates** in Settings → About. A version that doesn't start rolls back like any update and is not kept. Asking for a version by name clears its earlier failure.

Going back works within the same data layout. A version older than your data folder's layout refuses to start rather than misread your data, so it rolls back.

`uninstall` keeps your data; `--purge` removes it too.

## Updates

The launcher checks your channel once a day, and whenever you press **Check now** in Settings → About.

1. **Available:** a check only reads the release list. When there is a newer release, Settings → About, the sessions sidebar and the tray show **Update available**, and checks go on, so a newer build that comes out meanwhile replaces it.
2. **Update:** when you press **Update** (or automatic install finds nothing running), the launcher reads the list again and downloads the newest release there is then, checks it against `SHA256SUMS` and unpacks it. Nothing running is touched until it restarts. A failed download changes nothing.
3. **Something running:** if a reply or a background process is running, About says what, and offers **Update when idle** or **Update now**. Background processes end with the server; their agents are told.
4. **Restart:** the launcher stops the server gracefully and starts the new version's server. If it answers within 60 seconds, `current` points at it. If not, the previous version starts again, and the new one is marked failed with the reason (`update/failed` and `update/failed.json`). Updates skip it, and Settings → About says which version didn’t start and why, until you press **Try again**: that clears the failure and installs the newest release, with updates on.
5. **Your windows:** open windows show "Updating PiSpark…" and reconnect by themselves.

When a release changes the launcher itself (`LAUNCHER_VERSION` in `apps/launcher/src/install.ts`), the launchers are switched in the same restart:

- **Windows:** the old launcher starts the new one and waits for it to report a healthy server before it exits. If the new one doesn't, the old launcher ends it and carries on.
- **Linux, under systemd:** the old launcher records the try in `update/`, points `current` at the new version and exits. systemd then runs `pispark-start`, which starts the new launcher. If the new launcher doesn't confirm itself within about 75 seconds, `pispark-start` puts the previous version back on the next start. Setup writes `pispark-start`; updates never change it.

**The data folder's layout** is recorded in `home.json` (`HOME_FORMAT` in `apps/server/src/core/home.ts`). A PiSpark that finds a newer layout than it knows, for example after going back to an older version, refuses to start rather than misread it. Layout 2 (version 0.2) gave agents and sessions their own folders (`agents/<id>/agent.json`, `sessions/<id>/session.json`). A folder still in layout 1 (from 0.1) is no longer upgraded: PiSpark refuses to start on it.

**What is checked:** the release list and downloads use HTTPS (HTTP is allowed only for localhost test feeds), and downloads must match the release's `SHA256SUMS`. That catches damaged downloads, but not a compromised GitHub account. From 0.7.0 each archive also carries a signed build provenance attestation: `gh attestation verify <archive> --repo prakashrx/pispark` checks it was built by this repository's release workflow. The launcher doesn't check it yet.

## Releases

How releases are made, what they hold and where their notes come from is in [releasing](releasing.md): a tag `v<version>` publishes a Stable release, and each push to main that passes CI publishes a Latest build.

`PISPARK_RELEASES_URL`, set when running `setup`, points an install at another release list, such as a mirror or a test feed. The launcher records it in `state.json`.
