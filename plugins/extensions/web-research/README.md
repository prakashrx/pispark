# Web Research

An optional Pi package with Tavily search, focused page reading, and a skill that explains when to use them.

## Installation

In PiSpark, open an agent's **Extensions** section and add **web-research** from Bundled. The agent records `bundled:web-research`. The extension and its companion skill load together at session start or reload.

Add a Tavily API key in the agent's Extensions › web-research settings: paste it, and PiSpark keeps it with your secrets. The extension reads it through its `tavily-api-key` flag, declared in `package.json` under `pispark.settings`. A `TAVILY_API_KEY` in the server's environment still works when no key is set. Without either, the tools say a key is needed.

## Tools

- `web_search` takes a query and returns up to five source URLs with short previews.
- `web_read` takes a public URL and a focused question. It returns up to three relevant passages, capped at 2,500 bytes of excerpt text, together with the source URL.

A run shares a budget of six outbound requests and 8 KiB of evidence. Tavily receives queries, public URLs, and reading questions. The API key stays on the server: the extension gets it from your Secrets, and it never enters the conversation. [Tavily documentation](https://docs.tavily.com/documentation/api-reference/introduction)

From the repository root, run `node --import tsx --test plugins/extensions/web-research/test/web-research.test.ts` to verify the package against the local tool and provider fixtures.
