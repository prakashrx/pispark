// An extension that offers its own view of the session: one Svelte component at `session.view`.
// It needs nothing from the extension but to be offered; everything it shows and does comes from
// the `session` PiSpark gives every component.
import { extension } from "@pispark/extension";

export default extension((_pi, pispark) => {
  pispark.ui.place("session.view", { key: "log", title: "Log", component: new URL("./Log.svelte", import.meta.url) });
});
