# Installing, running and updating PiSpark

PiSpark installs per user with one line, runs in the background, and updates itself from GitHub Releases. Nothing else needs installing: each release brings its own Node. On Windows, PiSpark's agents run commands with Git Bash (Git for Windows); the installer offers to install it.

## Install

Windows (PowerShell):

```powershell
irm https://pispark.dev/install.ps1 | iex
```

Linux:

```sh
curl -fsSL https://pispark.dev/install | sh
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

The same install line works on a server, as your own user (not root):

```sh
curl -fsSL https://pispark.dev/install | sh
```

PiSpark keeps running after you log out (no password needed). It has no login of its own and listens only on the server itself; you open it from your own devices, which pair with a code. With no desktop to open, the installer asks how:

```text
How will you open PiSpark from your phone or laptop?
  1  Tailscale: a private network between your devices
  2  My own domain, behind nginx or Caddy on this computer
  3  Only from this computer for now, through SSH
```

It then shows a 6-digit code and a QR code. Scan it with your phone (or open the address and type the code), give the device a name and press **Pair**. In the phone's browser menu, choose **Add to Home screen** to use PiSpark like an app. Every paired device can manage PiSpark: pair the next one, rename or remove devices, under Settings › Remote access.

If Tailscale is already set up and lets you serve, the installer skips the question and goes straight to the code.

**1. Tailscale.** Setting it up is the one step that needs your password, and the installer shows it:

```sh
curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up --operator=$USER
```

`--operator=$USER` lets PiSpark, running as you, publish itself on your tailnet at `https://<server>.<tailnet>.ts.net`. Then run `pispark remote on`. The first time, Tailscale may say Serve isn't switched on for your tailnet, with a link to the admin page that switches it on.

**2. Your own domain.** Give the address (such as `https://pi.example.com`). PiSpark shows the lines for nginx or Caddy and checks the address once your proxy answers:

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_buffering off;
    proxy_read_timeout 1h;
}
```

The address must be HTTPS. The proxy must pass the address on (`Host`) and mark the request as forwarded: PiSpark accepts only addresses it knows, and a request the proxy forwards is never treated as the server itself. Caddy does both by itself, and gets the certificate too: `pi.example.com { reverse_proxy 127.0.0.1:3000 }`.

**3. Only this computer for now.** Open PiSpark from your own computer through SSH, then <http://127.0.0.1:3300> (any free local port works in place of 3300):

```sh
ssh -N -L 3300:127.0.0.1:3000 you@your-server
```

Through the tunnel you are the server itself, with Settings › Remote access too. Set up Tailscale or a domain later with `pispark remote`, which asks the same question.

**From the server's terminal:**

```sh
pispark remote                       # how it stands; the paired devices, numbered
pispark pair                         # pair another phone or computer
pispark remote on | off              # Tailscale
pispark remote add https://pi.example.com   # your own address (drop to stop, check to check it)
pispark remote rename 2 "Work laptop"
pispark remote remove 2              # a lost phone
```

`pispark pair` always works from the server's terminal, even if every device was removed.

## On your phone or another computer

On a computer with a desktop, use Settings › Remote access. With Tailscale: install [Tailscale](https://tailscale.com/download) on that computer and on your phone, sign both in to the same account, and switch Tailscale on there: PiSpark asks Tailscale to serve it at `https://<computer>.<tailnet>.ts.net` (with the install's port, such as `:3100`, when it isn't on port 3000). Or add your own address, behind nginx or Caddy, as on a server.

Press **Pair a device** and scan the QR code with the phone (or open the address on it and type the 6-digit code), name the device and press Pair. In the phone's browser menu, choose Add to Home screen to use PiSpark like an app. On Android you can use the [PiSpark app](guide/devices.md#the-android-app) instead: it scans the same code and keeps all your PiSpark computers in one place. A paired device manages PiSpark like the computer itself: it can pair the next device, and rename or remove devices on the same page. [Security](../SECURITY.md) has the details. `pispark remote` and `pispark pair` do the same from a terminal.

Links to PiSpark itself that agents or extensions pass on (`http://127.0.0.1:3000/…`) open at the address you are using.

### Opening what an agent runs

When an agent starts something for you to try, such as a website it is building at `localhost:5173`, it can open that port to your own devices, so it opens in your own browser on your phone or another computer. It asks you first, every time (_Open port 5173 to your devices?_), and opening it is up to you. With Tailscale, the port opens at `https://<server>.<tailnet>.ts.net:5173`, for your devices only. A link to `localhost:5173` in a reply does the same when you follow it from another device: PiSpark asks, then opens it.

Open ports are listed in Settings › Remote access, each with **Close**. One also closes by itself when nothing listens on it any more (its server stopped), when the session that opened it is archived, or after two hours unused; all of them close when PiSpark stops. Something started later on the same port is asked about again. The same page switches this off. Without Tailscale (your own domain only, or SSH), the agent tells you the SSH line for the port instead. Another PiSpark, such as a test copy, isn't opened this way: turn on its own remote access.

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

- **Crashes:** it restarts the server after a crash. After five quick crashes it tries again every 5 minutes.
- **Hangs:** it asks a running server for its health every 30 seconds, and restarts it after five misses in a row (about three minutes).
- **Out of memory (Linux):** when a program an agent started uses up the memory, the system ends that program and PiSpark keeps running (`OOMPolicy=continue` in the systemd service).
- **The systemd service (Linux):** the launcher rewrites its unit file when a version changes it. Put your own settings in a drop-in (`systemctl --user edit pispark`), which it never touches.
- **Port in use:** when another program holds the port, the server says so and stops; the launcher tries again every 5 seconds until the port is free. Its log names the program, where the system tells. Only the server it started counts as answering: each start gets its own id in `/api/health`.
- **Graceful stop:** it stops the server over Node's IPC channel, which works on Windows, where a child process gets no SIGTERM.
- **Windows:** it runs from `node/pispark.exe`, which it makes from the release's Node when installed. It is the same program with its header marked windowed, so Windows opens no console for it. It also shows the tray.
- **Control channel:** the command line talks to the running launcher over a named pipe (Windows) or a socket in the program folder (Linux).

```text
pispark start | open | status | stop | restart | update | logs | uninstall [--purge [--yes]]
pispark remote [on | off] | pair
pispark install <version>
```

## A specific version

`pispark install <version>` installs that version, older or newer, from either channel, then keeps PiSpark there: no update checks until you press **Resume updates** in Settings › About. A version that doesn't start rolls back like any update and is not kept. Asking for a version by name clears its earlier failure.

Going back works within the same data layout. A version older than your data folder's layout refuses to start rather than misread your data, so it rolls back.

`uninstall` keeps your data; `--purge` removes it too, once you say yes (`--yes` says it ahead, for a script).

## Updates

The launcher checks your channel once a day, and whenever you press **Check now** in Settings › About.

1. **Available:** a check only reads the release list. When there is a newer release, Settings › About says it is available, Now in the sidebar shows "PiSpark <version> is ready" and the tray offers "Update to <version>", and checks go on, so a newer build that comes out meanwhile replaces it.
2. **Update:** when you press **Update** (or automatic install finds nothing running), the launcher reads the list again and downloads the newest release there is then, checks it against `SHA256SUMS` and unpacks it. Nothing running is touched until it restarts. A failed download changes nothing.
3. **Something running:** if a reply or a background process is running, About says what, and offers **Update when idle** or **Update now**. Background processes end with the server; their agents are told.
4. **Restart:** the launcher stops the server gracefully and starts the new version's server. If it answers within 60 seconds, `current` points at it. If not, the previous version starts again, and the new one is marked failed with the reason (unless the port was in use by another program, which isn't the version's fault: it is offered again) (`update/failed` and `update/failed.json`). Updates skip it, and Settings › About says which version didn’t start and why, until you press **Try again**: that clears the failure and installs the newest release, with updates on.
5. **Your windows:** open windows show "Updating PiSpark…" and reconnect by themselves.

When a release changes the launcher itself (`LAUNCHER_VERSION` in `apps/launcher/src/install.ts`), the launchers are switched in the same restart:

- **Windows:** the old launcher starts the new one and waits for it to report a healthy server before it exits. If the new one doesn't, the old launcher ends it and carries on.
- **Linux, under systemd:** the old launcher records the try in `update/`, points `current` at the new version and exits. systemd then runs `pispark-start`, which starts the new launcher. If the new launcher doesn't confirm itself within about 75 seconds, `pispark-start` puts the previous version back on the next start. Setup writes `pispark-start`; updates never change it.

**The data folder's layout** is recorded in `home.json` (`HOME_FORMAT` in `apps/server/src/core/home.ts`). A PiSpark that finds a newer layout than it knows, for example after going back to an older version, refuses to start rather than misread it. Layout 2 (version 0.2) gave agents and sessions their own folders (`agents/<id>/agent.json`, `sessions/<id>/session.json`). A folder still in layout 1 (from 0.1) is no longer upgraded: PiSpark refuses to start on it.

**What is checked:** the release list and downloads use HTTPS (HTTP is allowed only for localhost test feeds), and downloads must match the release's `SHA256SUMS`. That catches damaged downloads, but not a compromised GitHub account. From 0.7.0 each archive also carries a signed build provenance attestation: `gh attestation verify <archive> --repo prakashrx/pispark` checks it was built by this repository's release workflow. The launcher doesn't check it yet.

## Releases

How releases are made, what they hold and where their notes come from is in [releasing](releasing.md): a tag `v<version>` publishes a Stable release, and each push to main that passes CI publishes a Latest build.

`PISPARK_RELEASES_URL`, set when running `setup`, points an install at another release list, such as a mirror or a test feed. The launcher records it in `state.json`.
