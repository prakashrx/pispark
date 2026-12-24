# Getting started

PiSpark runs on your own Windows or Linux computer, or on a server, and you use it in your browser. Setting it up takes about five minutes.

## What you need

- A Windows 10 or 11 PC, or Linux on an Intel, AMD or ARM processor: a desktop or a server. There's no Mac version yet.
- An account with a model provider: a Claude or ChatGPT subscription, or an API key from OpenAI, Anthropic, Google, OpenRouter or one of about forty others.

## 1. Install

On Windows, paste this into PowerShell:

```powershell
irm https://pispark.dev/install.ps1 | iex
```

If Git for Windows isn't there, the installer offers to add it. Say yes: agents use it to run commands.

On Linux, paste this into a terminal, as yourself, not root:

```sh
curl -fsSL https://pispark.dev/install | sh
```

It installs for you alone, with no admin rights, and starts with your computer. When it's ready, PiSpark opens in your browser. The first start on a new computer can take a few minutes.

On a server there's no browser to open, so the installer asks how you'll reach it and shows a code to pair your phone or laptop. See [Your phone and other devices](devices.md).

## 2. Connect a model

The first time, PiSpark asks you to connect a provider. Press **Set up a provider**, then **Connect**, and choose yours.

![PiSpark the first time: Connect a provider to start](images/first-start.webp)

With a subscription, you sign in on the provider's own page. Otherwise choose **Use an API key instead** and paste your key. PiSpark keeps it on your computer.

![Signing in to Anthropic from PiSpark](images/connect-sign-in.webp)

Then add the models you want to use, and pick one as the default for new sessions. [Models](models.md) has more.

## 3. Start a session

Under the message box, choose a folder for the agent to work in, an agent (**Default** is fine to start) and a model. Then ask.

![A session at work, with today's sessions in the sidebar](images/session.webp)

The session keeps working when you close the browser. It waits for you in the sidebar, and you can run several at once. [Sessions](sessions.md) has more.

## Next

- [Your phone and other devices](devices.md): pair your phone, and get a note when a session needs you.
- [Build an agent](agents.md): make an agent for a job you repeat.
- [Build an app](apps.md): describe a tool and watch it take shape.
