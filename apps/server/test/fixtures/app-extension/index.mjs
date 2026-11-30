// An app's extension: an ordinary Pi extension that offers two views of its session, which PiSpark
// shows as the app's pages (the app agent's `home` names the first), and asks a question from its
// own code when the home page's button is pressed. No model is involved.
const file = (name) => new URL(name, import.meta.url);

export default function (pi) {
  let ui;
  let refreshed = 0;
  const today = () =>
    pi.events.emit("pispark:view", {
      point: "session.view",
      key: "today",
      title: "Today",
      component: file("./Today.svelte"),
      props: { refreshed },
      // The question is asked after the call returns: a call is short, a person's answer is not.
      calls: { refresh: () => void ask() },
    });
  const ask = async () => {
    if (!(await ui.confirm("Refresh now?", "This reads every source again."))) return;
    refreshed++;
    today();
  };
  pi.on("session_start", (_event, ctx) => {
    ui = ctx.ui;
    today();
    pi.events.emit("pispark:view", { point: "session.view", key: "saved", title: "Saved", component: file("./Saved.svelte") });
  });
}
