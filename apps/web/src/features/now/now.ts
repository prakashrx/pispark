/**
 * Now: what is for you, from the lists every client already holds. Three groups, each shown only
 * when it holds something: what waits for you (with the question), what didn't work, and what
 * happened while you were away. What runs in the background and what is scheduled are not here:
 * they are counted, and open over Now.
 */
import { attentionOf, type AttentionItem } from "../../../../server/src/contract/attention";
import type { SessionInfo } from "../../../../server/src/contract/protocol";
import { parseRoute, type Route } from "../../routes";
import { everywhere, isRunning, type Sources, type Work } from "../started/work";
import { sessionState } from "../workspace/session-presentation";

export { sourceOf } from "../../../../server/src/contract/attention";

/** A line of Now: what the contract says is for the person, with where it leads and what runs it again. */
export interface NowItem extends Omit<AttentionItem, "kind" | "href"> {
  /** Where it leads: the session that asks, failed or did something. None when that session is put away. */
  route?: Route;
  /** A schedule's or a routine's failed run, to run again. */
  again?: Work;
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

export function nowOf(from: Sources, now: number): Now {
  const works = everywhere(from, now);
  const byKey = new Map(works.map((work) => [work.key, work]));
  const attention = attentionOf(from, now);
  const line = ({ href, ...rest }: AttentionItem): NowItem => {
    const work = byKey.get(rest.key);
    return { ...rest, ...(href ? { route: parseRoute(href) } : {}), ...(work?.failed ? { again: work } : {}) };
  };
  const [waiting, failed, away] = [attention.waiting.map(line), attention.failed.map(line), attention.away.map(line)];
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
