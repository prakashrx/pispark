# Build an agent

An agent is a setup you can reuse for a kind of work: how it should behave, what it knows, which tools it has and which model it uses. Make one for each job you do again and again, such as reviewing code, writing newsletters or answering customers. The easiest way is to ask Agent Builder.

## What's in an agent

- **Instructions:** how it behaves in every session: tone, rules, what to check.
- **Skills:** know-how it loads only when a task calls for it, such as your release checklist.
- **Prompts:** your own `/commands`, ready-made messages you start with a slash.
- **Extensions and MCP servers:** the tools it can use, such as a browser or GitHub. See [Extensions and tools](extensions.md).
- **Preferred model:** the model its sessions start with.
- **Folder,** if you like: a project agent always works in its project's folder and reads its `AGENTS.md`.

Every agent builds on **Default**, so what you give Default reaches all of them. An agent can also build on other agents and add its own touches.

## Ask Agent Builder

1. Press **New session**, choose **Agent Builder** as the agent, and say what you want, in your own words:

   > Make an agent that drafts replies to customer emails for my shop. Friendly and short, and it always offers a way to fix the problem.

2. For a new agent, Agent Builder asks a few questions first, then tells you its plan and waits for your yes.

   ![Agent Builder asking about the new agent before it plans](images/agent-builder-asks.webp)

3. It builds the agent and sums up what it made, what it affects and how to try it. It can start a test session with the new agent for you.

   ![Agent Builder's summary of the new agent](images/agent-builder-done.webp)

4. Use it: press **New session** and pick your new agent.

To improve an agent later, start Agent Builder again and name the agent: "make the support agent sign off with my name". It asks before it changes an agent that already exists, and before it touches anything other agents share.

Agent Builder writes files but doesn't run commands. It never puts keys or passwords into an agent: those go in **Settings › Secrets**.

## Or set it up yourself

Open **Agents** (the people icon at the top of the sidebar) and press **New agent**. Give it a name, say what it's for, and choose what it builds on.

![An agent's page: its model, folder, and tabs for instructions, skills, prompts and tools](images/agent-page.webp)

An agent's page has its preferred model and folder at the top, then a tab for each part: **Instructions**, **Skills**, **Prompts**, **Extensions**, **MCP** and **Settings**. **Add** picks something that already exists, and **Create** writes a new one. Switches save at once. Text waits until you press **Save**.

Things you make can belong to one agent, or go in the **Shared** library for any agent to use. When several agents share something, PiSpark tells you before a change reaches all of them.

## Changes reach open sessions

When you change an agent, its open sessions offer **Reload session**. Your messages stay. To try something in one session only, open **Details** › **⋯** › **Edit agent for this session**.

## Memory

Agents remember across sessions with the built-in **memory** extension, on in Default. It keeps your lasting preferences, such as "short answers, plain words", where every agent reads them, and each agent keeps its own notes and tasks. Turn it off for a session with **Memory** under the message box.

## Removing an agent

Delete an agent in its **Settings** tab. Its old sessions keep their messages but can't be continued. Agents that come with PiSpark, such as Agent Builder, can't be changed or deleted. To make your own version of one, create an agent that builds on it.
