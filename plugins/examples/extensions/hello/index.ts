import { extension } from "@pispark/extension";

/**
 * The smallest PiSpark extension: one import gives `pispark` beside Pi's own `pi`, and a component
 * is placed in the session's Details when the session starts. Copy this folder to begin your own.
 */
export default extension((pi, pispark) => {
  pi.on("session_start", (_event, ctx) => {
    pispark.ui.place("session.details", {
      key: "hello",
      title: "Hello",
      component: new URL("./Hello.svelte", import.meta.url),
      props: { folder: ctx.cwd, model: ctx.model?.name ?? "No model" },
    });
  });
});
