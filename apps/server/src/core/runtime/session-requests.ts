import { join } from "node:path";
import type { EventBus } from "@earendil-works/pi-coding-agent";
import { HOLD_CHANNEL, type HoldRequest } from "../../contract/protocol.js";
import { APP_CHANNEL, app, type AppMessage } from "../../contract/app.js";
import { KEYS_CHANNEL, keys, type KeysMessage } from "../../contract/keys.js";
import { LOG_CHANNEL, LOG_LEVELS, log, type LogMessage } from "../../contract/log.js";
import {
  API_CHANNEL,
  RESULT_CHANNEL,
  VERB_CHANNEL,
  verbs,
  type Answer,
  type Api,
  type Verb,
  type VerbMessage,
} from "../../contract/verbs.js";
import { describeSchedule, parseCron } from "../../contract/cron.js";
import { validItemName } from "../agents/format.js";
import type { ExtensionUI } from "../extensions/extension-ui.js";
import { runtimeError } from "./errors.js";
import { extensionNameValid } from "./extension-revisions.js";
import { EXTENSION_CHANNEL, type ExtensionMessage } from "./extension-tool.js";
import { FORWARD_CHANNEL, type ForwardMessage } from "./forward-tool.js";
import { CLOSES } from "../remote/remote-access.js";
import { validResultData, validVerb } from "./verbs.js";
import { sessionRef } from "./reach.js";
import type { Session, SessionHost } from "./session.js";

const UNAVAILABLE: Answer = { ok: false, text: "Not available here." };

/** What the requests need of the session that is not public. */
export interface RequestState {
  ui(): ExtensionUI | undefined;
  /** The session is closing or stopped. */
  closed(): boolean;
  /** The current run was cancelled. */
  cancelled(): boolean;
  /** The session's state as JSON, for `pispark_self inspect`. */
  inspect(): string;
}

/**
 * What a session's tools and extensions ask of PiSpark on the session's event bus: the verbs
 * about what it started (`contract/verbs.ts`), keeping it loaded, changing its extensions, and
 * setting the data its answer carries.
 */
export class SessionRequests {
  /** A project extension's activation waits for the person's yes. */
  private approving = false;

  constructor(
    private readonly session: Session,
    private readonly host: SessionHost,
    private readonly state: RequestState,
  ) {}

  /** Listens on the bus; `development` adds the extension tool's channel. Returns how to stop. */
  bind(bus: EventBus, development: boolean): () => void {
    // Aborted when this copy closes, for what an extension started to stop with it.
    const closing = new AbortController();
    const off = [
      bus.on(VERB_CHANNEL, (message) => this.verb(message)),
      // An extension asks for the verbs and its agent's keys as functions: the same messages, sent for it.
      bus.on(
        API_CHANNEL,
        (take) =>
          typeof take === "function" &&
          take({
            ...verbs(bus),
            keys: keys(bus),
            app: app(bus),
            log: log(bus),
            signal: closing.signal,
            place: this.host.place?.() ?? { address: "", home: "" },
          } satisfies Api),
      ),
      bus.on(LOG_CHANNEL, (message) => this.log(message)),
      bus.on(KEYS_CHANNEL, (message) => this.keys(message)),
      bus.on(APP_CHANNEL, (message) => this.app(message)),
      ...(development ? [bus.on(EXTENSION_CHANNEL, (message) => void this.extension(message))] : []),
      bus.on(HOLD_CHANNEL, (message) => this.hold(message)),
      bus.on(FORWARD_CHANNEL, (message) => void this.forward(message)),
      bus.on(RESULT_CHANNEL, (message) => {
        const data = (message as { data?: unknown } | undefined)?.data;
        if (validResultData(data)) this.session.resultData = structuredClone(data);
      }),
    ];
    return () => {
      off.forEach((each) => each());
      closing.abort();
    };
  }

  /**
   * `pispark_forward`: opens a port to the person's devices, or closes it. The person is asked each
   * time a port isn't open yet; only their yes opens it.
   */
  private async forward(value: unknown): Promise<void> {
    const message = value as ForwardMessage | undefined;
    if (!message || typeof message !== "object" || typeof message.reply !== "function") return;
    message.taken = true;
    const { port, stop } = message.request;
    const forwarding = this.host.forwarding?.();
    if (!forwarding) return message.reply("Opening ports is not available here.", true);
    try {
      if (stop) return message.reply((await forwarding.close(port)) ? `Port ${port} is closed again.` : `Port ${port} wasn't open.`);
      if (!forwarding.isOpen(port)) {
        const ready = await forwarding.ready(port);
        if (!ready.ok) return message.reply(ready.text, true);
        const ui = this.state.ui();
        if (!ui) return message.reply("The person can't be asked here, so the port stays closed.", true);
        const yes = await ui.context.confirm(
          `Open port ${port} to your devices?`,
          `Something on the server listens on port ${port}. Opening it lets your own devices reach it in their browser, until it stops, you close it, or it goes unused for two hours.`,
          message.signal ? { signal: message.signal } : undefined,
        );
        if (!yes) return message.reply(`The person kept port ${port} closed.`, true);
      }
      const opened = await forwarding.open(port, this.session.id);
      if (!opened.ok) return message.reply(opened.text, true);
      message.reply(
        `${opened.already ? "Already open" : "Open"}: ${opened.port.address}/ reaches port ${port} from the person's devices. Give them that address (with the path they need); it works in their own browser on their phone or computer. ${CLOSES}`,
      );
    } catch (error) {
      message.reply((error as Error).message || "Opening the port failed.", true);
    }
  }

  /** An extension writes a line to its agent's log (`LOG_CHANNEL`). */
  private log(value: unknown): void {
    const message = value as LogMessage | undefined;
    if (!message || typeof message !== "object" || !LOG_LEVELS.includes(message.level) || typeof message.text !== "string") return;
    this.host.log?.(this.session, { level: message.level, text: message.text, data: message.data, from: "app" });
  }

  /** An extension reads or writes its agent's keys (`KEYS_CHANNEL`). */
  private keys(value: unknown): void {
    const message = value as KeysMessage | undefined;
    if (!message || typeof message !== "object" || typeof message.reply !== "function") return;
    message.taken = true;
    message.reply(this.host.keys?.(this.session, message.request) ?? { ok: false, text: "The keys are not available here." });
  }

  /** An extension asks how an app stands (`APP_CHANNEL`). */
  private app(value: unknown): void {
    const message = value as AppMessage | undefined;
    if (!message || typeof message !== "object" || typeof message.reply !== "function") return;
    message.taken = true;
    const agent = (message.request as { agent?: unknown } | undefined)?.agent;
    const asked = typeof agent === "string" ? this.host.app?.(agent) : undefined;
    void (asked ?? Promise.resolve({ ok: false, text: "Name the app's agent by its id." }))
      .catch((error: unknown) => ({ ok: false, text: `That did not work (${runtimeError(error, "execution").code}).` }))
      .then((answer) => message.reply(answer));
  }

  /** An extension asks to keep this session loaded, or lets go (`HOLD_CHANNEL`). */
  private hold(value: unknown): void {
    const message = value as HoldRequest | undefined;
    const reply = typeof message?.reply === "function" ? message.reply : () => {};
    if (
      !message ||
      typeof message !== "object" ||
      !validItemName(message.extension) ||
      typeof message.hold !== "boolean" ||
      (message.hold && (typeof message.reason !== "string" || !message.reason.trim() || message.reason.length > 200))
    )
      return reply({ state: "refused", text: "Give the extension's name, hold, and (to hold) a short reason." });
    const answer = this.host.hold?.(this.session, {
      extension: message.extension,
      hold: message.hold,
      reason: message.reason?.trim() ?? "",
      reply,
    }) ?? {
      state: "refused" as const,
      text: "Holding is not available here.",
    };
    reply(answer);
  }

  /**
   * One of the verbs, from a built-in tool or an extension in this session. The session answers
   * for itself (`self`, at once) and asks the person before a schedule is added; the rest is about
   * what it started.
   */
  private verb(value: unknown): void {
    const message = value as VerbMessage | undefined;
    if (!message || typeof message !== "object" || typeof message.reply !== "function") return;
    message.taken = true;
    const { request, signal } = message;
    if (!validVerb(request))
      return message.reply({
        ok: false,
        text: "That request is not well formed. Check its fields: a pattern must be a regular expression, and a schedule takes exactly one of cron, in_minutes or at.",
      });
    if (request.verb === "self") return message.reply(this.self(request.action));
    const { started } = this.host;
    void (
      request.verb === "schedule"
        ? this.schedule(request)
        : request.verb === "find" || ((request.verb === "look" || request.verb === "send") && request.id && sessionRef(request.id))
          ? this.reach(request)
          : started
            ? started.say(this.session.id, request, signal)
            : Promise.resolve(UNAVAILABLE)
    )
      .catch((error: unknown) => ({ ok: false, text: `That did not work (${runtimeError(error, "execution").code}).` }))
      .then((answer) => message.reply(answer));
  }

  /**
   * `find`, and `look` or `send` with a session's link: sessions this one did not start. When the
   * person must say yes first, they are asked here, in this session.
   */
  private reach(request: Extract<Verb, { verb: "find" | "look" | "send" }>): Promise<Answer> {
    const { reach } = this.host;
    if (!reach) return Promise.resolve(UNAVAILABLE);
    const ask = async (title: string, text: string) => {
      const ui = this.state.ui();
      return !!ui && !!(await ui.context.confirm(title, text));
    };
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
        return { ok: true, text: this.state.inspect() };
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
    return {
      ok: true,
      text: `Scheduled (${started.handle(id, "schedule", added.id)}): ${describeSchedule(added)}, ${where}. The person sees it under Details → Started here.`,
      details: { schedule: added },
    };
  }

  /** The extension tool: stage, apply, unload or reload one of the session's own extensions. */
  private async extension(value: unknown): Promise<void> {
    const message = value as ExtensionMessage;
    if (!message?.request || typeof message.reply !== "function") return;
    message.taken = true;
    const { request, signal, reply } = message;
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
        if (request.action === "unload" && !active) return reply("That extension is already unloaded.");
        change =
          request.action === "apply"
            ? revisions.stage(draftRoot, request.name, request.name, folder)
            : revisions.stage(session.metadata.cwd, request.name);
        if (active && change.snapshot === active.snapshot) {
          const { staged: _staged, ...state } = revisions.read();
          revisions.write(state);
          return reply(`${change.name} is already active at revision ${active.revision}.`);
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
        return reply(`Staged ${change.name} at revision ${change.revision}. Active code has not changed.`);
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
          if (!yes) return reply("Activation declined. The active revision is unchanged.");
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
      reply(
        `Scheduled ${what} when this turn ends. The session then reloads and you get the outcome as a new message; end your turn now rather than checking.`,
      );
    } catch (error) {
      reply((error as Error).message.slice(0, 500), true);
    }
  }
}
