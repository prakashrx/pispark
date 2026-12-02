import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { type FSWatcher, mkdirSync, watch } from "node:fs";
import { Type } from "typebox";
import { begin, describe, keep, look, places, rollBack, routine, unpublished, type Places } from "./app.js";

/**
 * App Builder's own part: the app it builds, shown beside the conversation, and what a person does
 * with it there (go back to an earlier version, run a routine once, ask for a fix).
 *
 * The session works in the app's own folder (made empty by PiSpark for "New app"), so what it
 * changes is the app. PiSpark loads a change once, when the turn ends or when `app_check` asks how
 * the app stands; a turn that changed the app and ends with it loading is kept as a version here
 * (`app.ts`), so every change can be undone.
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
}

/** Where an app shows at its own address, on this PiSpark: the server listens where `PORT` says. */
const address = (app: string) => `http://127.0.0.1:${process.env.PORT ?? "3000"}/#/app/${app}`;
const said = (text: string) => ({ content: [{ type: "text" as const, text }], details: undefined });
/** An app's files settle before the view reads them again. */
const QUIET_MS = 400;
const RUN_SECONDS = 300;

export default function appBuilder(pi: ExtensionAPI) {
  let host: Api | undefined;
  pi.events.emit("pispark:api", (api: Api) => (host = api));
  /** The app this session builds; none when it works anywhere else. */
  let at: Places | undefined;
  let watching: FSWatcher[] = [];
  let settle: ReturnType<typeof setTimeout> | undefined;
  /** Whether the agent is at rest, so a message to it starts a turn now. */
  let idle = () => true;
  /** The app's files changed while the agent worked: when it is done, the change is kept and the Preview comes forward. */
  let touched = false;
  /** The session closed: nothing is shown or kept after that. */
  let closed = false;

  const show = (attention = false) => {
    if (!at || closed) return;
    let props: Record<string, unknown>;
    try {
      props = { ...look(at) };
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
    clearTimeout(settle);
    settle = setTimeout(show, QUIET_MS);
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
  /**
   * Over the reply box once a change is kept: the version, and Undo to the version before.
   * Nothing while the next turn runs.
   */
  const offerKept = (version?: { n: number; before?: number }) => {
    if (!at || closed) return;
    pi.events.emit("pispark:view", {
      point: "session.input.above",
      key: "kept",
      ...(version ? { component: new URL("./Kept.svelte", import.meta.url), props: { n: version.n, before: version.before }, calls } : {}),
    });
  };
  /** A change that loads is kept as a version, so it can be undone. With `attention`, the Preview comes forward. */
  const keepIfLoads = async (attention: boolean) => {
    if (!at || !look(at).home) return;
    const stands = await standing();
    if (stands.ok && !closed) {
      const before = look(at).runs;
      const version = keep(at);
      if (version) offerKept({ n: version.n, ...(before !== undefined ? { before } : {}) });
    }
    show(attention);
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
    rollBack: (request: { n?: unknown }) => {
      if (!at || typeof request?.n !== "number") throw new Error("Name the version to go back to.");
      rollBack(at, request.n);
      offerKept();
      show();
      return { n: request.n };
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

  pi.on("session_start", (_event, ctx) => {
    closed = false;
    at = places(ctx.cwd);
    idle = () => ctx.isIdle();
    if (!at) return;
    try {
      begin(at);
    } catch (error) {
      ctx.ui.notify(`The app's first version could not be kept: ${(error as Error).message}`, "error");
    }
    watchFolder();
    // PiSpark's New app and Change open the Preview beside the conversation where there is room; on a phone the
    // conversation comes first. Either way the Preview comes forward when work on the app is done (agent_end).
    show();
    greet(!ctx.sessionManager.getBranch().some((entry) => entry.type === "message"));
  });
  pi.on("agent_start", () => {
    touched = false;
    offerKept();
  });
  // A turn ends with the app's change kept, when it loads: this turn's, or one made by hand since the last version.
  // Work that changed the app brings the Preview to the front, even where the agent looked at the app in the
  // Browser view meanwhile: what the person wants to see when it is done is the app.
  pi.on("agent_end", () => {
    const attention = touched;
    touched = false;
    clearTimeout(settle);
    if (!at || (!attention && !look(at).changed)) return;
    void keepIfLoads(attention).catch(() => show(attention));
  });
  pi.on("session_shutdown", () => {
    closed = true;
    clearTimeout(settle);
    for (const each of watching) each.close();
    watching = [];
  });

  pi.registerTool({
    name: "app_check",
    label: "Check the app",
    description:
      "Load the app with its files as they are now and say how it stands: that it loaded and which pages it offers, or why it did not load (the file and the error), and what its code reported as errors. The app the person uses is this one: PiSpark loads your change now, and again when your turn ends. Call it after every change, before you look at the app in the browser or tell the person it is ready. With `changes`, also record what this change does for the person, which is kept with it as a version they can go back from.",
    promptSnippet: "Load the app with your change and say whether it runs; record what changed for the person.",
    promptGuidelines: [
      "After changing the app's files, call app_check and fix what it reports before anything else. Never end your turn with an app that does not load: the person's app is down until it does.",
      "When the change is ready to try, pass app_check `changes`: one to five short plain lines on what is different for the person.",
    ],
    parameters: Type.Object(
      {
        changes: Type.Optional(
          Type.Array(Type.String({ minLength: 1, maxLength: 200 }), {
            maxItems: 8,
            description:
              'What this change does for the person, in plain words, newest wording replaces the last: ["Each story shows its source"].',
          }),
        ),
      },
      { additionalProperties: false },
    ),
    async execute(_id, { changes }) {
      if (!at)
        return said(
          "This session does not build an app: there is nothing to check. An app is built from Home, with New app, or Change on an app.",
        );
      if (changes) describe(at, changes);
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
            ? `Switched off: ${off.map((each) => `"${each.name}"`).join(", ")}. Only the person switches a routine on, in App info; tell them.`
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
          "PiSpark loads your change when you call app_check, and once more when your turn ends; not at every file you write. A turn that changed the app and ends with it loading is kept as a version, which the person can go back from in the Preview.",
          `The app's data is ${at.data}: its real data. The app's code finds it as its working folder (ctx.cwd). Anything you add there to try something, take out again before you finish.`,
          "The person sees the app running in the Preview view (beside this conversation, or a screen of its own on a phone), at phone and desktop size, and on Home. It comes forward by itself when you finish work that changed the app: no need to tell them to open it.",
          `To look at the app yourself, open ${address(at.app)} in the browser, at phone size and at desktop size.`,
          "Never switch a routine on or let the app stay awake yourself (`routine:` and `hold:` in agent.json's on and off): those are the person's, in App info.",
          ...(earlier.length
            ? [
                `Changes made in a draft before apps changed in place, and never published, are kept in ${earlier[0]}. Bring them in only if the person asks.`,
              ]
            : []),
        ]
      : [
          "## No app here",
          "Your working folder is not an app's folder, so there is nothing to preview from this session. An app is built from Home: New app, or Change on an app's icon. Say so if the person asks for an app here.",
        ];
    return { systemPrompt: `${event.systemPrompt}\n\n${lines.join("\n")}` };
  });
}
