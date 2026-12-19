import { extension } from "@pispark/extension";
import { Type } from "typebox";

/**
 * Your own card for your own tool, and for your own messages. `item.tool:dice_roll` draws every
 * call of the tool (with its live progress) instead of PiSpark's tool row; `item.custom:dice-luck`
 * draws the messages `/luck` sends. In a terminal, Pi's own rendering is used instead.
 */
export default extension((pi, pispark) => {
  pi.registerTool({
    name: "dice_roll",
    label: "Roll dice",
    description: "Roll some six-sided dice and answer the faces.",
    parameters: Type.Object({ count: Type.Integer({ minimum: 1, maximum: 6 }) }),
    async execute(_id, { count }, signal, onUpdate) {
      const faces: number[] = [];
      for (let i = 0; i < count; i++) {
        if (signal?.aborted) throw new Error("Stopped.");
        await new Promise((resolve) => setTimeout(resolve, 300));
        faces.push(1 + Math.floor(Math.random() * 6));
        // Progress reaches the card while the tool runs.
        onUpdate?.({ content: [{ type: "text", text: `Rolled ${faces.length} of ${count}` }], details: { faces: [...faces], count } });
      }
      return { content: [{ type: "text", text: `Rolled ${faces.join(", ")}` }], details: { faces, count } };
    },
  });

  pi.registerCommand("luck", {
    description: "Leave a lucky number in the conversation",
    handler: async () => {
      const number = 1 + Math.floor(Math.random() * 99);
      // `display: true` shows it; the model sees it too, as context, on the next turn.
      pi.sendMessage({ customType: "dice-luck", content: `Lucky number: ${number}`, display: true, details: { number } });
    },
  });

  pi.on("session_start", () => {
    pispark.ui.place("item.tool:dice_roll", { component: new URL("./Roll.svelte", import.meta.url) });
    pispark.ui.place("item.custom:dice-luck", { component: new URL("./Luck.svelte", import.meta.url) });
  });
});
