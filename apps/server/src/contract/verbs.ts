import type { AgentDefinition } from "./agent-protocol.js";

/**
 * What a session says to PiSpark: twelve verbs (docs/session-runtime.md#the-verbs). Most are about
 * the things it started: a child is anything the session started, of any kind, and every verb but a
 * start works on any child. `new_session` starts no child: a conversation of the person's own. `find`, and `look` or `send` given a session's link, reach sessions it
 * did not start, within the limits in `core/runtime/reach.ts`. The agent says them with PiSpark's
 * tools (`toolOf`); an extension with `pispark` (`contract/extension.ts`).
 */
export const VERBS = [
  "start_session",
  "new_session",
  "start_process",
  "schedule",
  "send",
  "wait",
  "look",
  "find",
  "stop",
  "raise",
  "note",
  "self",
] as const;
export type VerbName = (typeof VERBS)[number];
/** The built-in tool that says a verb. */
export const toolOf = (verb: VerbName) => `pispark_${verb}` as const;

/**
 * Whoever asked gets the answer. An agent's asks are answered to the agent: what it does not take
 * in its turn (with `wait` or `look`) is sent to it when the turn ends. Code that asks outside a
 * turn has no turn to end, so it says `collect: true`: the child's answer and raises then wait
 * until that code takes them, and never wake the agent.
 */
export interface Collect {
  collect?: boolean;
}

/** A request: the verb and its fields, named as the tool's parameters are. */
export type Verb =
  /**
   * Ask: hand work to a new session, set up as the person sets one up. `brief` is its first
   * message, complete on its own. `agent`: an agent's id, or an agent definition made for this
   * session (kept as its own layer); the Default agent when left out. `folder`: where it works;
   * the caller's when left out. `model`: `provider/id`; the agent's own when left out.
   * `collect`: for code that takes the answer itself, see `Collect`. `keep`: it stays when it has
   * answered, to be told more later; left out, it is put away once it is done (it leaves the
   * lists and can no longer be told anything; the person can bring it back).
   */
  | ({
      verb: "start_session";
      brief: string;
      title?: string;
      agent?: string | AgentDefinition;
      folder?: string;
      model?: string;
      keep?: boolean;
      data?: unknown;
    } & Collect)
  /**
   * A conversation of the person's own, as New session starts one: listed with their sessions, it
   * runs `brief` as its first message and never answers back; it says only where it came from.
   * `agent`: an agent's id (Default when left out). `folder`: where it works, else where New
   * session would start. `model`: `provider/id`. An agent's ask needs the person's yes; an
   * extension's code is not asked.
   */
  | { verb: "new_session"; brief: string; title?: string; agent?: string; folder?: string; model?: string }
  /** Ask: run a command in the background. `raise_on`: a regular expression; a matching line of output is raised. */
  | ({ verb: "start_process"; command: string; title?: string; folder?: string; stop_after_seconds?: number; raise_on?: string } & Collect)
  /** Ask, with a time: send `prompt` later, once (`in_minutes` or `at`) or repeating (`cron`). The person is asked first. */
  | { verb: "schedule"; prompt: string; cron?: string; in_minutes?: number; at?: string; run?: "here" | "new" }
  /**
   * Tell: `text` to a session (`now`: at its next pause; `after`: when it has finished), or a new
   * `raise_on` for a process ("" clears it). `id` may also be another session's link: the person
   * is asked once, and it gets the text as a message from this session when it is free.
   */
  | { verb: "send"; id: string; text?: string; raise_on?: string; when?: "now" | "after"; data?: unknown }
  /** Wait for children (everything still open when `ids` is left out) and take their answers. */
  | { verb: "wait"; ids?: string[]; for?: "all" | "any"; until?: string; seconds?: number }
  /**
   * Look, without disturbing: everything this session started, or one child. `find`: literal text in
   * a process's output. `id` may also be another session's link: how it began and what it last
   * said, or with `find` the passages that mention those words.
   */
  | { verb: "look"; id?: string; find?: string }
  /** Find sessions by what was said in them: in this session's place, or in `folder`'s; `agent` narrows it. */
  | { verb: "find"; query: string; folder?: string; agent?: string }
  /** Stop: what works is ended. A session that was kept and is at rest is put away. */
  | { verb: "stop"; id: string }
  /** Up, to whoever asked: "I need you". */
  | { verb: "raise"; text: string; data?: unknown }
  /** Up, to whoever asked: a line that never interrupts. */
  | { verb: "note"; text: string; data?: unknown }
  /** The calling session itself. */
  | { verb: "self"; action: "inspect" | "reload" };

/**
 * PiSpark's answer: text for the agent; for clients what the text names, as the tool call's
 * `details`; and for extensions what the text says, as `data`: a start's `{ id }` (the handle), a
 * wait's `{ answers, raised, open }`, and for a start refused over its agent, `{ agents }`: the
 * ones there are, each `{ id, name }`.
 */
export interface Answer {
  ok: boolean;
  text: string;
  details?: Record<string, unknown>;
  data?: unknown;
}
