/**
 * Now: what is for you, from the lists every client already holds. Three groups, each shown only
 * when it holds something: what waits for you (with the question), what didn't work, and what
 * happened while you were away. What runs in the background and what is scheduled are not here:
 * they are counted, and open over Now.
 */
import { DEFAULT_AGENT } from "../../../../server/src/contract/agent-protocol";
import { shortDate } from "../../../../server/src/contract/cron";
import type { SessionInfo } from "../../../../server/src/contract/protocol";
import type { Route } from "../../routes";
import { everywhere, isFailedRun, isRunning, type Sources, type Work } from "../started/work";
import { sessionName, sessionRoute, sessionState, STATE_WORDS } from "../workspace/session-presentation";

export interface NowItem {
  key: string;
  title: string;
  detail: string;
  /** Whose it is, for its mark: an app, or an agent that isn't Default. A plain session has none. */
  source?: string;
  /** Where it leads: the session that asks, failed or did something. None when that session is put away. */
  route?: Route;
  /** A schedule's or a routine's failed run, to run again. */
  again?: Work;
  /** The sessions it stands for, to mark read. */
  sessions: string[];
}

export interface Now {
  waiting: NowItem[];
  failed: NowItem[];
  away: NowItem[];
  /** Processes, and what stays awake: the task manager's lines. */
  running: Work[];
  /** Every schedule and routine: a failed one first, then what runs soonest, then what is off. */
  timers: Work[];
}

/** Whose a session is, when that says something: its app, or its agent when that isn't Default. */
export const sourceOf = (session: SessionInfo): string | undefined =>
  session.agent.home || session.agent.id !== DEFAULT_AGENT ? session.agent.name : undefined;

export function nowOf(from: Sources, now: number): Now {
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
  const item = (session: SessionInfo, detail: string, shown = top(session)): NowItem => {
    const source = sourceOf(shown);
    return {
      key: session.id,
      title: sessionName(shown),
      detail,
      ...(source ? { source } : {}),
      route: sessionRoute(session),
      sessions: [...new Set([session.id, shown.id])],
    };
  };

  // Any session may ask; it goes by the name of the one it belongs under.
  const waiting = from.sessions
    .filter((session) => sessionState(session) === "needs-you")
    .map((session) => item(session, session.question ?? session.raised ?? "Needs you"));
  const asking = new Set(waiting.flatMap((each) => each.sessions));

  const works = everywhere(from, now);
  // A run that failed is told once: as the schedule or routine it belongs to, not also as its session.
  const failedRuns = works.filter(isFailedRun).map((work): NowItem => {
    const ran = work.routine ? byId.get(work.routine.runs[0]?.session ?? "") : work.owner;
    const last = work.schedule?.runs[0]?.at ?? work.routine?.runs[0]?.due;
    return {
      key: work.key,
      // A schedule goes by its session's name; a routine has a name of its own.
      title: work.schedule ? work.of : work.title,
      detail: [work.schedule ? work.title : work.of, last ? `failed ${shortDate(new Date(last), new Date(now))}` : "failed"].join(" · "),
      source: work.routine ? work.routine.agent.name : work.owner && sourceOf(work.owner),
      ...(ran ? { route: sessionRoute(ran) } : {}),
      again: work,
      sessions: ran ? [ran.id] : [],
    };
  });
  const told = new Set(failedRuns.flatMap((each) => each.sessions));
  const tops = from.sessions.filter((session) => top(session) === session);
  // A failed run of a person's own session is worth saying until they have looked at it.
  const failedSessions = tops
    .filter((session) => sessionState(session) === "failed" && session.unread && !told.has(session.id) && !asking.has(session.id))
    .map((session) => item(session, "The run failed"));
  const failed = [...failedRuns, ...failedSessions];
  const said = new Set([...asking, ...failed.flatMap((each) => each.sessions)]);

  const away = tops
    .filter((session) => session.unread && !said.has(session.id))
    .sort((a, b) => b.lastActivity.localeCompare(a.lastActivity))
    .map((session) => {
      const state = sessionState(session);
      return item(session, (session.notes && session.note) || (state ? STATE_WORDS[state] : "Finished"));
    });

  const timers = works
    .filter((work) => work.schedule || work.routine)
    .sort(
      (a, b) =>
        Number(!!b.failed) - Number(!!a.failed) || Number(isOn(b)) - Number(isOn(a)) || (nextOf(a) ?? "~").localeCompare(nextOf(b) ?? "~"),
    );
  return { waiting, failed, away, running: works.filter(isRunning), timers };
}

/** A schedule or routine that is switched on. */
export const isOn = (work: Work): boolean => !!(work.schedule ?? work.routine)?.on;
/** When a schedule or routine that is on runs next. */
export const nextOf = (work: Work): string | undefined => (isOn(work) ? (work.schedule?.next ?? work.routine?.next) : undefined);

/**
 * Now for one app: what of it concerns the sessions it is made of (its own and its work) and its
 * agent's routines.
 */
export function nowFor(now: Now, agent: string, sessions: string[]): Now {
  const mine = new Set(sessions);
  const ours = (item: NowItem) => item.sessions.some((id) => mine.has(id)) || item.again?.routine?.agent.id === agent;
  const owned = (work: Work) =>
    work.routine?.agent.id === agent || (!!work.owner && mine.has(work.owner.id)) || (!!work.schedule && mine.has(work.schedule.sessionId));
  return {
    waiting: now.waiting.filter(ours),
    failed: now.failed.filter(ours),
    away: now.away.filter(ours),
    running: now.running.filter(owned),
    timers: now.timers.filter(owned),
  };
}

/** PiSpark's mark as a status: how many wait for you, whether a run didn't work, whether a session works now. */
export interface Spark {
  count: number;
  failed: boolean;
  live: boolean;
  /** The same in words, for the mark's control. */
  label: string;
}

export function sparkOf(now: Now, sessions: SessionInfo[]): Spark {
  const count = now.waiting.length;
  const failed = !count && now.failed.length > 0;
  // A session working, not a server left running or an app that stays awake: those would never rest.
  const live = sessions.some((session) => ["working", "opening", "stopping"].includes(sessionState(session)));
  const label = count
    ? `${count} ${count === 1 ? "waits" : "wait"} for you`
    : failed
      ? now.failed.length === 1
        ? "A run didn’t work"
        : `${now.failed.length} runs didn’t work`
      : live
        ? "Working"
        : "";
  return { count, failed, live, label };
}
