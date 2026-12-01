// A stand-in for something that builds an app: an ordinary agent whose view shows an app (here a
// draft of Feed app) beside its conversation, at a phone's width or the width it has.
export default function (pi) {
  pi.events.emit("pispark:view", {
    point: "session.view",
    key: "preview",
    title: "Preview",
    component: new URL("./Bench.svelte", import.meta.url),
    props: { agent: "feed-draft" },
  });
}
