# Help

## Something's wrong

- **A session failed:** open it. The reason is in the conversation, with a way to try again. Often the provider is busy or out of credit, or the sign-in has expired: **Settings › Providers & models** marks a provider that needs you to sign in again.
- **PiSpark doesn't open:** run `pispark status`. If it isn't running, `pispark start`. `pispark logs` shows what happened.
- **An update didn't take:** PiSpark goes back to the version you had and says why in **Settings › About**, with **Try again**.

## Report a problem or suggest something

[Open an issue on GitHub](https://github.com/prakashrx/pispark/issues/new). Say what you did, what you expected and what happened instead, and add your version from **Settings › About**. A screenshot helps. Leave out keys, passwords and anything private.

Found a security problem? Please don't post it in public: see [Security](../../SECURITY.md) for how to report it privately.

## Privacy

PiSpark runs on your computer, and what you make stays there. It has no account, no analytics and no tracking.

It connects to:

- **The model providers you use,** which get your conversations, as they would anywhere you use their models.
- **GitHub,** to check for and download updates. Nothing about you is sent.
- **Your browser's notification service** (Apple, Google, Microsoft or Mozilla), if you turn notifications on. It learns only that something happened. Your device then fetches the details from PiSpark.
- **The MCP Registry,** when you search it in Settings, and the servers and services you add.
- **Whatever your agents use.** Agents run commands and tools as you, so they can reach whatever you can.

API keys you keep in **Settings › Secrets** are encrypted, and never shown again or put in a conversation. Subscription sign-ins are saved as files in your data folder. Anything running as you on that computer, including extensions you add, can read both. Keep the computer, and any copy of the data folder, as safe as you'd keep your passwords.

## Questions

**Is it free?** Yes. PiSpark is open source under the MIT licence. You pay your model provider for the models, through a subscription or an API key.

**Does it run on a Mac?** Not yet: Windows and Linux. A Mac can open a PiSpark running on another computer, in any browser.

**Can I use it on an iPhone?** Yes, in the browser. Pair it, then **Add to Home Screen**. There's an app for Android.

**Can other people use my PiSpark?** Anyone with a paired device can use and manage all of it. It's made for one person: pair only your own devices.

**Does it work with my terminal Pi?** PiSpark is built on Pi and runs Pi's extensions, but keeps its own settings, sign-ins and sessions, apart from Pi in your terminal.
