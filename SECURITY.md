# Security

PiSpark is a single-user workspace for one person on their own computer or server. It is not a hardened multi-user service.

## The trust model

- **No login, so loopback only.** PiSpark listens only on `127.0.0.1` (or `::1`) and refuses to start on any other address. It answers only requests addressed to `127.0.0.1` or `localhost`, and refuses cross-site browser requests, so other websites can't drive it. That protects against websites, not against other programs or users on the same machine.
- **Remote access with paired devices, through Tailscale or your own address.** Settings › Remote access asks Tailscale Serve to serve PiSpark at an HTTPS address only devices on your tailnet can reach, and/or accepts your own HTTPS address behind your nginx or Caddy (which, unlike Tailscale, the whole internet can reach). PiSpark answers those addresses (still only from its loopback socket), and there only to devices you paired with a code made on the computer or on a paired device: a pairing code works once, for 5 minutes, and five wrong tries end it, so only someone who sees a code you just made can pair. A paired device keeps a random token in an `HttpOnly; Secure; SameSite=Strict` cookie; PiSpark stores only its SHA-256 (`<data folder>/remote.json`). Removing a device, removing an address or turning Tailscale off ends that access at once.
- **Every paired device is yours.** It can use PiSpark and manage remote access: pair the next device, rename or remove devices, add or remove addresses, turn Tailscale off. Anyone with a paired device, or a copy of its cookie, can use PiSpark as you. A lost device is removed from any other one, or from the server's terminal (`pispark remote remove <n>`); `pispark pair` there always gets you back in.
- **Ports you open to your devices.** When you say yes to an agent's request (or follow a `localhost` link from another device and confirm), Tailscale serves that port on your tailnet to a forwarder in PiSpark, which lets in only your Tailscale account or your paired devices and passes the requests on as if made on the server, so dev servers accept them. Whatever runs on that port can then be used from your devices, as from the server itself. Ports close when you close them, within about two minutes of their server stopping (so another program later on that port isn't opened without asking), when the session that opened them is archived, after two hours unused, or when PiSpark stops; the switch in Settings › Remote access turns this off. Without Tailscale nothing is opened.
- **A forwarded request is never the computer itself.** A request carrying a proxy's marks (`X-Forwarded-For` and the like, `Via`, Tailscale's) or speaking HTTP/1.0 (nginx's default towards the server behind it) is refused as "this computer" even with a loopback address. A proxy that rewrites the address to a loopback one and adds no mark would make the internet look like this computer: pass the address on (`proxy_set_header Host $host;`), as the lines PiSpark shows do, and use the check in Settings › Remote access, which says when a proxy does this.
- **Otherwise reach it only through a tunnel.** Never forward its port or share it with anyone you don't trust. Use an SSH tunnel ([install](docs/install.md)).
- **Agents act with your rights.** An agent's tools run as your user, in the session's folder but not confined to it. Nothing is sandboxed.
- **Extensions and agents are trusted code.** A Pi extension runs in the server process with your permissions, and its Svelte components run in the PiSpark page. Skills and instructions steer the agent. Add only ones you trust; loading only what an agent names is configuration, not isolation.
- **Sign-ins and keys are files in the data folder.** Provider sign-ins (`providers/auth.json`), MCP server sign-ins (`mcp-auth.json`) and agents' own keys (`keys/`) are stored unencrypted. Keys in Settings › Secrets are encrypted (`secrets/vault.json`), but the key that opens them sits beside them (`secrets/vault.key`), so a copy of the data folder carries both. Anything running as you can read them all. Protect the data folder and its copies as you would your passwords. During sign-in a key passes through the browser's memory, never its storage. Signing out removes the stored credential, not grants at the provider or keys in your environment.
- **Terminal Pi stays separate.** PiSpark never reads `~/.pi` or terminal Pi's credentials.
- **PiSpark's own log entries** hold operational facts only: no prompts, file contents or credentials. What an extension or a background process prints is logged as it is.

## What PiSpark checks

- **Requests:** exact JSON fields, size and time limits on every request and stream, and static files only from the build folder ([protocol](docs/session-protocol.md)).
- **Node:** PiSpark refuses to start on a Node whose bundled `undici` has known security advisories ([the gate](docs/session-protocol.md#required-runtime-security-gate)). Releases bring a Node that passes.
- **Updates:** downloaded from this repository's GitHub Releases over HTTPS and checked against the release's `SHA256SUMS`. That catches damaged downloads, but not a compromised GitHub account: releases are not signed yet.
- **Dependencies:** known advisories and why they don't apply are listed in [development](docs/development.md#dependency-findings).

## Reporting a vulnerability

Use [GitHub's private vulnerability reporting](https://github.com/prakashrx/pispark/security/advisories/new). If it isn't available, open an issue asking for a private contact, **without details**. Never put secrets, private files or exploit details in a public issue.

The newest Stable release and `main` are maintained. There is no response-time or support guarantee.
