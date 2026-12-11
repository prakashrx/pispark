// A stand-in for something that builds an app: an ordinary agent whose view shows an app (here
// Feed app) beside its conversation, at a phone's width or the width it has.
import { extension } from "@pispark/extension";

export default extension((_pi, pispark) => {
  pispark.ui.place("session.view", {
    key: "preview",
    title: "Preview",
    component: new URL("./Bench.svelte", import.meta.url),
    props: { agent: "feed-app" },
  });
});
