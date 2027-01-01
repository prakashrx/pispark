import { join } from "node:path";
import type { EventBus } from "@earendil-works/pi-coding-agent";
import {
  HANDOVER,
  type Arrival,
  type ArrivalAnswer,
  type HoldState,
  type PiSpark,
  type Placement,
  type SelfInfo,
  type StartedProcess,
  type StartedSchedule,
  type StartedSession,
  type Waited,
} from "../../contract/extension.js";
import { LOG_LEVELS } from "../../contract/log.js";
import type { Answer, Verb } from "../../contract/verbs.js";
import { describeSchedule, parseCron } from "../../contract/cron.js";
import type { Json } from "../../contract/stream-ops.js";
import { fits } from "../agents/extension-settings.js";
import { validItemName } from "../agents/format.js";
import type { ExtensionUI } from "../extensions/extension-ui.js";
import type { ExtensionViews } from "../extensions/views.js";
import { runtimeError } from "./errors.js";
import { extensionNameValid } from "./extension-revisions.js";
import type { ExtensionRequest } from "./extension-tool.js";
import type { ForwardRequest } from "./forward-tool.js";
import { CLOSES } from "../remote/remote-access.js";
import { validResultData, validVerb } from "./verbs.js";
import { sessionRef, type AskPerson } from "./reach.js";
import { modelsOf } from "./model-kinds.js";
import type { Session, SessionHost } from "./session.js";

const UNAVAILABLE: Answer = { ok: false, text: "Not available here." };

/** What the requests need of the session that is not public. */
export interface RequestState {
  ui(): ExtensionUI | undefined;
  /** The session is closing or stopped. */
  closed(): boolean;
  /** The current run was cancelled. */
  cancelled(): boolean;
  /** The session as it stands, for `pispark_self inspect` and `pispark.self.info()`. */
  inspect(): SelfInfo;
}

/** What PiSpark's own tools ask of their session (`extensions/pispark.ts`): the same as an extension's `pispark`, in the agent's words. */
export interface OwnTools {
  say(request: Verb, signal?: AbortSignal): Promise<Answer>;
  forward(request: ForwardRequest, signal?: AbortSignal): Promise<string>;
  /** Developing the session's own extensions; only where that is turned on. */
  extension?(request: ExtensionRequest, signal?: AbortSignal): Promise<string>;
}

/**
 * What a session's tools and extensions ask of PiSpark: the verbs about what it started
 * (`contract/verbs.ts`), keeping it loaded, its keys and log, changing its extensions, and the data
 * its answer carries. Extensions get it as `pispark` (`contract/extension.ts`), handed over on the
 * session's bus when they load; PiSpark's own tools call it directly.
 */
export class SessionRequests {
  /** A project extension's activation waits for the person's yes. */
  private approving = false;
  /** Extensions hearing what reaches the session (`pispark.self.onArrival`), in the order they asked. */
  private readonly arrivals = new Set<(arrival: Arrival) => ArrivalAnswer>();

  constructor(
    private readonly session: Session,
    private readonly host: SessionHost,
    private readonly state: RequestState,
  ) {}

  /**
   * Hands `pispark` to the extensions that load on this bus, with `views` for their components.
   * Called before any extension loads. Returns how to stop: what an extension started with
   * `pispark.signal` stops with this copy of the session.
   */
  bind(bus: EventBus, views: ExtensionViews): () => void {
    const closing = new AbortController();
    const pispark = this.pispark(views, closing.signal);
    const off = bus.on(HANDOVER, (take) => typeof take === "function" && take(pispark));
    return () => {
      off();
      this.arrivals.clear();
      closing.abort();
    };
  }

  /** PiSpark's own tools: `extension` only where developing extensions is turned on. */
  tools(development: boolean): OwnTools {
    return {
      // The agent's asks that need the person's yes are put to them here; an extension's code is not asked.
      say: (request, signal) => this.say(request, signal, this.asker()),
      forward: (request, signal) => this.forward(request, signal),
      ...(development ? { extension: (request: ExtensionRequest, signal?: AbortSignal) => this.extension(request, signal) } : {}),
    };
  }

  /**
   * What reaches the session, told to its extensions before its agent hears of it. The first that
   * answers decides: take it, or give the agent other words; no answer lets it through.
   */
  hear(arrival: Arrival): { action: "skip" } | { action: "send"; text: string } | undefined {
    for (const listener of this.arrivals) {
      let answer: ArrivalAnswer;
      try {
        answer = listener(structuredClone(arrival));
      } catch {
        continue;
      }
      if (answer && "skip" in answer && answer.skip) return { action: "skip" };
      if (
        answer &&
        "send" in answer &&
        typeof answer.send === "string" &&
        answer.send.trim() &&
        Buffer.byteLength(answer.send, "utf8") <= 64 * 1024
      )
        return { action: "send", text: answer.send };
    }
    return undefined;
  }

  /** An extension's `pispark`: each function calls what owns it. Failures throw, with what went wrong in words. */
  private pispark(views: ExtensionViews, signal: AbortSignal): PiSpark {
    const answered = async (request: Verb, signal?: AbortSignal) => {
      const answer = await this.say(request, signal);
      if (!answer.ok) throw Object.assign(new Error(answer.text), answer.data === undefined ? {} : { data: answer.data });
      return answer;
    };
    const text = async (request: Verb, signal?: AbortSignal) => (await answered(request, signal)).text;
    const id = (answer: Answer) => {
      const handle = (answer.data as { id?: unknown } | undefined)?.id;
      if (typeof handle !== "string") throw new Error(answer.text);
      return handle;
    };
    const waited = (answer: Answer): Waited => ({ answers: {}, raised: [], open: [], ...(answer.data as object), text: answer.text });
    const wait = (ids: string[], options: { for?: "all" | "any"; seconds?: number; until?: string; signal?: AbortSignal } = {}) =>
      answered(
        {
          verb: "wait",
          ids,
          ...(options.for ? { for: options.for } : {}),
          ...(options.seconds !== undefined ? { seconds: options.seconds } : {}),
          ...(options.until !== undefined ? { until: options.until } : {}),
        },
        options.signal,
      ).then(waited);
    const started = (id: string) => ({
      id,
      look: (find?: string) => text({ verb: "look", id, ...(find ? { find } : {}) }),
      stop: () => text({ verb: "stop", id }),
    });
    const session = (id: string): StartedSession => ({
      ...started(id),
      wait: (options) => wait([id], options),
      send: (said, options = {}) =>
        text({
          verb: "send",
          id,
          text: said,
          ...(options.when ? { when: options.when } : {}),
          ...(options.data !== undefined ? { data: options.data } : {}),
        }),
    });
    const process = (id: string): StartedProcess => ({
      ...started(id),
      wait: (options) => wait([id], options),
      raiseOn: (pattern) => text({ verb: "send", id, raise_on: pattern }),
    });
    const schedule = (id: string): StartedSchedule => started(id);
    const hold = (extension: string, hold: boolean, reason?: string, told?: (state: HoldState, text: string) => void) =>
      this.hold({ extension, hold, reason, ...(told ? { reply: ({ state, text }) => told(state, text) } : {}) });
    const keys = (request: Parameters<NonNullable<SessionHost["keys"]>>[1]) => {
      const answer = this.host.keys?.(this.session, request) ?? { ok: false, text: "The keys are not available here." };
      if (!answer.ok) throw new Error(answer.text ?? "The keys are not available.");
      return answer;
    };
    return {
      models: modelsOf(this.host.models),
      // A choice's options are asked for where the setting is shown, outside any session.
      settings: {
        choices: () => {},
        list: (name) => {
          // Read each time: the person may have removed a line in Settings since.
          const now = () => {
            const found = this.host.setup(this.session.metadata).lists?.find((each) => each.name === name);
            if (!found) throw new Error(`No extension here declares a list setting named "${name}".`);
            return found;
          };
          const keep = (change: (lines: string[]) => string[]) => {
            const { extension, lines } = now();
            const next = change(lines);
            if (!fits({ name, type: "list" }, next)) throw new Error("A line is up to 512 characters of text, and a list up to 500 lines.");
            this.host.keepSetting?.(this.session.metadata, extension, name, next);
          };
          return {
            lines: () => [...now().lines],
            add: (line) => keep((lines) => (lines.includes(line) ? lines : [...lines, line])),
            remove: (line) => keep((lines) => lines.filter((each) => each !== line)),
          };
        },
      },
      ui: {
        ask: async (title, { data, signal } = {}) => {
          if (data !== undefined && !validResultData(data)) throw new Error("A question's data is JSON of at most 64 KiB.");
          return this.state.ui()?.askOwn(title, data as Json | undefined, signal);
        },
        place: (point, placement) => {
          let current: Placement & { point: string } = { ...placement, point };
          views.place(current);
          return {
            update: (changes) => views.place((current = { ...current, ...changes })),
            ask: () => views.place({ ...current, attention: true }),
            remove: () => views.place({ point, key: current.key }),
          };
        },
      },
      sessions: {
        start: async (start) => {
          const answer = await answered({
            verb: "start_session",
            brief: start.brief,
            ...(start.title !== undefined ? { title: start.title } : {}),
            ...(start.agent !== undefined ? { agent: start.agent } : {}),
            ...(start.folder !== undefined ? { folder: start.folder } : {}),
            ...(start.model !== undefined ? { model: start.model } : {}),
            ...(start.keep !== undefined ? { keep: start.keep } : {}),
            ...(start.data !== undefined ? { data: start.data } : {}),
            ...(start.tellAgent ? {} : { collect: true }),
          });
          const started = session(id(answer));
          const real = (answer.data as { session?: unknown }).session;
          if (typeof real !== "string") throw new Error(answer.text);
          return { ...started, session: real };
        },
        startForPerson: async (start) =>
          id(
            await answered({
              verb: "new_session",
              brief: start.brief,
              ...(start.title !== undefined ? { title: start.title } : {}),
              ...(start.agent !== undefined ? { agent: start.agent } : {}),
              ...(start.folder !== undefined ? { folder: start.folder } : {}),
              ...(start.model !== undefined ? { model: start.model } : {}),
            }),
          ),
        get: session,
        find: (query, options = {}) => text({ verb: "find", query, ...options }),
      },
      processes: {
        start: async (start) =>
          process(
            id(
              await answered({
                verb: "start_process",
                command: start.command,
                ...(start.title !== undefined ? { title: start.title } : {}),
                ...(start.folder !== undefined ? { folder: start.folder } : {}),
                ...(start.stopAfterSeconds !== undefined ? { stop_after_seconds: start.stopAfterSeconds } : {}),
                ...(start.raiseOn !== undefined ? { raise_on: start.raiseOn } : {}),
                ...(start.tellAgent ? {} : { collect: true }),
              }),
            ),
          ),
        get: process,
      },
      schedules: {
        add: async (add) =>
          schedule(
            id(
              await answered({
                verb: "schedule",
                prompt: add.prompt,
                ...(add.cron !== undefined ? { cron: add.cron } : {}),
                ...(add.inMinutes !== undefined ? { in_minutes: add.inMinutes } : {}),
                ...(add.at !== undefined ? { at: add.at } : {}),
                ...(add.run ? { run: add.run } : {}),
              }),
            ),
          ),
        get: schedule,
      },
      wait: (each, options) =>
        wait(
          each.map((one) => one.id),
          options,
        ),
      raise: async (said, data) => void (await answered({ verb: "raise", text: said, ...(data !== undefined ? { data } : {}) })),
      note: async (said, data) => void (await answered({ verb: "note", text: said, ...(data !== undefined ? { data } : {}) })),
      self: {
        info: () => this.state.inspect(),
        started: () => text({ verb: "look" }),
        reload: () => {
          const answer = this.self("reload");
          if (!answer.ok) throw new Error(answer.text);
          return answer.text;
        },
        keepAwake: (extension, reason, told) => hold(extension, true, reason, told),
        letSleep: (extension) => hold(extension, false),
        setResult: (data) => {
          if (!validResultData(data)) throw new Error("A result is JSON of at most 64 KiB.");
          this.session.resultData = structuredClone(data);
        },
        onArrival: (listener) => {
          this.arrivals.add(listener);
          return () => void this.arrivals.delete(listener);
        },
      },
      keys: {
        get: (name) => keys({ action: "get", name }).value,
        set: (name, value) => void keys({ action: "set", name, value }),
        delete: (name) => void keys({ action: "delete", name }),
        names: () => keys({ action: "names" }).names ?? [],
      },
      log: (level, said, data) => {
        if (!LOG_LEVELS.includes(level) || typeof said !== "string") throw new Error("A log line is a level (info, warn, error) and text.");
        this.host.log?.(this.session, { level, text: said, data, from: "app" });
      },
      apps: {
        status: async (agent) => {
          if (typeof agent !== "string") throw new Error("Name the app's agent by its id.");
          if (!this.host.app) return { ok: false, text: "Not available here." };
          return this.host
            .app(agent)
            .catch((error: unknown) => ({ ok: false, text: `That did not work (${runtimeError(error, "execution").code}).` }));
        },
      },
      place: this.host.place?.() ?? { address: "", home: "" },
      signal,
    };
  }

  /**
   * `pispark_forward`: opens a port to the person's devices, or closes it. The person is asked each
   * time a port isn't open yet; only their yes opens it.
   */
  private async forward({ port, stop }: ForwardRequest, signal?: AbortSignal): Promise<string> {
    const forwarding = this.host.forwarding?.();
    if (!forwarding) throw new Error("Opening ports is not available here.");
    if (stop) return (await forwarding.close(port)) ? `Port ${port} is closed again.` : `Port ${port} wasn't open.`;
    if (!forwarding.isOpen(port)) {
      const ready = await forwarding.ready(port);
      if (!ready.ok) throw new Error(ready.text);
      const ui = this.state.ui();
      if (!ui) throw new Error("The person can't be asked here, so the port stays closed.");
      const yes = await ui.context.confirm(
        `Open port ${port} to your devices?`,
        `Something on the server listens on port ${port}. Opening it lets your own devices reach it in their browser, until it stops, you close it, or it goes unused for two hours.`,
        signal ? { signal } : undefined,
      );
      if (!yes) throw new Error(`The person kept port ${port} closed.`);
    }
    const opened = await forwarding.open(port, this.session.id);
    if (!opened.ok) throw new Error(opened.text);
    return `${opened.already ? "Already open" : "Open"}: ${opened.port.address}/ reaches port ${port} from the person's devices. Give them that address (with the path they need); it works in their own browser on their phone or computer. ${CLOSES}`;
  }

  /** An extension asks to keep this session loaded, or lets go (`pispark.self.keepAwake`). */
  private hold(request: {
    extension: string;
    hold: boolean;
    reason?: string;
    reply?: (answer: { state: HoldState; text: string }) => void;
  }): { state: HoldState; text: string } {
    const reason = request.reason?.trim() ?? "";
    if (!validItemName(request.extension) || (request.hold && (!reason || reason.length > 200)))
      return { state: "refused", text: "Give the extension's name and (to keep it awake) a short reason." };
    return (
      this.host.hold?.(this.session, { extension: request.extension, hold: request.hold, reason, reply: request.reply ?? (() => {}) }) ?? {
        state: "refused",
        text: "Keeping a session awake is not available here.",
      }
    );
  }

  /** Asks the person in this session; false when they say no or can't be asked. */
  private asker(): AskPerson {
    return async (title, text) => {
      const ui = this.state.ui();
      return !!ui && !!(await ui.context.confirm(title, text));
    };
  }

  /**
   * One of the verbs, from a built-in tool or an extension in this session. The session answers
   * for itself (`self`, at once) and asks the person before a schedule is added; the rest is about
   * what it started, or (`new_session`) a conversation for the person, which `ask` puts to them first.
   */
  private say(request: Verb, signal?: AbortSignal, ask?: AskPerson): Promise<Answer> {
    if (!validVerb(request))
      return Promise.resolve({
        ok: false,
        text: "That request is not well formed. Check its fields: a pattern must be a regular expression, and a schedule takes exactly one of cron, in_minutes or at.",
      });
    if (request.verb === "self") return Promise.resolve(this.self(request.action));
    const { started } = this.host;
    return (
      request.verb === "schedule"
        ? this.schedule(request)
        : request.verb === "find" || ((request.verb === "look" || request.verb === "send") && request.id && sessionRef(request.id))
          ? this.reach(request)
          : started
            ? started.say(this.session.id, request, signal, ask)
            : Promise.resolve(UNAVAILABLE)
    ).catch((error: unknown) => ({ ok: false, text: `That did not work (${runtimeError(error, "execution").code}).` }));
  }

  /**
   * `find`, and `look` or `send` with a session's link: sessions this one did not start. When the
   * person must say yes first, they are asked here, in this session.
   */
  private reach(request: Extract<Verb, { verb: "find" | "look" | "send" }>): Promise<Answer> {
    const { reach } = this.host;
    if (!reach) return Promise.resolve(UNAVAILABLE);
    const ask = this.asker();
    const owner = this.session.id;
    if (request.verb === "find") return reach.find(owner, request, ask);
    const target = sessionRef(request.id!)!;
    if (request.verb === "look") return reach.look(owner, target, request.find, ask);
    if (request.text === undefined) return Promise.resolve({ ok: false, text: "A session is sent text; raise_on is for a process." });
    return reach.send(owner, target, request.text, ask);
  }

  /** The calling session: what it has loaded, or a reload with its agent's current setup when this turn ends. */
  private self(action: "inspect" | "reload"): Answer {
    if (action === "inspect") {
      try {
        return { ok: true, text: JSON.stringify(this.state.inspect(), null, 2) };
      } catch {
        return { ok: false, text: "Cannot read this session's extension state." };
      }
    }
    const scheduled =
      !this.state.closed() && this.session.published && !!this.host.requestSetup?.(this.session, { asked: "pispark_self (reload)" });
    return scheduled
      ? {
          ok: true,
          text: "The session reloads when this turn ends, picking up its agent's current setup, and you get the outcome as a new message. End your turn now rather than checking.",
        }
      : { ok: false, text: "This session cannot reload now." };
  }

  /** A schedule is added only after the person says yes, and only one that can be kept is put to them. */
  private async schedule(request: Extract<Verb, { verb: "schedule" }>): Promise<Answer> {
    const { schedules, started } = this.host;
    const ui = this.state.ui();
    if (!schedules || !started || !ui) return UNAVAILABLE;
    const id = this.session.id;
    const time = request.in_minutes !== undefined ? Date.now() + request.in_minutes * 60_000 : new Date(request.at ?? "").getTime();
    if (request.cron !== undefined ? !parseCron(request.cron) : Number.isNaN(time) || time <= Date.now())
      return { ok: false, text: "That is not a time that can be scheduled." };
    const when = request.cron !== undefined ? { cron: request.cron } : { at: new Date(time).toISOString() };
    const input = { ...when, prompt: request.prompt, ...(request.run ? { run: request.run } : {}) };
    try {
      schedules.validate(id, input);
    } catch {
      return {
        ok: false,
        text: "That schedule can't be kept as given, so the person wasn't asked. A session started by another one can't use run 'new', and the time must be ahead.",
      };
    }
    const title = request.run === "new" ? "Schedule this as new sessions under this one?" : "Schedule this in this session?";
    if (!(await ui.context.confirm(title, `${describeSchedule(when)}: ${request.prompt}`)))
      return { ok: true, text: "The person declined; nothing was scheduled." };
    const added = schedules.add(id, input, "agent");
    const where = added.run === "new" ? "each run in a new session" : "in this session";
    const handle = started.handle(id, "schedule", added.id);
    return {
      ok: true,
      text: `Scheduled (${handle}): ${describeSchedule(added)}, ${where}. The person sees it under Details › Started here.`,
      details: { schedule: added },
      data: { id: handle },
    };
  }

  /** The extension tool: stage, apply, unload or reload one of the session's own extensions. */
  private async extension(request: ExtensionRequest, signal?: AbortSignal): Promise<string> {
    const session = this.session;
    const revisions = session.extensionRevisions;
    try {
      if (signal?.aborted || this.state.closed() || !session.published || session.status !== "running") throw new Error("No active run.");
      if (this.host.extensionPending?.(session.id)) throw new Error("A reload is already pending.");
      if (this.approving) throw new Error("A revision is awaiting approval.");
      const folder = this.host.storage.directory(session.id);
      const draftRoot = join(folder, "extension-drafts");
      const assertQueue = () => {
        if (signal?.aborted || this.state.closed() || this.state.cancelled())
          throw new Error("The extension change cannot be scheduled while this turn is stopping.");
      };
      let change = revisions.read().staged;
      if (request.action === "apply" || request.action === "unload") {
        assertQueue();
        if (!extensionNameValid(request.name)) throw new Error("Invalid extension name.");
        const active = revisions.read().active.find((item) => item.name === request.name);
        if (request.action === "unload" && !active) return "That extension is already unloaded.";
        change =
          request.action === "apply"
            ? revisions.stage(draftRoot, request.name, request.name, folder)
            : revisions.stage(session.metadata.cwd, request.name);
        if (active && change.snapshot === active.snapshot) {
          const { staged: _staged, ...state } = revisions.read();
          revisions.write(state);
          return `${change.name} is already active at revision ${active.revision}.`;
        }
      } else if (request.action === "stage" || request.action === "remove") {
        if (!extensionNameValid(request.name) || (request.action === "stage" && !request.source))
          throw new Error("Invalid extension name or source.");
        const local = request.action === "stage" && request.scope === "session";
        change = revisions.stage(
          local ? draftRoot : session.metadata.cwd,
          request.name,
          request.action === "stage" ? request.source : undefined,
          local ? folder : undefined,
        );
        return `Staged ${change.name} at revision ${change.revision}. Active code has not changed.`;
      }
      if (!change || (request.action === "reload" && change.revision !== request.revision))
        throw new Error("Give the exact currently staged revision.");
      revisions.verify(change);
      if (change.snapshot && change.scope !== "session") {
        this.approving = true;
        try {
          const yes = await this.state
            .ui()
            ?.context.confirm(
              "Activate this project extension in the session?",
              [
                `${change.name} (${change.source})`,
                `Revision: ${change.revision}`,
                "Extension code runs with the host user's permissions.",
              ].join("\n"),
            );
          if (!yes) return "Activation declined. The active revision is unchanged.";
        } finally {
          this.approving = false;
        }
      }
      assertQueue();
      const what = `${change.snapshot ? "activation" : "unload"} of ${change.name}`;
      if (
        !this.host.requestSetup?.(session, {
          extension: change.revision,
          asked: `pispark_extension (${what} at revision ${change.revision})`,
        })
      )
        throw new Error("A reload is already pending.");
      return `Scheduled ${what} when this turn ends. The session then reloads and you get the outcome as a new message; end your turn now rather than checking.`;
    } catch (error) {
      throw new Error((error as Error).message.slice(0, 500));
    }
  }
}
