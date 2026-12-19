import { extension, type Placed } from "@pispark/extension";

/**
 * State that follows the conversation: the count is saved with `pi.appendEntry` when it changes and
 * read back from the session's branch when it starts, so it survives a restart and follows forks.
 * The component asks for changes with `host.call`; the extension owns the state and updates the
 * placement in place.
 */
export default extension((pi, pispark) => {
  let count = 0;
  let counter: Placed | undefined;

  const set = (next: number) => {
    count = next;
    pi.appendEntry("counter", { count }); // saved with the transcript, never sent to the model
    counter?.update({ props: { count } });
    return count;
  };

  pi.on("session_start", (_event, ctx) => {
    const saved = ctx.sessionManager.getBranch().findLast((entry) => entry.type === "custom" && entry.customType === "counter");
    count = (saved?.type === "custom" && (saved.data as { count?: number })?.count) || 0;
    counter = pispark.ui.place("session.input.above", {
      key: "counter",
      component: new URL("./Counter.svelte", import.meta.url),
      props: { count },
      calls: {
        add: (by) => set(count + (Number(by) || 1)),
        reset: () => set(0),
      },
    });
  });
});
