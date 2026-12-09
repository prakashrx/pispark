/**
 * What is for the person, read from the lists the server keeps: what waits for them (with the
 * question), what didn't work, and what happened since they last looked. One meaning, used by the
 * web's Now and by `GET /api/now` for a host (the phone app) showing a server that is not on screen.
 */
import { agentIcon, DEFAULT_AGENT } from "./agent-protocol.js";
import { describeSchedule, shortDate } from "./cron.js";
import type { QuestionChoice, SessionInfo } from "./protocol.js";
import type { Routine, ScheduleSummary } from "./schedule-protocol.js";
import { validSessionTitle } from "./session-title.js";

/** A session's state, one of the shared status marks; "" when idle. */
export type SessionState = "needs-you" | "failed" | "interrupted" | "working" | "queued" | "opening" | "stopping" | "";
/** The words for each state, the same everywhere: list, header, details, notifications. */
export const STATE_WORDS: Record<Exclude<SessionState, "">, string> = {
  "needs-you": "Needs you",
  failed: "Failed",
  interrupted: "Interrupted",
  working: "Working",
  queued: "Queued",
  opening: "Opening",
  stopping: "Stopping",
};
type StateFields = Pick<SessionInfo, "status" | "interrupted" | "waiting" | "queued" | "raised">;
export function sessionState(session?: StateFields): SessionState {
  const status = session?.status;
  // It needs you when an extension's question waits, or when it raised something with you. A
  // question is not always asked during a run: an extension's own code asks one too (an app's does).
  if (session?.waiting || session?.raised) return "needs-you";
  if (session?.queued || status === "queued") return "queued";
  if (status === "cancelling" || status === "stopping") return "stopping";
  if (status === "running") return "working";
  if (status === "starting") return "opening";
  if (status === "error") return "failed";
  // PiSpark stopped in the middle of a run (a restart): nothing failed, and Continue picks it up.
  if (session?.interrupted) return "interrupted";
  return "";
}

/** An app's session with no title of its own goes by the app's name. */
export const goesByApp = (session: SessionInfo): boolean => !!session.agent?.home && !validSessionTitle(session.title);
export function sessionName(session?: SessionInfo): string {
  if (!session) return "This session";
  if (validSessionTitle(session.title)) return session.title;
  if (goesByApp(session)) return session.agent.name;
  if (session.hasHistory === false) return "New session";
  return "Untitled session";
}
/**
 * Where something about a session opens, as the web's address: the app it belongs to (its own
 * session, a session it started, a run of its routine), otherwise the session. `under` is the
 * listed session it belongs under, itself when it is listed.
 */
export function sessionHref(
  session: Pick<SessionInfo, "id" | "agent" | "from">,
  under: Pick<SessionInfo, "app" | "agent" | "from"> = session,
): string {
  // A conversation an app started for the person is theirs: it opens as itself.
  const apps = (each: Pick<SessionInfo, "app" | "agent" | "from">) => !!each.app || (!!each.agent.home && !each.from);
  const app = apps(under) ? under.agent : apps(session) ? session.agent : undefined;
  return app ? `#/app/${encodeURIComponent(app.id)}` : `#/s/${encodeURIComponent(session.id)}`;
}
/** Whose a session is, when that says something: its app, its agent when that isn't Default, or the app that started it for the person. */
export const sourceOf = (session: SessionInfo): string | undefined =>
  session.agent.home || session.agent.id !== DEFAULT_AGENT ? session.agent.name : session.from?.name;
/** The icon of whose a session is (see `sourceOf`), when that one has an icon. */
export const sourceIconOf = (session: SessionInfo): string | undefined =>
  session.agent.home || session.agent.id !== DEFAULT_AGENT ? agentIcon(session.agent) : session.from && agentIcon(session.from);

export type AttentionKind = "waiting" | "failed" | "away" | "working";
export interface AttentionItem {
  /** A session's id, or `schedule:<id>` / `routine:<agent>:<id>` for a run that didn't work. */
  key: string;
  kind: AttentionKind;
  title: string;
  detail: string;
  /** Whose it is, for its mark: an app, or an agent that isn't Default. */
  source?: string;
  /** That one's icon, when it has one. */
  icon?: string;
  /** Where it leads, as the web's address. None when the session it is about is put away. */
  href?: string;
  /** The sessions it stands for, to mark read. */
  sessions: string[];
  /** How the session it is about stands now ("" at rest): one still at work isn't finished yet. */
  state?: SessionState;
  /** When it happened: the session's last activity, or when the run failed. */
  at?: string;
  /** For what waits: how it can be answered in a line, away from its session. */
  answer?: LineAnswer;
}
/**
 * Answering what waits without opening it: an extension's question (`answer` command with its
 * `dialog`), or what a session raised, answered by a message to it (`reply`, the `start` command).
 */
export type LineAnswer = { session: string } & ({ kind: "reply" } | QuestionChoice);
export interface Attention {
  waiting: AttentionItem[];
  failed: AttentionItem[];
  away: AttentionItem[];
  /** What is at work now: each session the person started (or an app) that works, newest first. */
  working: AttentionItem[];
  /** A session is at work. */
  live: boolean;
}
export interface AttentionSources {
  sessions: SessionInfo[];
  schedules: ScheduleSummary[];
  routines: Routine[];
}

export function attentionOf(from: AttentionSources, now: number): Attention {
  const byId = new Map(from.sessions.map((session) => [session.id, session]));
  /** The listed session a session belongs under: the one a person started, or the app's. */
  const top = (session: SessionInfo): SessionInfo => {
    let at = session;
    for (let depth = 0; at.parent && !at.forkOf && depth < 16; depth++) {
      const parent = byId.get(at.parent);
      if (!parent) break;
      at = parent;
    }
    return at;
  };
  const item = (kind: AttentionKind, session: SessionInfo, detail: string, shown = top(session)): AttentionItem => {
    const source = sourceOf(shown);
    const icon = sourceIconOf(shown);
    return {
      key: session.id,
      kind,
      // An app goes by its name, whatever its own session was titled.
      title: shown.app ? shown.agent.name : sessionName(shown),
      detail,
      ...(source ? { source } : {}),
      ...(icon ? { icon } : {}),
      href: sessionHref(session, shown),
      sessions: [...new Set([session.id, shown.id])],
      state: sessionState(session),
      at: session.lastActivity,
    };
  };
  const when = (iso: string) => shortDate(new Date(iso), new Date(now));

  // Any session may ask; it goes by the name of the one it belongs under.
  const waiting = from.sessions
    .filter((session) => sessionState(session) === "needs-you")
    .map((session) => {
      const line = item("waiting", session, session.question ?? session.raised ?? "Needs you");
      const answer: LineAnswer | undefined = session.choice
        ? { session: session.id, ...session.choice }
        : session.raised && !session.waiting
          ? { session: session.id, kind: "reply" }
          : undefined;
      return answer ? { ...line, answer } : line;
    });
  const asking = new Set(waiting.flatMap((each) => each.sessions));

  // A run that failed is told once: as the schedule or routine it belongs to, not also as its session.
  const failedSchedules = from.schedules.flatMap((schedule): AttentionItem[] => {
    const last = schedule.runs[0];
    if (last?.outcome !== "failed") return [];
    const owner = byId.get(schedule.sessionId);
    const source = owner && sourceOf(owner);
    return [
      {
        key: `schedule:${schedule.id}`,
        kind: "failed",
        // A schedule goes by its session's name; what it is and when it failed is the detail.
        title: owner ? sessionName(owner) : `Archived · ${schedule.session.title ?? "a session"}`,
        detail: `${describeSchedule(schedule)} · failed ${when(last.at)}`,
        ...(source ? { source } : {}),
        ...(owner ? { href: sessionHref(owner, top(owner)) } : {}),
        sessions: owner ? [owner.id] : [],
        at: last.at,
      },
    ];
  });
  const failedRoutines = from.routines.flatMap((routine): AttentionItem[] => {
    const last = routine.runs[0];
    const ran = last && byId.get(last.session);
    if (!ran || sessionState(ran) !== "failed") return [];
    return [
      {
        key: `routine:${routine.agent.id}:${routine.id}`,
        kind: "failed",
        title: routine.name,
        detail: `${routine.agent.name} · failed ${when(last.due)}`,
        source: routine.agent.name,
        href: sessionHref(ran),
        sessions: [ran.id],
        at: last.due,
      },
    ];
  });
  const told = new Set([...failedSchedules, ...failedRoutines].flatMap((each) => each.sessions));
  const tops = from.sessions.filter((session) => top(session) === session);
  // A failed run of a person's own session is worth saying until they have looked at it.
  const failedSessions = tops
    .filter((session) => sessionState(session) === "failed" && session.unread && !told.has(session.id) && !asking.has(session.id))
    .map((session) => item("failed", session, "The run failed"));
  const failed = [...failedSchedules, ...failedRoutines, ...failedSessions];
  const said = new Set([...asking, ...failed.flatMap((each) => each.sessions)]);

  const away = tops
    .filter((session) => session.unread && !said.has(session.id))
    .sort((a, b) => b.lastActivity.localeCompare(a.lastActivity))
    .map((session) => {
      const state = sessionState(session);
      return item("away", session, (session.notes && session.note) || (state ? STATE_WORDS[state] : "Finished"));
    });

  // A session at work, not a server left running or an app that stays awake: those would never rest.
  const busy = from.sessions.filter((session) => ["working", "opening", "stopping"].includes(sessionState(session)));
  const live = busy.length > 0;
  // What works goes by the listed session it belongs under, once: an app working in a helper is the app at work.
  const working = [...new Map(busy.map((session) => [top(session).id, session])).values()]
    .sort((a, b) => b.lastActivity.localeCompare(a.lastActivity))
    .map((session) => {
      const shown = top(session);
      return item(
        "working",
        session,
        shown === session ? STATE_WORDS[sessionState(session) as Exclude<SessionState, "">] : sessionName(session),
        shown,
      );
    });
  return { waiting, failed, away, working, live };
}
