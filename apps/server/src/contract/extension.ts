import type { AppAnswer } from "./app.js";
import type { LogLevel } from "./log.js";
import type { Json } from "./stream-ops.js";
import type { AgentDefinition } from "./agent-protocol.js";
import type { ExtensionContribution, Item, SessionDoc, SessionInfo, ToolProgress, ToolWords } from "./protocol.js";

export type { AppAnswer, Json, LogLevel, ToolWords };

/**
 * What PiSpark gives an extension: `pispark`, beside Pi's own `pi`. An extension asks for it with
 * `extension((pi, pispark) => …)` from `@pispark/extension` (`src/extension.ts`); the one event on
 * Pi's bus between them is this handover, answered at once by the session the extension loads in.
 */
export const HANDOVER = "pispark";

/**
 * The points of a session PiSpark's clients draw, besides the items of its history. Named for what
 * they belong to, not where a screen puts them, so each client draws them its own way.
 */
export const POINTS = [
  "session.title",
  "session.header",
  "session.status",
  // A panel in the session's Details, titled by its contribution.
  "session.details",
  // A whole view of the session, beside the conversation.
  "session.view",
  "session.input.above",
  "session.input.below",
  "session.input.actions",
  // A fenced block in Markdown, by its language: `markdown.fence:mermaid` draws ```mermaid blocks.
  "markdown.fence:*",
] as const;
type Family<P> = P extends `${infer Name}:*` ? `${Name}:${string}` : P;
/** Where a component goes: an item of the history (a tool's calls, a custom type's entries) or a point a client draws. */
export type Point = `item.tool:${string}` | `item.custom:${string}` | Family<(typeof POINTS)[number]>;

/** A function a component may call: `host.call(name, data)` runs it in the extension, with a signal that ends with the call. */
export type Call = (data: Json | undefined, context: { signal: AbortSignal }) => unknown;

/** An open line to one component on screen: what either end sends reaches the other at once, in order. */
export interface Line {
  /** JSON, or bytes, which the component hears as an ArrayBuffer. */
  send(message: unknown): void;
  /** How many bytes sent have not left yet: a live picture skips one while the last is still on its way. */
  readonly waiting: number;
  close(): void;
}
/** Run when a component opens the line (`host.line(name, …)`): what to do with what it says, and when it is gone. */
export type OpenLine = (line: Line) => { heard(message: unknown): void; closed?(): void };

export interface Placement {
  /** The `.svelte` file, inside the extension's folder: `new URL("./Mic.svelte", import.meta.url)`. */
  component: URL | string;
  /** Tells several contributions to one point apart; a view needs one. */
  key?: string;
  /** What the component is given besides `session`, `data` and `host` (names it can't use): JSON of at most 64 KiB. */
  props?: Record<string, unknown>;
  /** What the component may call (`host.call`). */
  calls?: Record<string, Call>;
  /** The lines the component may open (`host.line`), for what is live both ways: a picture that moves, a pointer. */
  lines?: Record<string, OpenLine>;
  /** A folder the component may read files from (`host.file`). */
  files?: URL | string;
  /** The component may also write into `files` (`host.put`). */
  writable?: boolean;
  /** A view's name (required at `session.view`), or a panel's heading. */
  title?: string;
  /** At `session.view`: a count or a few characters shown with the view's name. */
  badge?: string | number;
  /** At `session.view`: about half the screen beside the conversation, not a column. */
  wide?: boolean;
  /** At `session.view`: on a phone it rises as a sheet over the conversation, instead of taking its place; `"full"` covers the whole screen. */
  sheet?: boolean | "full";
  /**
   * At `item.tool:<name>`: keep the tool's calls in the conversation's activity line, in these
   * words, with the component as what a call's row shows once opened. Without it the component is
   * the whole call.
   */
  activity?: ToolWords;
  /**
   * At `item.tool:<name>`: calls one after another, of this tool and of others placed with the same
   * group, are one component, with `{ calls, live }` as its `data`.
   */
  group?: string;
}
/** A placed component: change what it shows, ask for it to be shown (a view), or take it away. */
export interface Placed {
  update(changes: Partial<Omit<Placement, "key">>): void;
  /** A view asks to be shown; each ask counts once. */
  ask(): void;
  remove(): void;
}

/** What a wait took: in words, and each answer by its id, what was raised, and what is still open. */
export interface Waited {
  text: string;
  answers: Record<string, { how?: string; text?: string; data?: unknown }>;
  raised: { id: string; text: string; data?: unknown }[];
  open: string[];
}
export interface WaitOptions {
  /** Give up after this long; what is still open stays open. */
  seconds?: number;
  signal?: AbortSignal;
}
/** Something this session started. Its id (`session-1`) stays valid across reloads: `get(id)` finds it again. */
interface Started {
  readonly id: string;
  /** How it stands, in words; for a process, `find` searches its output. */
  look(find?: string): Promise<string>;
  stop(): Promise<string>;
}
export interface StartedSession extends Started {
  wait(options?: WaitOptions): Promise<Waited>;
  /** `now`: at its next pause (the default); `after`: once it has finished what it is doing. */
  send(text: string, options?: { when?: "now" | "after"; data?: unknown }): Promise<string>;
}
export interface StartedProcess extends Started {
  /** Until it ends, or until a line of its output matches `until`. */
  wait(options?: WaitOptions & { until?: string }): Promise<Waited>;
  /** Wake this session when a line of its output matches; "" stops. */
  raiseOn(pattern: string): Promise<string>;
}
export type StartedSchedule = Started;

export interface SessionStart {
  /** Its first message, complete on its own. */
  brief: string;
  title?: string;
  /** An agent's id, or a definition made for this session; the Default agent when left out. */
  agent?: string | AgentDefinition;
  /** Where it works; this session's folder when left out. */
  folder?: string;
  /** `provider/id`; its agent's own when left out. */
  model?: string;
  /** It stays after its answer, to be sent more. */
  keep?: boolean;
  /** Data its extensions get with the brief. */
  data?: unknown;
  /** Its answer goes to this session's agent, as if the agent had started it; otherwise the code takes it (`wait`). */
  tellAgent?: boolean;
}
/**
 * A conversation of the person's own, as New session starts one: listed with their sessions, it
 * never answers back. `agent`: an agent's id (Default when left out). `folder`: where New session
 * would start when left out.
 */
export interface PersonStart {
  brief: string;
  title?: string;
  agent?: string;
  folder?: string;
  model?: string;
}
export interface ProcessStart {
  command: string;
  title?: string;
  folder?: string;
  stopAfterSeconds?: number;
  /** A regular expression: a matching line of output wakes this session. */
  raiseOn?: string;
  /** Its end goes to this session's agent, as if the agent had started it; otherwise the code takes it (`wait`). */
  tellAgent?: boolean;
}
/** Once (`inMinutes` or `at`) or repeating (`cron`). The person is asked first. */
export interface ScheduleAdd {
  prompt: string;
  cron?: string;
  inMinutes?: number;
  at?: string;
  /** `here` sends each run to this session (the default); `new` starts each run as a session under it. */
  run?: "here" | "new";
}

/** What reaches the session before its agent hears of it: an answer, a raise or a note from below, an ask or a tell from above. */
export interface Arrival {
  word: "ask" | "tell" | "answer" | "raise" | "note";
  /** Something this session started, by its id, or the session that started this one. */
  from: { id?: string; kind: "session" | "process" | "parent"; title: string };
  /** For an answer, how it ended: "finished", "stopped", "failed", "exited 0". */
  how?: string;
  text: string;
  /** What an extension on the other side attached. */
  data?: unknown;
}
/** Take it (the agent takes no turn and no line is added), or give the agent other words. Nothing lets it through. */
export type ArrivalAnswer = { skip: true } | { send: string } | void;

export type HoldState = "held" | "asked" | "released" | "refused" | "denied";

/** This session as it stands. */
export interface SelfInfo {
  session: string;
  /** The session that started this one. */
  startedBy?: string;
  agent?: string;
  /** `provider/id`. */
  model?: string;
  cwd: string;
  status: string;
  [more: string]: unknown;
}

/** Where this PiSpark is: the address it reaches itself at on its own computer, and its data folder. */
export interface Place {
  address: string;
  home: string;
}

/**
 * Kinds of model PiSpark provides where Pi has none, by Hugging Face's task names
 * (huggingface.co/tasks): speech to text, text to speech, embeddings and reranking. Chat, image and
 * decision (classifier) models stay Pi's own (`ctx.modelRegistry`).
 */
export const MODEL_KINDS = ["automatic-speech-recognition", "text-to-speech", "feature-extraction", "text-ranking"] as const;
export type ModelKind = (typeof MODEL_KINDS)[number];

/** A model of a kind PiSpark provides, from a provider the person is connected to. */
export interface KindModel {
  provider: string;
  providerName: string;
  id: string;
  name: string;
  /** The voices it speaks with (text to speech), where its provider names them. */
  voices?: string[];
}

/** Recorded sound: its bytes and their type (`audio/wav`, `audio/webm`, `audio/mpeg`, `audio/ogg`, `audio/mp4`). */
export interface Audio {
  data: Uint8Array;
  type: string;
}

/** One option of a choice setting an extension fills in itself: what is kept, what is shown, and its group. */
export interface Choice {
  value: string;
  label: string;
  group?: string;
}

/** A `list` setting's lines: read anew each time, and changed one at a time. */
export interface SettingList {
  lines(): string[];
  add(line: string): void;
  remove(line: string): void;
}

/**
 * Everything on `pispark` that can fail throws an `Error` saying what went wrong in words. Where
 * there is more for code, the error carries it as `data`: a start refused over its agent has
 * `{ agents }`, the agents there are, each `{ id, name }`.
 */
export interface PiSpark {
  /**
   * Models of the kinds Pi has none of, shaped like Pi's own `ctx.modelRegistry`: find them by
   * kind, then use one. Each comes from a provider the person is connected to, with its sign-in.
   */
  models: {
    /** Every model of a kind, from every provider the person is connected to that has some. */
    getAvailableOfType(kind: ModelKind, options?: { signal?: AbortSignal }): Promise<KindModel[]>;
    /** Speech to text (`automatic-speech-recognition`). */
    transcribe(model: { provider: string; id: string }, audio: Audio, options?: { signal?: AbortSignal }): Promise<{ text: string }>;
    /** Text to speech (`text-to-speech`): the model's own voice, or one it names in `voices`. */
    speak(model: { provider: string; id: string }, text: string, options?: { voice?: string; signal?: AbortSignal }): Promise<Audio>;
    /** Embeddings (`feature-extraction`): one vector per text, in order. */
    embed(model: { provider: string; id: string }, texts: string[], options?: { signal?: AbortSignal }): Promise<{ vectors: number[][] }>;
    /** Reranking (`text-ranking`): how well each document answers the query, in the documents' order (higher is better). */
    rerank(
      model: { provider: string; id: string },
      query: string,
      documents: string[],
      options?: { signal?: AbortSignal },
    ): Promise<{ scores: number[] }>;
  };
  /**
   * The extension's settings. A `choice` declared without `options` in its package.json is filled
   * in here, when the extension loads. PiSpark asks for the list each time the setting is shown,
   * with the extension loaded on its own, without a session: `list` uses only `pispark`.
   */
  settings: {
    choices(setting: string, list: (options: { signal: AbortSignal }) => Promise<Choice[]> | Choice[]): void;
    /**
     * A `list` setting the extension declares: lines it adds as the person agrees to them, which
     * they see and can remove where the setting is shown. Nothing else of the settings can be changed.
     */
    list(setting: string): SettingList;
  };
  /** Components of the extension's own, in a session's points. */
  ui: {
    place(point: Point, placement: Placement): Placed;
    /**
     * Asks the person something a component of the extension's own draws, where Pi's `ctx.ui` would
     * draw a card. The session waits for them (they are told, as with any question) until the
     * component answers: it finds the question in `session.doc.extensions.dialogs` (`kind: "own"`,
     * with `data`) and calls `session.answer(id, "…")`. Resolves with that answer, or `undefined`
     * when it was dismissed or the run stopped.
     */
    ask(title: string, options?: { data?: unknown; signal?: AbortSignal }): Promise<string | undefined>;
  };
  sessions: {
    /** Resolves with it; `session` is its real id, for the page (`session.open`, `host.openSession`). */
    start(start: SessionStart): Promise<StartedSession & { readonly session: string }>;
    /** Starts a conversation for the person; resolves with its id. */
    startForPerson(start: PersonStart): Promise<string>;
    /** One this session started (`session-1`), or another session by its link (`/#/s/<id>`): look and send. */
    get(id: string): StartedSession;
    /** Sessions by what was said in them: in this session's folder, or in `folder`'s. */
    find(query: string, options?: { folder?: string; agent?: string }): Promise<string>;
  };
  processes: {
    start(start: ProcessStart): Promise<StartedProcess>;
    get(id: string): StartedProcess;
  };
  schedules: {
    add(schedule: ScheduleAdd): Promise<StartedSchedule>;
    get(id: string): StartedSchedule;
  };
  /** Several at once: all of them, or the first (`for: "any"`). */
  wait(started: { id: string }[], options?: WaitOptions & { for?: "all" | "any" }): Promise<Waited>;
  /** Ask whoever started this work for a decision, until they answer; "" takes it back. */
  raise(text: string, data?: unknown): Promise<void>;
  /** Leave whoever started this work a line; it never interrupts. */
  note(text: string, data?: unknown): Promise<void>;
  /** This session. */
  self: {
    info(): SelfInfo;
    /** Everything it started, in words, one line each. */
    started(): Promise<string>;
    /** Reload with its agent's current setup when the turn ends. */
    reload(): string;
    /**
     * Keep the session loaded while no one watches, for live work of the extension's own (a bot's
     * connection, a watcher), across restarts. Allowed by the agent, or the person is asked:
     * `told` hears their answer later (`held` or `denied`).
     */
    keepAwake(extension: string, reason: string, told?: (state: HoldState, text: string) => void): { state: HoldState; text: string };
    letSleep(extension: string): { state: HoldState; text: string };
    /** The data this session's answer carries up (JSON, at most 64 KiB); the last one counts. */
    setResult(data: unknown): void;
    /** Hear what reaches the session before its agent does; the first listener that answers decides. */
    onArrival(listener: (arrival: Arrival) => ArrivalAnswer): () => void;
  };
  /** The agent's own keys (secrets of its own): names and values. */
  keys: {
    get(name: string): string | undefined;
    set(name: string, value: string): void;
    delete(name: string): void;
    names(): string[];
  };
  /** A line in the agent's log. */
  log(level: LogLevel, text: string, data?: unknown): void;
  apps: {
    /** How an app stands, opened and brought up to date first. */
    status(agent: string): Promise<AppAnswer>;
  };
  place: Place;
  /** Aborted when this copy of the session closes (a reload, a change, a restart, being put away). */
  signal: AbortSignal;
}

/**
 * What every component gets as `session`: the session it is part of, live. The same object
 * PiSpark's own conversation and reply box use (docs/extensions.md, "The session a component is given").
 */
export interface Session {
  readonly id: string;
  /** Its state, or undefined until it arrives. */
  readonly doc: SessionDoc | undefined;
  /** Its items, oldest first, including the message being written. */
  readonly items: Item[];
  /** Older items exist: `loadEarlier()` reads the next ones in. */
  readonly more: boolean;
  loadEarlier(): Promise<boolean>;
  /** What running tools reported so far, by call id. */
  readonly progress: Record<string, ToolProgress>;
  /** `Live` while it is followed. */
  readonly connection: string;
  /** The unsent reply. */
  readonly draft: string;
  setDraft(text: string): void;
  /** Puts text into the reply where the cursor last was, as pasting would. */
  insert(text: string): void;
  /** Sends the text (or the draft) to an idle session; resolves to whether it was accepted. */
  send(text?: string): Promise<boolean>;
  /** Stops the run, or takes a waiting message off the queue. */
  stop(): Promise<void>;
  /** Answers an extension's question; null dismisses it. */
  answer(dialogId: string, value: string | boolean | null): Promise<void>;
  /** What went wrong with the last thing asked of it. */
  readonly error: string;
  /** The views offered of it, and the key of the one shown beside the conversation. */
  readonly views: ExtensionContribution[];
  readonly shownView: string | undefined;
  /** Opens a view, or with no key closes it. */
  showView(key?: string): void;
  /** The sessions it started that are listed. */
  readonly started: SessionInfo[];
  /** One of them, as a session of its own. */
  open(id: string): Session;
}

/** What every component gets as `host`: what its own placement gave it, and parts of PiSpark to draw with. */
export interface Host {
  /** Runs one of the placement's `calls` in the extension, on the server. */
  call(name: string, data?: unknown): Promise<unknown>;
  /** Opens one of the placement's `lines`, until either end closes it. */
  line(name: string, on: { heard(message: unknown): void; closed?(): void }): { send(message: unknown): void; close(): void };
  /** The address of a file in the placement's `files` folder. */
  file(path: string): string;
  /** Writes a file into that folder, when the placement is `writable`. */
  put(path: string, data: Blob | ArrayBuffer | ArrayBufferView | string): Promise<{ size: number }>;
  /** Goes to a session's own screen: this one's, one it started, or a conversation its agent started for the person. */
  openSession(id?: string): Promise<void>;
  /** At `session.view`: where the view may put its own controls (`<div use:host.bar>`). */
  bar?: (node: Element) => void;
  /** PiSpark's Markdown (`<host.Markdown text={…} />`), conversation (`<host.Conversation session={…} />`) and app (`<host.App agent="…" />`), as Svelte components. */
  Markdown: unknown;
  Conversation: unknown;
  App: unknown;
}

/**
 * A section of the system prompt as the session's model last saw it since the session last
 * compacted, from its entries (`ctx.sessionManager.getBranch()`); `undefined` when it wasn't sent
 * since. Giving it back unchanged keeps the prompt the same when the session opens again, so Pi
 * sends nothing new and the prompt cache holds.
 */
export function sectionSeen(entries: readonly { type: string; message?: unknown }[], name: string): string | undefined {
  let seen: string | null | undefined;
  for (const entry of entries) {
    if (entry.type === "compaction") seen = undefined;
    const message = entry.message as { role?: string; sections?: Record<string, string | null> } | undefined;
    if (entry.type === "message" && message?.role === "system" && message.sections && name in message.sections)
      seen = message.sections[name];
  }
  // Pi keeps each section wrapped in its name's tags.
  const open = `<${name}>\n`;
  const close = `\n</${name}>`;
  return seen?.startsWith(open) && seen.endsWith(close) ? seen.slice(open.length, -close.length) : undefined;
}
