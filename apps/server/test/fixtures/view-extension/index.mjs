// An extension that shows Svelte components in PiSpark's contribution points (`pispark.ui.place`),
// and gives each the functions it may call.
import { mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { extension } from "@pispark/extension";

const file = (name) => new URL(name, import.meta.url);

export default extension((pi, pispark) => {
  // What is placed, by point and key: placing again at the same point and key replaces it.
  const placed = new Map();
  // Whatever a test offers goes as it is (`attention` too), so PiSpark's checks of it are what is tested.
  const show = (_pi, { point, ...placement }) => {
    const at = `${point}\u0000${placement.key ?? ""}`;
    if (placement.component) placed.set(at, pispark.ui.place(point, placement));
    else placed.get(at)?.remove();
  };
  // The count is the session's state: saved in Pi's session with appendEntry, and read back from the
  // session's branch when the session starts, so it survives a restart and follows forks.
  let count = 0;
  pi.on("session_start", (_event, ctx) => {
    const saved = ctx.sessionManager.getBranch().findLast((entry) => entry.type === "custom" && entry.customType === "counter");
    count = saved?.data?.count ?? 0;
    counter();
  });
  const counter = () =>
    show(pi, {
      point: "session.input.above",
      key: "counter",
      component: file("./Counter.svelte"),
      props: { count },
      lines: {
        echo: (line) => {
          line.send(new Uint8Array([1, 2, 3]));
          return { heard: (said) => (said === "bye" ? line.close() : line.send({ said })), closed: () => ((count += 100), counter()) };
        },
      },
      calls: {
        add: (by) => {
          count += by ?? 1;
          pi.appendEntry("counter", { count });
          counter();
          return count;
        },
        jam: () => {
          throw new Error("The counter is jammed");
        },
        // Waits until PiSpark gives up on it.
        hang: (_data, { signal }) => new Promise((resolve) => signal.addEventListener("abort", resolve)),
        notJson: () => () => {},
      },
    });
  counter();
  // A question the counter draws itself, where PiSpark would show a card.
  pi.registerCommand("own", {
    handler: async () => {
      const answer = await pispark.ui.ask("Count this?", { data: { by: 5 } });
      if (answer === "yes") count += 5;
      counter();
    },
  });

  let on = false;
  const toggle = () =>
    show(pi, {
      point: "session.input.actions",
      component: file("./Toggle.svelte"),
      props: { on },
      calls: {
        flip: () => {
          on = !on;
          toggle();
          return on;
        },
      },
    });
  toggle();

  show(pi, { point: "session.title", component: file("./Chip.svelte"), props: { text: "fixture chip" } });
  show(pi, { point: "session.status", component: file("./Footer.svelte"), props: { text: "Fixture footer" } });
  // A panel in the session's Details, under its own title.
  show(pi, {
    point: "session.details",
    key: "notes",
    title: "Fixture notes",
    component: file("./Footer.svelte"),
    props: { text: "Fixture details panel" },
  });
  show(pi, {
    point: "session.header",
    component: file("./Banner.svelte"),
    props: { text: "Fixture banner" },
    calls: {
      removeCounter: () => show(pi, { point: "session.input.above", key: "counter" }),
      placeOutside: () => show(pi, { point: "session.input.below", component: file("../Outside.svelte") }),
      placeBroken: () => show(pi, { point: "session.input.below", key: "broken", component: file("./Broken.svelte") }),
      placeNowhere: () => show(pi, { point: "side.panel", component: file("./Chip.svelte") }),
      placeTakenProp: () => show(pi, { point: "session.input.below", component: file("./Chip.svelte"), props: { data: [] } }),
      // A renderer for one language of fenced Markdown blocks; a family point needs a language.
      placeFence: () => show(pi, { point: "markdown.fence:chart", component: file("./Chip.svelte") }),
      placeFenceWithoutLanguage: () => show(pi, { point: "markdown.fence:", component: file("./Chip.svelte") }),
      // The extension has the agent work: a user message, or a custom message that starts a turn.
      ask: (text) => {
        pi.sendUserMessage(text);
        return true;
      },
      nudge: (text) => {
        pi.sendMessage({ customType: "nudge", content: text, display: true }, { triggerTurn: true });
        return true;
      },
      placePage: () => page(),
      removePage: () => page("off"),
      // Anything a test wants to offer, with the page's component.
      offer: (view) => show(pi, { component: file("./Page.svelte"), ...view }),
    },
  });
  // A whole view of the session, offered beside the conversation. It imports a static file and
  // reads a data file from `files`. "/page" offers it, "/page show" also asks to be shown,
  // "/page sheet" has it rise as a sheet on a phone, "/page off" removes it (as its own button does) and "/page second" offers another, with a badge,
  // which asks for half the screen and puts a control of its own in the panel's bar.
  const page = (how, ctx) => {
    if (how === "off") return show(pi, { point: "session.view", key: "page" });
    if (how === "workers") return workers(ctx);
    const second = how === "second";
    show(pi, {
      point: "session.view",
      key: second ? "second" : "page",
      title: second ? "Second page" : "Fixture page",
      component: file("./Page.svelte"),
      props: { title: second ? "Second page" : "Fixture page", tools: second },
      files: file("./data/"),
      calls: { remove: () => page("off") },
      ...(how === "show" ? { attention: true } : {}),
      // The second page says two things wait in it.
      ...(second ? { badge: 2, wide: true } : {}),
      ...(how === "sheet" ? { sheet: true } : how === "full" ? { sheet: "full" } : {}),
    });
  };
  pi.registerCommand("page", {
    description: "Offer the fixture page;  'show' asks to show it",
    handler: async (args, ctx) => page(args.trim(), ctx),
  });
  // "/page workers": a view of the sessions this one started, which also takes a file from the
  // person into a folder of the session's own and says what arrived.
  const workers = (ctx) => {
    const inbox = join(ctx.sessionManager.getSessionDir(), "fixture-inbox");
    mkdirSync(inbox, { recursive: true });
    show(pi, {
      point: "session.view",
      key: "workers",
      title: "Workers",
      component: file("./Workers.svelte"),
      files: inbox,
      writable: true,
      attention: true,
      calls: { received: (name) => `${name}: ${statSync(join(inbox, name)).size} bytes` },
    });
  };
  show(pi, { point: "item.tool:shout", component: file("./Shout.svelte") });
  // Calls one after another of this tool are one component.
  show(pi, { point: "item.tool:chant", component: file("./Chant.svelte"), group: "chant" });
  show(pi, { point: "item.custom:note", component: file("./Note.svelte") });

  pi.registerTool({
    name: "shout",
    label: "Shout",
    description: "Shout a word",
    parameters: { type: "object", properties: { word: { type: "string" } }, required: ["word"] },
    async execute(_id, params) {
      return { content: [{ type: "text", text: params.word.toUpperCase() }], details: { loud: params.word.toUpperCase() } };
    },
  });
  pi.registerTool({
    name: "chant",
    label: "Chant",
    description: "Chant a word",
    parameters: { type: "object", properties: { word: { type: "string" } }, required: ["word"] },
    execute: async (_id, params) => ({ content: [{ type: "text", text: params.word }], details: {} }),
  });
  pi.registerCommand("note", { handler: async (args) => pi.appendEntry("note", { text: args.trim() }) });
});
