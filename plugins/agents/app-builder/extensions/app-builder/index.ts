import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { type FSWatcher, mkdirSync, watch } from "node:fs";
import { relative, resolve } from "node:path";
import { Type } from "typebox";
import { allow, look, places, routine, unpublished, type Places } from "./app.js";
import { remember, settle, undo, undoable } from "./undo.js";

/**
 * App Builder's own part: the app it builds, shown beside the conversation, and what a person does
 * with it there (undo the newest change, run a routine once, ask for a fix), and asking the person,
 * once, whether the app may work on its own (its routines, staying awake).
 *
 * The session works in the app's own folder (made empty by PiSpark for "New app"), so what it
 * changes is the app. PiSpark loads a change once, when the turn ends or when `app_check` asks how
 * the app stands. When a turn starts, the app is copied aside, so the turn's change can be undone
 * (`undo.ts`).
 */

/** What PiSpark hands an extension that asks (`pispark:api`): the part used here. */
interface Answer {
  ok: boolean;
  text: string;
  data?: unknown;
}
interface Standing extends Answer {
  problem?: string;
  pages?: { key: string; title: string }[];
  errors?: string[];
  held?: { extension: string; reason: string };
  holdAsked?: { extension: string; reason: string };
  log?: { at: string; level: string; text: string; from: string }[];
}
interface Api {
  /** How an app stands, opened and brought up to date first, with what keeps it awake and its newest log lines. */
  app(agent: string): Promise<Standing>;
  startSession(fields: { brief: string; title?: string; agent?: string; folder?: string; collect?: boolean }): Promise<Answer>;
  wait(fields: { ids?: string[]; seconds?: number }, signal?: AbortSignal): Promise<Answer>;
  /** Where this PiSpark reaches itself, on its own computer, and its data folder. */
  place: { address: string; home: string };
}

const said = (text: string) => ({ content: [{ type: "text" as const, text }], details: undefined });
/** An app's files settle before the view reads them again. */
const QUIET_MS = 400;
const RUN_SECONDS = 300;
/** What the person answered about working on its own, kept in the session (`pi.appendEntry`). */
const ANSWERED = "app-builder-answered";

export default function appBuilder(pi: ExtensionAPI) {
  let host: Api | undefined;
  pi.events.emit("pispark:api", (api: Api) => (host = api));
  /**
   * Where the agent's own browser, on the server, opens an app: PiSpark's address as it reaches itself
   * (`place.address`). Not the person's: they may be on a phone. Unset outside PiSpark.
   */
  const address = (app: string) => (host?.place.address ? `${host.place.address}/#/app/${app}` : undefined);
  /** The app this session builds; none when it works anywhere else. */
  let at: Places | undefined;
  let watching: FSWatcher[] = [];
  let quiet: ReturnType<typeof setTimeout> | undefined;
  /** Whether the agent is at rest, so a message to it starts a turn now. */
  let idle = () => true;
  /** The app's files changed while the agent worked: when it is done, Undo is offered and the Preview comes forward. */
  let touched = false;
  /** The session closed: nothing is shown or kept after that. */
  let closed = false;
  /** Switches the person has answered (`routine:<id>`, `hold:<extension>`), either way: never asked again. */
  const answered = new Set<string>();
  /** What the ask offers now: the switches Allow turns on. */
  let asking: string[] = [];

  const show = (attention = false) => {
    if (!at || closed) return;
    let props: Record<string, unknown>;
    try {
      props = { ...look(at), undoable: undoable(at) };
    } catch {
      // Read while a file was half written: the next change shows it.
      return;
    }
    pi.events.emit("pispark:view", {
      point: "session.view",
      key: "preview",
      title: "Preview",
      wide: true,
      component: new URL("./Preview.svelte", import.meta.url),
      props,
      calls,
      ...(attention ? { attention: true } : {}),
    });
  };
  /** What the conversation opens on, until something has been said in it. */
  const greet = (on: boolean) => {
    if (!at || closed) return;
    const seen = on ? look(at) : undefined;
    pi.events.emit("pispark:view", {
      point: "session.header",
      key: "start",
      ...(seen ? { component: new URL("./Start.svelte", import.meta.url), props: { name: seen.name, made: seen.home } } : {}),
    });
  };
  const changed = () => {
    touched = true;
    clearTimeout(quiet);
    quiet = setTimeout(show, QUIET_MS);
  };
  const watchFolder = () => {
    for (const each of watching) each.close();
    watching = [];
    if (!at) return;
    try {
      watching.push(watch(at.folder, { recursive: true }, changed).on("error", () => {}));
    } catch {
      /* Not watched: the view still reads the folder whenever it is asked to do something. */
    }
  };
  /** How the app stands: loaded with its files as they are now, or why not. */
  const standing = async () => {
    if (!host) throw new Error("Not available here: this session is not hosted by PiSpark.");
    return host.app(at!.app);
  };
  /** Undo over the reply box while there is a change to undo and the agent is at rest. */
  const offerUndo = (on: boolean) => {
    if (!at || closed) return;
    const shown = on && undoable(at);
    pi.events.emit("pispark:view", {
      point: "session.input.above",
      key: "undo",
      ...(shown ? { component: new URL("./Undo.svelte", import.meta.url), props: { name: look(at).name }, calls } : {}),
    });
  };
  /**
   * Over the reply box while the app wants to work on its own and the person has not answered: its
   * routines that are off, and staying awake when it asks to (`holdAsked`, from how it stands).
   * Hidden while the agent works (`hidden`), and once answered.
   */
  const offerAsk = (stands?: Standing, hidden = false) => {
    if (!at || closed) return;
    const seen = look(at);
    const routines = hidden ? [] : seen.routines.filter((each) => !each.on && !answered.has(`routine:${each.id}`));
    const awake = !hidden && stands?.holdAsked && !answered.has(`hold:${stands.holdAsked.extension}`) ? stands.holdAsked : undefined;
    asking = [...routines.map((each) => `routine:${each.id}`), ...(awake ? [`hold:${awake.extension}`] : [])];
    pi.events.emit("pispark:view", {
      point: "session.input.above",
      key: "ask",
      ...(asking.length
        ? {
            component: new URL("./Ask.svelte", import.meta.url),
            props: { name: seen.name, routines: routines.map(({ id, name, when }) => ({ id, name, when })), ...(awake ? { awake } : {}) },
            calls,
          }
        : {}),
    });
  };
  /** The person answered the ask: remembered in the session, so it is not asked again. */
  const answer = (switches: string[]) => {
    for (const name of switches) answered.add(name);
    pi.appendEntry(ANSWERED, { switches });
  };
  /** The app loaded with its files as they are now, then shown; with `attention`, the Preview comes forward. */
  const load = async (attention: boolean) => {
    const stands = at && look(at).home ? await standing().catch(() => undefined) : undefined;
    show(attention);
    offerAsk(stands);
  };
  /** One run of a routine, now: a session of the app's agent, in the app's data, as its clock would start it. */
  const run = async (id: string, signal?: AbortSignal): Promise<string> => {
    const found = at && routine(at, id);
    if (!at || !found) throw new Error(`The app has no routine "${id}".`);
    if (!host) throw new Error("Not available here: this session is not hosted by PiSpark.");
    mkdirSync(at.data, { recursive: true });
    const started = await host.startSession({
      brief: found.prompt,
      title: `${found.name} (tried)`,
      agent: at.app,
      folder: at.data,
      collect: true,
    });
    const handle = (started.data as { id?: string } | undefined)?.id;
    if (!started.ok || !handle) throw new Error(started.text);
    const done = await host.wait({ ids: [handle], seconds: RUN_SECONDS }, signal);
    return done.text;
  };

  const calls = {
    /** The app goes back to what it was before the newest change, and is loaded so. */
    undo: async () => {
      if (!at) throw new Error("This session does not build an app.");
      if (!idle()) throw new Error("App Builder is at work: undo once it is done.");
      undo(at);
      offerUndo(false);
      await load(false);
      return {};
    },
    /** The person allows the app to work on its own: the switches the ask offered go on, and the app loads with them. */
    allow: async () => {
      if (!at) throw new Error("This session does not build an app.");
      const switches = asking;
      if (!switches.length) return {};
      allow(at, switches);
      answer(switches);
      offerAsk();
      // Loaded again with the switches, an app that asked to stay awake asks again and is held.
      await standing().catch(() => {});
      return {};
    },
    /** Not now: nothing is switched on, and the ask goes away. App info can still switch them on. */
    later: () => {
      answer(asking);
      offerAsk();
      return {};
    },
    /** Loads the app again, whatever state it is in. */
    reload: async () => {
      if (!at) throw new Error("This session does not build an app.");
      const stands = await standing();
      return { ok: stands.ok, text: stands.text };
    },
    run: async (request: { id?: unknown }, context?: { signal?: AbortSignal }) => {
      if (typeof request?.id !== "string") throw new Error("Name the routine.");
      // The view does not wait for the run: it is told it started, and the run shows under this session.
      void run(request.id, context?.signal).catch(() => {});
      return {};
    },
    /** The person asks App Builder to put right an app that does not load. */
    fix: (request: { problem?: unknown }, _context?: unknown) => {
      const why = typeof request?.problem === "string" && request.problem ? `\n\n${request.problem.slice(0, 600)}` : "";
      void pi.sendUserMessage(`The app does not load. Find out why and fix it.${why}`, idle() ? undefined : { deliverAs: "followUp" });
      return {};
    },
  };

  // Outside an app's folder there is no app to build: writing one into the data folder from here makes an app
  // without its own conversation, preview or checks. The person starts one from Home.
  pi.on("tool_call", (event, ctx) => {
    const path = (event.input as { path?: unknown }).path;
    const home = host?.place.home;
    if (at || !home || (event.toolName !== "write" && event.toolName !== "edit") || typeof path !== "string") return undefined;
    const rel = relative(resolve(home), resolve(ctx.cwd, path.replace(/^@/, "")));
    if (rel.startsWith("..") || !/^(agents|apps)([\\/]|$)/.test(rel)) return undefined;
    return {
      block: true,
      reason:
        "Not saved. An app is built in its own conversation, which Home opens: New app (or Change on an app's icon). Tell the person to start it there, with what they asked for.",
    };
  });

  pi.on("session_start", (_event, ctx) => {
    closed = false;
    at = places(ctx.cwd);
    idle = () => ctx.isIdle();
    if (!at) return;
    answered.clear();
    for (const entry of ctx.sessionManager.getEntries())
      if (entry.type === "custom" && entry.customType === ANSWERED) {
        const switches = (entry.data as { switches?: unknown } | undefined)?.switches;
        if (Array.isArray(switches)) for (const name of switches) if (typeof name === "string") answered.add(name);
      }
    watchFolder();
    // PiSpark's New app and Change open the Preview beside the conversation where there is room; on a phone the
    // conversation comes first. Either way the Preview comes forward when work on the app is done (agent_end).
    show();
    greet(!ctx.sessionManager.getBranch().some((entry) => entry.type === "message"));
    offerUndo(true);
    void load(false);
  });
  // A turn starts with the app copied aside: what Undo goes back to, if the turn changes it.
  pi.on("agent_start", () => {
    touched = false;
    offerUndo(false);
    offerAsk(undefined, true);
    if (!at) return;
    try {
      remember(at);
    } catch {
      /* Not copied: this turn's change cannot be undone, and the last one stays undoable. */
    }
  });
  // A turn that changed the app ends with Undo offered, and brings the Preview to the front, even where the agent
  // looked at the app in the Browser view meanwhile: what the person wants to see when it is done is the app.
  pi.on("agent_end", () => {
    const attention = touched;
    touched = false;
    clearTimeout(quiet);
    if (!at) return;
    try {
      settle(at, attention);
    } catch {
      /* Left as it was: the last change stays undoable. */
    }
    offerUndo(true);
    void load(attention);
  });
  pi.on("session_shutdown", () => {
    closed = true;
    clearTimeout(quiet);
    for (const each of watching) each.close();
    watching = [];
  });

  pi.registerTool({
    name: "app_check",
    label: "Check the app",
    description:
      "Load the app with its files as they are now and say how it stands: that it loaded and which pages it offers, or why it did not load (the file and the error), and what its code reported as errors. The app the person uses is this one: PiSpark loads your change now, and again when your turn ends. Call it after every change, before you look at the app in the browser or tell the person it is ready.",
    promptSnippet: "Load the app with your change and say whether it runs.",
    promptGuidelines: [
      "After changing the app's files, call app_check and fix what it reports before anything else. Never end your turn with an app that does not load: the person's app is down until it does.",
    ],
    parameters: Type.Object({}, { additionalProperties: false }),
    async execute() {
      if (!at)
        return said(
          "This session does not build an app: there is nothing to check. An app is built from Home, with New app, or Change on an app.",
        );
      const seen = look(at);
      if (!seen.home)
        return said(
          'This is not an app yet: its agent.json names no home view. Add an extension that offers a session.view, select it under resources.extensions, and set "home" to that view\'s key.',
        );
      const stands = await standing();
      show();
      const off = seen.routines.filter((each) => !each.on);
      return said(
        [
          stands.text,
          off.length
            ? `Switched off: ${off.map((each) => `"${each.name}"`).join(", ")}. When your turn ends, the person is asked above the message box whether it may run on its own; say so, and never switch it on yourself.`
            : "",
        ]
          .filter(Boolean)
          .join(" "),
      );
    },
  });
  pi.registerTool({
    name: "app_status",
    label: "How the app is doing",
    description:
      "Say how the app the person uses is doing now: whether it loads and its pages, what keeps it awake or asks to, and the newest lines of its log (what its code wrote with host.log, and errors PiSpark caught in it, from routines and background work too). Use it when the person says something is wrong, before you guess, and after a change to background work.",
    promptSnippet: "How the app is doing now: loads, stays awake, its newest log lines.",
    parameters: Type.Object({}, { additionalProperties: false }),
    async execute() {
      if (!at) return said("This session does not build an app.");
      const stands = await standing();
      const lines = [stands.text];
      if (stands.held) lines.push(`Kept awake by ${stands.held.extension}: ${stands.held.reason}.`);
      else if (stands.holdAsked) lines.push(`It asks to stay awake (${stands.holdAsked.reason}); the person has not answered.`);
      if (stands.log?.length)
        lines.push(
          "Newest log lines, newest first:",
          ...stands.log.map(
            (entry) => `- ${entry.at} ${entry.level}${entry.from === "failure" ? " (caught by PiSpark)" : ""}: ${entry.text}`,
          ),
        );
      else lines.push("Its log is empty.");
      return said(lines.join("\n"));
    },
  });
  pi.registerTool({
    name: "app_run_routine",
    label: "Run a routine once",
    description:
      "Run one of the app's routines once, now, on the app's real data, and return how it ended. A routine runs on its clock only once the person switches it on, so this is the way to try one. What it sends or changes is real. It can take minutes.",
    promptSnippet: "Run one of the app's routines once, now, on its real data.",
    parameters: Type.Object(
      { id: Type.String({ minLength: 1, maxLength: 64, description: "The routine's id, as in agent.json." }) },
      { additionalProperties: false },
    ),
    async execute(_id, { id }, signal) {
      try {
        return said(await run(id, signal));
      } catch (error) {
        return said((error as Error).message);
      }
    },
  });

  pi.on("before_agent_start", (event) => {
    greet(false);
    const earlier = at ? unpublished(at) : [];
    const lines = at
      ? [
          "## The app",
          `You are building the app "${look(at).name}" (id ${at.app}). Your working folder (${at.folder}) is the app itself: what you change is what the person uses. There is no draft and nothing to publish.`,
          "PiSpark loads your change when you call app_check, and once more when your turn ends; not at every file you write. When your turn ends, the person can undo what it changed in one click; only the newest turn's change can be undone.",
          `The app's data is ${at.data}: its real data. The app's code finds it as its working folder (ctx.cwd). Anything you add there to try something, take out again before you finish.`,
          "The person sees the app running in the Preview view (beside this conversation, or a screen of its own on a phone), at phone and desktop size, and on Apps. It comes forward by itself when you finish work that changed the app: no need to tell them to open it.",
          ...(address(at.app)
            ? [
                `To look at the app yourself, open ${address(at.app)} in the browser, at phone size and at desktop size. That address is for your browser on the server; to point the person at the app, link /#/app/${at.app} (it opens wherever they are).`,
              ]
            : []),
          "Never switch a routine on or let the app stay awake yourself (`routine:` and `hold:` in agent.json's on and off): those are the person's, in App info.",
          ...(earlier.length
            ? [
                `Changes made in a draft before apps changed in place, and never published, are kept in ${earlier[0]}. Bring them in only if the person asks.`,
              ]
            : []),
        ]
      : [
          "## No app here",
          "Your working folder is not an app's folder, so there is nothing to preview from this session. An app is built from Home: New app, or Change on an app's icon. If the person asks for an app here, don't build it: tell them to start it from Home with what they want, and help shape the idea meanwhile.",
        ];
    return { systemPrompt: `${event.systemPrompt}\n\n${lines.join("\n")}` };
  });
}
