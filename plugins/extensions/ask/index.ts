import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { extension, type Placed } from "@pispark/extension";
import { Type } from "typebox";
import { asText, problem, settles, type Answer, type Question } from "./answers.js";

const TOOL = "ask";
/** What the person did with a card, kept in the session: answered some of it, or dismissed it. */
const ANSWERED = "ask-answers";
interface Kept {
  call: string;
  answers?: Answer[];
  dismissed?: true;
}

/**
 * Two ways for the agent to make answering easy. A ```replies block ends a message with replies the
 * person sends with one tap. The `ask` tool shows a card of questions and ends the turn: nothing
 * waits in the server, and the answers arrive as the person's next message.
 */
export default extension((pi, pispark) => {
  let placed: Placed | undefined;
  /** The newest card, the only one that takes answers, until it is answered or dismissed. */
  let card: { call: string; questions: Question[] } | undefined;
  /** What the person has answered so far, by the call that asked. */
  let answers: Record<string, Answer[]> = {};

  const show = () => placed?.update({ props: { current: card?.call, answers } });

  /** A card with open questions means the session needs the person; without one it doesn't. */
  const raise = () => {
    if (!card) return pispark.raise("");
    const open = card.questions.filter((question, index) => !settles(question, answers[card!.call]?.[index]));
    if (!open.length) return pispark.raise("");
    return pispark.raise(open.length === 1 ? open[0]!.question : `${open.length} questions: ${open[0]!.question}`);
  };

  const take = ({ call, answers: given, dismissed }: Kept) => {
    if (given) answers = { ...answers, [call]: given };
    if (dismissed && card?.call === call) card = undefined;
  };
  /** The card and its answers as the session's own history has them. */
  const restore = (ctx: ExtensionContext) => {
    card = undefined;
    answers = {};
    const asked = new Map<string, Question[]>();
    for (const entry of ctx.sessionManager.getBranch()) {
      if (entry.type === "custom" && entry.customType === ANSWERED) take(entry.data as Kept);
      if (entry.type !== "message") continue;
      const { message } = entry;
      if (message.role === "assistant") {
        for (const part of message.content)
          if (part.type === "toolCall" && part.name === TOOL) asked.set(part.id, part.arguments.questions as unknown as Question[]);
      } else if (message.role === "toolResult" && message.toolName === TOOL && !message.isError)
        card = { call: message.toolCallId, questions: asked.get(message.toolCallId) ?? [] };
    }
  };

  pi.registerTool({
    name: TOOL,
    label: "Ask",
    description:
      "Ask the person one or more questions on a card: options to choose from, a comment on any of them, and your recommendation. It ends your turn; the answers arrive as their next message, numbered as you asked. They may answer only some, or ask something back: the rest stays open on the card until you ask again.",
    promptSnippet: "Ask the person questions on a card they answer by tapping",
    promptGuidelines: [
      "Use ask when you need decisions from the person: several questions, options that need explaining, or a choice of more than one. Say what they need to know in your message first, then call ask last and alone, without repeating the questions in the text. Set pick to what you recommend.",
      "Always give a message that ends in one simple question or an offer (Shall I…? Want me to…?) reply buttons, instead of using ask: after a blank line, end it with a fenced code block of language `replies` holding 2 to 4 short replies, one per line, worded as the person would say them (for example: Yes, go ahead / Show me first). PiSpark shows them as buttons that send that text. The opening fence, ```replies, is on a line of its own.",
    ],
    parameters: Type.Object({
      questions: Type.Array(
        Type.Object({
          question: Type.String({ minLength: 1, maxLength: 500, description: "The question, clear on its own." }),
          options: Type.Optional(
            Type.Array(
              Type.Object({
                label: Type.String({ minLength: 1, maxLength: 80, description: "A few words." }),
                detail: Type.Optional(Type.String({ maxLength: 300, description: "What choosing it means, in one line." })),
                image: Type.Optional(
                  Type.String({ maxLength: 300, description: "A picture of it, as files/<path> in the session's files." }),
                ),
              }),
              { maxItems: 8, description: "Leave out for an answer in words. Don't add an 'Other': they can always comment." },
            ),
          ),
          many: Type.Optional(Type.Boolean({ description: "More than one option can be chosen." })),
          pick: Type.Optional(Type.Array(Type.String(), { description: "The labels you recommend." })),
        }),
        { minItems: 1, maxItems: 8 },
      ),
    }),
    async execute(call, { questions }, _signal, _update, ctx) {
      const wrong = problem(questions);
      if (wrong) throw new Error(wrong);
      const folder = ctx.sessionManager.getSessionDir();
      for (const { image } of questions.flatMap((question) => question.options ?? []))
        if (image && !existsSync(join(folder, "files", image.replace(/^files\//, "")))) throw new Error(`There is no picture at ${image}.`);
      card = { call, questions };
      place(ctx);
      // In a session another one started, that session answers: it gets the questions in words.
      const by = pispark.self.info().startedBy;
      await (by ? pispark.raise(asText(questions)) : raise());
      return {
        content: [
          {
            type: "text",
            text: by
              ? "Asked the session that started you. Your turn is over: its answer arrives as a message."
              : "The card is shown. Your turn is over: say nothing more until the person's message with the answers.",
          },
        ],
        // The page sees calls under ids of its own, so the card carries the one its answers are kept by.
        details: { card: call },
        terminate: true,
      };
    },
  });

  const place = (ctx: ExtensionContext) => {
    // Options may show pictures from the session's files, a folder that is made with its first file.
    const files = join(ctx.sessionManager.getSessionDir(), "files");
    placed = pispark.ui.place(`item.tool:${TOOL}`, {
      component: new URL("./Questions.svelte", import.meta.url),
      ...(existsSync(files) ? { files } : {}),
      props: { current: card?.call, answers },
      calls: {
        keep: async (data) => {
          const kept = data as unknown as Kept;
          pi.appendEntry(ANSWERED, kept);
          take(kept);
          show();
          if (kept.dismissed) await raise();
        },
        // While the agent works, the answers wait until it is done.
        queue: (text) => pi.sendUserMessage(String(text), { deliverAs: "followUp" }),
      },
    });
  };

  pi.on("session_start", (_event, ctx) => {
    restore(ctx);
    pispark.ui.place("markdown.fence:replies", { component: new URL("./Replies.svelte", import.meta.url) });
    place(ctx);
  });
  pi.on("session_tree", (_event, ctx) => {
    restore(ctx);
    show();
  });
  // Any message from the person answers what was raised. A card still open when the agent is done needs them again.
  pi.on("agent_end", async () => {
    if (card && !pispark.self.info().startedBy) await raise();
  });
});
