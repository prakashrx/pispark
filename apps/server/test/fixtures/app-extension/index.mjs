// An app's extension: an ordinary Pi extension that offers two views of its session, which PiSpark
// shows as the app's pages (the app agent's `home` names the first), and asks a question from its
// own code when the home page's button is pressed. A third page starts sessions in code and shows
// their conversations.
import { extension } from "@pispark/extension";

const file = (name) => new URL(name, import.meta.url);

export default extension((pi, pispark) => {
  let ui;
  let refreshed = 0;
  let fresh = 3;
  const today = () =>
    pispark.ui.place("session.view", {
      key: "today",
      title: "Today",
      component: file("./Today.svelte"),
      props: { refreshed, fresh },
      // What is new on the page: shown with its name among the views.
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
    await pispark.note(`Refreshed ${refreshed} ${refreshed === 1 ? "time" : "times"}`);
  };
  pi.on("session_start", (_event, ctx) => {
    ui = ctx.ui;
    today();
    pispark.ui.place("session.view", { key: "saved", title: "Saved", component: file("./Saved.svelte") });
    // A page whose steps are sessions this app starts in code, each shown as PiSpark's own conversation.
    pispark.ui.place("session.view", {
      key: "steps",
      title: "Steps",
      component: file("./Steps.svelte"),
      calls: {
        start: async () => {
          const step = (title, brief) => pispark.sessions.start({ title, brief, keep: true });
          await step("Draft", "Say what the draft says.");
          await step("Review", "Say what the review says.");
        },
      },
    });
  });
});
