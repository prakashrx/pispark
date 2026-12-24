import type { SessionInfo } from "../../../../server/src/contract/protocol";
import { foremostState, parentState, sessionState, STATE_WORDS, type SessionState } from "../workspace/session-presentation";

/**
 * How an app stands, for its icon on Apps and its App info: read from the session list alone, so
 * nothing has to run to draw it.
 */
export interface AppStanding {
  /** The app's own session, once it has been opened. */
  own?: SessionInfo;
  /**
   * The app's work, newest first: the sessions its own session started, and the other sessions of
   * its agent (the runs of its routines, and any a person started with the agent before it was an app).
   */
  work: SessionInfo[];
  /** The foremost state of the app and its work; "" when nothing is going on. */
  state: SessionState;
  /** One line: why it needs you or what it is doing, before what the app last noted. */
  line: string;
  /** The count on its icon: the notes the app left since you last looked at it. */
  badge?: string;
}

export function appStanding(agent: string, sessions: SessionInfo[]): AppStanding {
  const own = sessions.find((session) => session.app && session.agent.id === agent);
  const byId = new Map(sessions.map((session) => [session.id, session]));
  /** Whether the app's own session started it, itself or through a session it started. */
  const started = (session: SessionInfo) => {
    let at: SessionInfo | undefined = session;
    for (let depth = 0; own && at?.parent && !at.forkOf && depth < 16; depth++) {
      if (at.parent === own.id) return true;
      at = byId.get(at.parent);
    }
    return false;
  };
  const work = sessions
    .filter((session) => session !== own && (session.agent.id === agent || started(session)))
    .sort((a, b) => b.lastActivity.localeCompare(a.lastActivity));
  // A session a restart cut short says nothing about the app today: opening the app picks it up again.
  const ownState = own
    ? parentState(
        own,
        work.filter((session) => session.parent === own.id && session.ask),
      )
    : "";
  const state = foremostState([ownState, ...work.map(sessionState)].filter((state) => state !== "interrupted"));
  return { own, work, state, line: lineOf(state, own, work), ...(own?.notes ? { badge: own.notes > 99 ? "99+" : String(own.notes) } : {}) };
}

function lineOf(state: SessionState, own: SessionInfo | undefined, work: SessionInfo[]): string {
  const all = own ? [own, ...work] : work;
  if (state === "needs-you") {
    const asking = all.find((session) => sessionState(session) === "needs-you");
    // Or a helper the idle app started, waiting on its question to the app.
    const what = asking
      ? (asking.question ?? asking.raised)
      : work.find((session) => session.parent === own?.id && session.ask?.state === "asked")?.ask?.question;
    return what ? `Needs you: ${what}` : "Needs you";
  }
  if (state === "working") {
    const busy = work.find((session) => sessionState(session) === "working");
    return busy?.title ? `Working: ${busy.title}` : "Working";
  }
  if (state === "failed") return "Its last run failed";
  if (state) return STATE_WORDS[state];
  return own?.note ?? "";
}
