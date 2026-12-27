# Ask

Answer your agent by tapping instead of typing. On in Default for a new workspace; an existing one adds **ask** from Bundled in Default's **Extensions**, or on any agent.

## Two ways it asks

- **Reply buttons:** for one simple question, the agent ends its message with two to four short replies. A tap sends one as your message. They stay until you say something.
- **A card:** for several questions, or options that need explaining. Choose one or more, add a comment to any question, or answer in words. Options can show a picture.

On a card:

- **Go with your picks** takes what the agent recommends. If you've answered some, it sends those with its picks for the rest.
- Answer only some if you like. A comment without a choice asks something back and leaves that question open.
- What you've chosen but not sent stays on that device.
- The session says **Needs you** until the card is answered, or you **Dismiss** it. A message you type leaves it open.

## How it works

`ask` is a tool that ends the agent's turn. Nothing waits in the server, so a card can be answered hours later or after a restart: the answers go as an ordinary message, numbered like the questions, and are kept in the session for the card to show. A ` ```replies ` block in a message is drawn as the buttons, one reply per line; elsewhere it is plain text.

In a session another one started, the questions go to that session, in words.

From `apps/server`, `npx tsx --test test/ask.test.ts` checks the extension.
