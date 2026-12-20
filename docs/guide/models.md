# Models

PiSpark works with the models of about forty providers, and with models you run yourself. You choose which ones you use, a default for new sessions, and you can switch in the middle of a session.

## Connect a provider

Open **Settings › Providers & models** and press **Connect**. Choose your provider:

- **With a subscription,** such as Claude Pro or Max, ChatGPT Plus or Pro, or GitHub Copilot, you sign in on the provider's own page.
- **With an API key,** paste it. **Get a key** takes you to the provider's page for one. The key is kept in **Settings › Secrets**.

When you sign in from another device, such as your phone, PiSpark shows you how to finish on the provider's page and bring the code back.

## Choose your models

After connecting, tick the models you'll use. Only those appear when you pick a model, so the list stays short. The first one becomes your default. Hover another and choose **Make default** to change it.

Models that think before they answer have a starting thinking level, which you can set for each one. More thinking is slower and costs more, but helps with hard problems.

## Which model a session uses

A new session uses the model you pick under the message box. If you don't pick one, it uses the agent's preferred model, then your default.

To switch during a session, press the model's name under the message box. That opens **Details**, where you can choose another model and thinking level. The change applies from the next reply.

## Your own models

Run models on your own machine or server with Ollama, LM Studio, vLLM, llama.cpp, or anything that speaks the OpenAI format. In **Connect**, choose **Your own server** and give its address, such as `http://localhost:11434`. PiSpark finds its models and names the server for you.

`localhost` means the computer PiSpark runs on, not the device you're using. Give local models a context of at least 32,000 tokens, or they lose track quickly.

## Speech, pictures and more

Some models do more than chat. Agents and extensions use them without any setup:

- **Speech to text, text to speech, embeddings:** from providers you connected with an API key, such as OpenAI, Groq or OpenRouter, and from your own servers. The **voice** extension uses speech to text.
- **Pictures:** from providers that offer image models, such as OpenRouter, and from image models on your own servers. Ask an agent to make one.

## Costs

PiSpark itself is free. With a subscription, using it counts toward your plan's limits. With an API key, the provider charges you for what the model reads and writes. Long sessions, high thinking and the memory extension's small checks all add to it.
