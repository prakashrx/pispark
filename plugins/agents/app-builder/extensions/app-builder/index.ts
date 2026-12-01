import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { type FSWatcher, existsSync, mkdirSync, watch } from "node:fs";
import { Type } from "typebox";
import { begin, copyData, describe, discard, look, places, publish, rollBack, routine, type Places } from "./draft.js";

/**
 * App Builder's own part: the draft it builds in, shown beside the conversation, and what a
 * person does with it there (publish, go back a version, copy the data again, give the draft up).
 *
 * The session works in a draft's folder (an agent with `"draft": "<app>"` in its agent.json, made
 * empty by PiSpark when "New app" or "Change" is pressed). Everything else is done here, as work on
 * folders (`draft.ts`). PiSpark shows the draft itself, in the view, as the app it is.
 *
 * Only the person publishes: publishing is a button of the view, and no tool does it.
 */

/** What PiSpark hands an extension that asks (`pispark:api`): the part used here. */
interface Answer {
  ok: boolean;
  text: string;
  data?: unknown;
}
interface Api {
  /** How an app stands, opened and brought up to date first. */
  app(agent: string): Promise<Answer & { problem?: string; pages?: { key: string; title: string }[]; errors?: string[] }>;
  startSession(fields: { brief: string; title?: string; agent?: string; folder?: string; collect?: boolean }): Promise<Answer>;
  wait(fields: { ids?: string[]; seconds?: number }, signal?: AbortSignal): Promise<Answer>;
}

/** Where a draft shows as the app it is, on this PiSpark: the server listens where `PORT` says. */
const address = (draft: string) => `http://127.0.0.1:${process.env.PORT ?? "3000"}/#/app/${draft}`;
const said = (text: string) => ({ content: [{ type: "text" as const, text }], details: undefined });
/** A draft's files settle before the view reads them again. */
const QUIET_MS = 400;
const RUN_SECONDS = 300;

export default function appBuilder(pi: ExtensionAPI) {
  let host: Api | undefined;
  pi.events.emit("pispark:api", (api: Api) => (host = api));
  /** The draft this session builds in; none when it works anywhere else. */
  let at: Places | undefined;
  let watching: FSWatcher[] = [];
  let settle: ReturnType<typeof setTimeout> | undefined;
  /** Whether the agent is at rest, so a message to it starts a turn now. */
  let idle = () => true;
  /** The draft's files changed while the agent worked: when it is done, the Preview comes forward to show the result. */
  let touched = false;

  const show = (attention = false) => {
    if (!at) return;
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
    if (!at) return;
    const seen = on ? look(at) : undefined;
    pi.events.emit("pispark:view", {
      point: "session.header",
      key: "start",
      ...(seen ? { component: new URL("./Start.svelte", import.meta.url), props: { name: seen.name, published: seen.published } } : {}),
    });
  };
  const changed = () => {
    touched = true;
    clearTimeout(settle);
    settle = setTimeout(show, QUIET_MS);
  };
  const watchFolders = () => {
    for (const each of watching) each.close();
    watching = [];
    if (!at) return;
    // The draft as it is built, and the app when it is published or goes back a version.
    for (const folder of [at.draft, at.published])
      try {
        if (existsSync(folder)) watching.push(watch(folder, { recursive: true }, changed).on("error", () => {}));
      } catch {
        /* Not watched: the view still reads the folder whenever it is asked to do something. */
      }
  };
  /** The draft must run before it goes on Home. */
  const standing = async () => {
    if (!host) throw new Error("Not available here: this session is not hosted by PiSpark.");
    return host.app(at!.draftId);
  };
  /** One run of a routine, in the draft: a session of the draft's agent, in the draft's data. */
  const run = async (id: string, signal?: AbortSignal): Promise<string> => {
    const found = at && routine(at, id);
    if (!at || !found) throw new Error(`The draft has no routine "${id}".`);
    if (!host) throw new Error("Not available here: this session is not hosted by PiSpark.");
    mkdirSync(at.draftData, { recursive: true });
    const started = await host.startSession({
      brief: found.prompt,
      title: `${found.name} (draft)`,
      agent: at.draftId,
      folder: at.draftData,
      collect: true,
    });
    const handle = (started.data as { id?: string } | undefined)?.id;
    if (!started.ok || !handle) throw new Error(started.text);
    const done = await host.wait({ ids: [handle], seconds: RUN_SECONDS }, signal);
    return done.text;
  };

  const calls = {
    publish: async () => {
      if (!at) throw new Error("This session does not work in a draft.");
      const stands = await standing();
      if (!stands.ok) throw new Error(stands.text);
      const version = publish(at);
      watchFolders();
      show();
      return { n: version.n };
    },
    rollBack: (request: { n?: unknown; data?: unknown }) => {
      if (!at || typeof request?.n !== "number") throw new Error("Name the version to go back to.");
      rollBack(at, request.n, request.data === true);
      show();
      return { n: request.n };
    },
    discard: () => {
      if (!at) throw new Error("This session does not work in a draft.");
      discard(at);
      show();
      return {};
    },
    copy: () => {
      if (!at) throw new Error("This session does not work in a draft.");
      copyData(at);
      show();
      return {};
    },
    /** Loads the draft again, whatever state it is in. */
    reload: async () => {
      if (!at) throw new Error("This session does not work in a draft.");
      const stands = await standing();
      return { ok: stands.ok, text: stands.text };
    },
    run: async (request: { id?: unknown }, context?: { signal?: AbortSignal }) => {
      if (typeof request?.id !== "string") throw new Error("Name the routine.");
      // The view does not wait for the run: it is told it started, and the run shows under this session.
      void run(request.id, context?.signal).catch(() => {});
      return {};
    },
    /** The person asks App Builder to put right a draft that does not load. */
    fix: (request: { problem?: unknown }, _context?: unknown) => {
      const why = typeof request?.problem === "string" && request.problem ? `\n\n${request.problem.slice(0, 600)}` : "";
      void pi.sendUserMessage(`The draft does not load. Find out why and fix it.${why}`, idle() ? undefined : { deliverAs: "followUp" });
      return {};
    },
  };

  pi.on("session_start", (_event, ctx) => {
    at = places(ctx.cwd);
    idle = () => ctx.isIdle();
    if (!at) return;
    try {
      begin(at);
    } catch (error) {
      ctx.ui.notify(`The app could not be copied into its draft: ${(error as Error).message}`, "error");
    }
    watchFolders();
    // PiSpark's New app and Change open the Preview beside the conversation where there is room; on a phone the
    // conversation comes first. Either way the Preview comes forward when work on the draft is done (agent_end).
    show();
    greet(!ctx.sessionManager.getBranch().some((entry) => entry.type === "message"));
  });
  // Work that changed the draft ends with the Preview in front, even where the agent looked at the draft in the
  // Browser view meanwhile: what the person wants to see when it is done is the app, not the agent's own check.
  pi.on("agent_start", () => {
    touched = false;
  });
  pi.on("agent_end", () => {
    if (!touched) return;
    touched = false;
    clearTimeout(settle);
    show(true);
  });
  pi.on("session_shutdown", () => {
    clearTimeout(settle);
    for (const each of watching) each.close();
    watching = [];
  });

  pi.registerTool({
    name: "app_check",
    label: "Check the draft",
    description:
      "Load the draft with its files as they are now and say how it stands: that it loaded and which pages it offers, or why it did not load (the file and the error), and what its code reported as errors. Call it after every change to the draft, before you look at it in the browser or tell the person it is ready. With `changes`, also record what this draft changes for the person since the version on Home, which they read when they publish.",
    promptSnippet: "Load the draft and say whether it runs; record what changed for the person.",
    promptGuidelines: [
      "After changing the draft's files, call app_check and fix what it reports before anything else.",
      "When the draft is ready to try, pass app_check `changes`: one to five short plain lines on what is different for the person. Never say that you published: only the person publishes, with the Publish button beside the conversation.",
    ],
    parameters: Type.Object(
      {
        changes: Type.Optional(
          Type.Array(Type.String({ minLength: 1, maxLength: 200 }), {
            maxItems: 8,
            description:
              'What this draft changes for the person, in plain words, newest wording replaces the last: ["Each story shows its source"].',
          }),
        ),
      },
      { additionalProperties: false },
    ),
    async execute(_id, { changes }) {
      if (!at)
        return said(
          "This session does not work in a draft: there is no draft to check. A draft is made with New app on Home, or Change on an app.",
        );
      if (changes) describe(at, changes);
      const seen = look(at);
      if (!seen.home)
        return said(
          'The draft is not an app yet: its agent.json names no home view. Add an extension that offers a session.view, select it under resources.extensions, and set "home" to that view\'s key.',
        );
      const stands = await standing();
      show();
      return said(
        [
          stands.text,
          seen.published
            ? seen.changed
              ? "It differs from the version on Home."
              : "It is the same as the version on Home."
            : "It has never been published.",
        ].join(" "),
      );
    },
  });
  pi.registerTool({
    name: "app_run_routine",
    label: "Run a routine once",
    description:
      "Run one of the draft's routines once, now, in the draft and on the draft's copy of the data, and return how it ended. A draft's routines never run on their own, so this is the way to try one. It can take minutes.",
    promptSnippet: "Run one of the draft's routines once, on the draft's data.",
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
    const lines = at
      ? [
          "## The draft",
          `You are building the app "${look(at).name}" in a draft. The draft is the agent in your working folder (${at.draft}); it becomes the app "${at.app}" when the person publishes it.`,
          existsSync(at.published)
            ? `The app is on Home. Its files are in ${at.published}: read them if you need to, never change them. Only publishing changes the app.`
            : "The app is not on Home yet.",
          `The draft's data folder is ${at.draftData}${existsSync(at.appData) ? `, a copy of the app's data (${at.appData}, which you leave alone)` : ""}. The app's code finds its data folder as its working folder (ctx.cwd).`,
          "The person sees the draft running in the Preview view (beside this conversation, or a screen of its own on a phone), at phone and desktop size. It reloads by itself when its files change, and comes forward by itself when you finish work that changed the draft: no need to tell them to open it.",
          `To look at the draft yourself, open ${address(at.draftId)} in the browser, at phone size and at desktop size.`,
          "After a change, call app_check. Only the person publishes.",
        ]
      : [
          "## No draft here",
          "Your working folder is not a draft of an app, so there is nothing to preview or publish from this session. An app is built from Home: New app, or Change on an app's icon. Say so if the person asks for an app here.",
        ];
    return { systemPrompt: `${event.systemPrompt}\n\n${lines.join("\n")}` };
  });
}
