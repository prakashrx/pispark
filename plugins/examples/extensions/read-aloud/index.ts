import { extension } from "@pispark/extension";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Models of a kind Pi has none of. A small button beside Send reads the last reply aloud with any
 * text-to-speech model the person is connected to: `pispark.models` finds one and speaks with the
 * provider's own sign-in, so the extension never asks for a key. The audio is written to the
 * session's folder and played from there.
 */
export default extension((pi, pispark) => {
  let folder = "";
  let lastReply = "";

  pi.on("message_end", (event) => {
    const message = event.message;
    if (message.role === "assistant")
      lastReply = message.content
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("\n")
        .trim();
  });

  pi.on("session_start", (_event, ctx) => {
    folder = join(ctx.sessionManager.getSessionDir(), "extensions", "read-aloud");
    mkdirSync(folder, { recursive: true });
    pispark.ui.place("session.input.actions", {
      key: "read-aloud",
      component: new URL("./Speak.svelte", import.meta.url),
      files: folder,
      calls: {
        speak: async (_data, { signal }) => {
          if (!lastReply) throw new Error("There is no reply to read yet.");
          const [model] = await pispark.models.getAvailableOfType("text-to-speech", { signal });
          if (!model) throw new Error("Connect a provider with a text-to-speech model to hear replies.");
          const audio = await pispark.models.speak(model, lastReply.slice(0, 4000), { signal });
          const name = `reply-${Date.now()}.${audio.type.includes("wav") ? "wav" : "mp3"}`;
          writeFileSync(join(folder, name), audio.data);
          return name;
        },
      },
    });
  });
});
