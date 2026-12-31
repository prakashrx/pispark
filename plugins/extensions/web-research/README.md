# Web Research

Search the web and read pages, with a skill that explains when to use them. Bundled with PiSpark.

## Setting it up

Add **web-research** to an agent from Bundled in its **Extensions** section, or turn it on for every agent in **Settings › Extensions & MCP**. Then add a key for at least one search service there:

| Service | What it does | Free |
|---|---|---|
| Tavily | Searches and reads pages | 1,000 searches a month |
| Exa | Searches and reads pages | $10 a month |
| Brave | Searches | $5 a month |
| Parallel | Searches and reads pages | $5 to start |
| Serper | Google results | on sign-up |
| SearXNG | Your own server (with JSON answers on) | free |

**Search with** picks the service to try first. On Auto, the services are tried in the order above. When one fails, the next with a key is tried; it rests for a minute, or for 15 minutes when it refused its key or ran out of credit. Reading a page uses a service that reads pages, even when the chosen one only searches.

When every service you set up has refused its key or run out of credit, a warning in the conversation says so and where to fix it: once, and again only if search works and then stops again.

Keys stay on the server, in your Secrets; they never enter the conversation.

## Tools

- `web_search` takes a query and returns up to five sources with short previews.
- `web_read` takes a public address and a focused question, and returns the passages that answer it (at most 2,500 bytes).

A run of research may make 25 requests and add 64 KiB of results to the context. In the conversation, searches and reads stay in the activity line ("Searched the web 3 times, read 2 pages"); opened, each shows the service that answered and the pages it found.

## Adding a service

Each service is a file in `services/` that turns a search, and a page read when it can, into the service's own request. Add the file, add it to `SERVICES` in `services/index.ts`, and declare its key in `package.json` under `pispark.settings`.
