# Extensions and tools

Every agent can read and write files, run commands, and start, schedule and hand off work. Extensions and MCP servers add more: a browser, web search, your own tools, or services like GitHub. You choose which agent gets which.

## Built in

These come with PiSpark. Add one to an agent in **Agents** › the agent › **Extensions** › **Add**. Add it to **Default** and every agent gets it.

| Extension | What it adds | What it needs |
| --- | --- | --- |
| **ask** | Lets you answer by tapping: questions on a card, and replies as buttons under a message. On in Default. | Nothing |
| **memory** | Remembers your preferences and its own notes across sessions. On in Default. | Nothing |
| **web-research** | Searches the web and reads pages, with sources. | A key for a search service, such as [Tavily](https://tavily.com), [Exa](https://exa.ai) or [Brave](https://brave.com/search/api/), or your own SearXNG |
| **browser** | Opens pages, reads them, clicks and types, and checks how a page looks at phone and desktop size. You watch and use the same page in a **Browser** view beside the conversation. | Chrome, Edge or Chromium on the computer PiSpark runs on |
| **voice** | A microphone beside Send: speak, and your words land in the message box. | A provider with speech to text, connected with an API key, such as OpenAI, Groq or OpenRouter |

An extension's settings, such as a key, are in **Settings › Extensions & MCP**: open the extension there. Keys go to **Settings › Secrets**, never into a conversation. If web research has no key yet, the agent tells you where to add one.

## On an agent

An agent's **Extensions** tab lists what it has, each with a switch. Open one to set its settings for that agent, or to turn single tools off. Commands an extension adds are under the session's **⋯** › **Commands…**, or type `/`.

Defaults for every agent are set in **Settings › Extensions & MCP**. An agent can change them for itself.

## MCP servers

MCP servers connect agents to other services and tools. Add one in **Settings › Extensions & MCP**:

- Pick from a short list of popular servers, such as GitHub, Notion, Linear, Stripe or Figma, or **Browse all** the MCP Registry.
- Or paste a server's address, or its JSON from another app such as Claude or Cursor.

A server you add is on for every agent, and an agent can switch it off in its **MCP** tab. Servers that need you to sign in say so, with **Sign in**. Anyone can publish to the registry, so check who made a server before you add it.

## Your own extensions

PiSpark runs ordinary [Pi](https://github.com/earendil-works/pi-mono) extensions as they are. Put an extension's folder in the agent's `extensions` folder, or in the Shared library at `~/.pispark/resources/extensions`, and add it on the agent's **Extensions** tab. Installing from npm or git isn't offered yet.

The easiest way to make one is to ask [Agent Builder](agents.md). An extension can add tools and commands, and its own screens in a session, up to a whole app. Building one yourself? See [Extensions](../extensions.md).

## Trust

Extensions and MCP servers run on the computer PiSpark runs on, with your access to it. Agents' commands do too: nothing is sandboxed. Add only what you trust, as you would any program.
