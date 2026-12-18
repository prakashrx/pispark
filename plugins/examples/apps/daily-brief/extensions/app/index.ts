import { extension } from "@pispark/extension";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { watch, type FSWatcher } from "node:fs";
import { Store } from "./store.js";
import { writeBrief } from "./write.js";

/**
 * Daily brief: each morning a routine runs `/brief`, which fetches the person's feeds and weather
 * in plain code and has the app's model choose what matters. The brief is saved in the app's own
 * folder, so the app shows it whichever session wrote it, and a note puts its line on Home.
 */
export default extension((pi, pispark) => {
  let store: Store;
  let ctx: ExtensionContext;
  let closed = false;
  let writing: Promise<void> | undefined;
  let problem = "";
  let watcher: FSWatcher | undefined;

  const show = () => {
    if (closed) return;
    const [latest, ...earlier] = store.data.briefs;
    const shared = { calls: { write: () => void write(), addSource, removeSource, setCity, open } };
    pispark.ui.place("session.view", {
      key: "today",
      title: "Today",
      component: new URL("./Today.svelte", import.meta.url),
      props: { brief: latest, writing: !!writing, problem, city: store.data.city },
      ...shared,
    });
    pispark.ui.place("session.view", {
      key: "earlier",
      title: "Earlier",
      component: new URL("./Earlier.svelte", import.meta.url),
      props: { briefs: earlier.map(({ date, opening, three }) => ({ date, opening, headlines: three.map((story) => story.title) })) },
      ...shared,
    });
    pispark.ui.place("session.view", {
      key: "sources",
      title: "Sources",
      component: new URL("./Sources.svelte", import.meta.url),
      props: { sources: store.data.sources, city: store.data.city },
      ...shared,
    });
  };
  const commit = () => {
    store.save();
    show();
  };

  /** Writes today's brief, in place of one already written today; one at a time, and a second ask waits for it. */
  const write = (context = ctx) =>
    (writing ??= writeNow(context).finally(() => {
      writing = undefined;
      show();
    }));
  async function writeNow(context: ExtensionContext) {
    problem = "";
    queueMicrotask(show);
    try {
      const { brief, failed } = await writeBrief(context, store.data.sources, store.data.city, pispark.signal);
      store.load();
      store.data.briefs = [brief, ...store.data.briefs.filter((each) => each.date !== brief.date)].slice(0, 30);
      store.save();
      if (failed.length) pispark.log("warn", `Could not read ${failed.join(", ")}`);
      pispark.log("info", `Wrote the brief from ${brief.counts.stories} stories`);
      await pispark.note(`Ready · ${brief.three[0]?.title ?? "3 things"}`);
    } catch (error) {
      if (closed) return;
      problem = (error as Error).message;
      pispark.log("error", "The brief could not be written", { error: problem });
    }
  }

  function addSource(input: unknown) {
    const { name, url } = input as { name?: string; url?: string };
    if (!/^https?:\/\/\S+$/.test(url ?? "")) throw new Error("Give the feed's whole address, starting with https://.");
    if (store.data.sources.some((each) => each.url === url)) throw new Error("That source is already there.");
    store.data.sources.push({ name: (name ?? "").trim().slice(0, 40) || new URL(url!).hostname.replace(/^www\./, ""), url: url! });
    commit();
  }
  function removeSource(url: unknown) {
    store.data.sources = store.data.sources.filter((each) => each.url !== url);
    commit();
  }
  function setCity(city: unknown) {
    store.data.city = String(city ?? "")
      .trim()
      .slice(0, 80);
    commit();
  }
  /** A story opened in a conversation of the person's own, to talk it through. */
  const open = (story: unknown) => {
    const { title, link } = story as { title: string; link?: string };
    return pispark.sessions.startForPerson({
      title,
      brief: `Tell me more about this story, briefly, then ask what I'd like to know: ${title}${link ? `\n${link}` : ""}`,
    });
  };

  // The morning run: a routine sends `/brief`, and plain code does the work without a model turn.
  pi.registerCommand("brief", { description: "Write today's brief", handler: (_args, context) => write(context) });

  pi.on("session_start", (_event, context) => {
    ctx = context;
    store = new Store(context.cwd);
    store.load();
    store.save();
    show();
    // Another session (the morning run) may write the brief: show it when the file changes.
    watcher = watch(store.folder, (_kind, file) => {
      if (file !== "brief.json" || closed) return;
      try {
        store.load();
        show();
      } catch {
        /* Half written: the next change shows it. */
      }
    });
    if (!store.data.briefs.length) void write();
  });
  pi.on("session_shutdown", () => {
    closed = true;
    watcher?.close();
  });
});
