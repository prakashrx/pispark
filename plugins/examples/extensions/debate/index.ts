import { extension } from "@pispark/extension";

/**
 * Sessions started from code. `/debate <question>` starts two helpers, one for and one against,
 * waits for both without a model turn of its own, then hands both answers to this session's agent
 * to weigh up. A view shows the helpers live, from `session.started`, with PiSpark's own
 * conversation for the one picked.
 */
export default extension((pi, pispark) => {
  pi.registerCommand("debate", {
    description: "Two helpers argue each side of a question; the agent weighs them up",
    handler: async (args, ctx) => {
      const question = args.trim();
      if (!question) return ctx.ui.notify("Say what to debate: /debate Should we rewrite it in Rust?", "warning");
      const side = (stance: string) =>
        pispark.sessions.start({
          title: `${stance}: ${question}`.slice(0, 80),
          brief: `Argue ${stance.toLowerCase()} this, as strongly and honestly as you can, in at most 150 words: ${question}`,
        });
      const helpers = await Promise.all([side("For"), side("Against")]);
      ctx.ui.notify("Two helpers are arguing it out. Open Debate to watch.", "info");
      // The code takes the answers: they never wake this session's agent by themselves.
      const { answers } = await pispark.wait(helpers, { seconds: 600 });
      const [yes, no] = helpers.map((helper) => answers[helper.id]?.text ?? "(no answer)");
      pi.sendUserMessage(
        `Weigh up this debate and give your verdict in a few sentences.\n\nQuestion: ${question}\n\nFor:\n${yes}\n\nAgainst:\n${no}`,
      );
    },
  });

  // Hears what reaches the session before its agent: a helper's note is kept out of the conversation.
  pispark.self.onArrival((arrival) => (arrival.word === "note" ? { skip: true } : undefined));

  pi.on("session_start", () => {
    pispark.ui.place("session.view", { key: "debate", title: "Debate", component: new URL("./Debate.svelte", import.meta.url) });
  });
});
