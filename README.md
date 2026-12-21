# PiSpark

**One place for the work you do with AI.**

The models you already pay for, on your own computer, from any screen. Shaped to the way you work.

**[pispark.dev](https://pispark.dev)** · [The guide](https://pispark.dev/docs/) · [Releases](https://github.com/prakashrx/pispark/releases/latest)

![PiSpark on a desktop and on a phone: sessions beside an app, and your apps on the phone](docs/images/pispark.webp)

## Install

Windows (PowerShell):

```powershell
irm https://pispark.dev/install.ps1 | iex
```

Linux:

```sh
curl -fsSL https://pispark.dev/install | sh
```

On a PC it opens in your browser: sign in under **Settings › Providers & models**, pick a folder, and ask. On a server it keeps running around the clock and shows a QR code to pair your phone ([on a server](docs/install.md#on-a-server-vps)). Then use it from any browser, or from the [Android app](https://github.com/prakashrx/pispark-mobile/releases/latest).

Runs on Linux (x64, arm64) and Windows 10 or 11 (x64). Bring a subscription you already have (Claude, ChatGPT and others) or an API key.

## What it's for

- **Chat:** every model you pay for, in one place. Sign in with your subscriptions or use a key, and switch models whenever you like.
- **Code:** it works in your project and you see every change. Point it at a folder and it reads, edits, runs and tests.
- **Automate:** it keeps working when you leave. Run several at once, put them on a schedule, let one hand work to another. It tells you when it needs you.
- **Apps:** ask for an app and use it every day. App Builder makes it, checks it and adds it to your apps.
- **Phone:** pick up where you left off. The same sessions and apps on your phone, in the Android app or any browser.
- **Make it yours:** give agents their own instructions, skills and models. Add extensions that bring their own panels and views, or write your own.

![A session editing a project, with the diff open and the tests run](docs/images/code.webp)

![An app made by App Builder: spending by category against a monthly budget](docs/images/spending.webp)

![Sessions at work, beside the list: one waiting for you, one on a schedule](docs/images/sessions.webp)

## Yours

- **Your machine:** it runs on your computer or your own server. Sessions, settings and sign-ins stay in one folder.
- **Your models:** your keys or subscriptions. No PiSpark account.
- **Open source:** [MIT licensed](LICENSE). Read it, change it, run it.
- **Built on [Pi](https://github.com/earendil-works/pi-mono):** Pi runs the agent, and Pi's extensions work here as they are. PiSpark hosts the experience ([VISION.md](VISION.md)).

## Docs

- **[The guide](https://pispark.dev/docs/)**: setting up, sessions, building agents and apps, models, keeping it running ([source](docs/guide/README.md))
- [Installing, running and updating](docs/install.md): options, a second install, servers, uninstalling
- [Agents](docs/agents.md) · [Extensions](docs/extensions.md)
- [Development](docs/development.md): building from source, checks and tests · [Architecture](docs/architecture.md) · [Releasing](docs/releasing.md)
- [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)
