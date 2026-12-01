// An app's extension: an ordinary Pi extension that offers two views of its session, which PiSpark
// shows as the app's pages (the app agent's `home` names the first), and asks a question from its
// own code when the home page's button is pressed. A third page starts sessions in code and shows
// their conversations.
const file = (name) => new URL(name, import.meta.url);

export default function (pi) {
  let ui;
  // PiSpark's functions for an extension's own code; undefined in terminal Pi.
  let host;
  pi.events.emit("pispark:api", (api) => (host = api));
  let refreshed = 0;
  let fresh = 3;
  const today = () =>
    pi.events.emit("pispark:view", {
      point: "session.view",
      key: "today",
      title: "Today",
      component: file("./Today.svelte"),
      props: { refreshed, fresh },
      // What is new on the page: shown on the app's icon, also while the app is not loaded.
      badge: fresh,
      // The question is asked after the call returns: a call is short, a person's answer is not.
      calls: { refresh: () => void ask(), read },
    });
  const read = () => {
    fresh = Math.max(0, fresh - 1);
    today();
    return fresh;
  };
  const ask = async () => {
    if (!(await ui.confirm("Refresh now?", "This reads every source again."))) return;
    refreshed++;
    today();
    // A note is the app's line on Home.
    await host?.note(`Refreshed ${refreshed} ${refreshed === 1 ? "time" : "times"}`);
  };
  pi.on("session_start", (_event, ctx) => {
    ui = ctx.ui;
    today();
    pi.events.emit("pispark:view", { point: "session.view", key: "saved", title: "Saved", component: file("./Saved.svelte") });
    // A page whose steps are sessions this app starts in code, each shown as PiSpark's own conversation.
    pi.events.emit("pispark:view", {
      point: "session.view",
      key: "steps",
      title: "Steps",
      component: file("./Steps.svelte"),
      calls: {
        start: async () => {
          const step = (title, brief) => host.startSession({ title, brief, collect: true, keep: true });
          await step("Draft", "Say what the draft says.");
          await step("Review", "Say what the review says.");
        },
      },
    });
  });
}
