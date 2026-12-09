/**
 * The host contract: how PiSpark's page talks to a native shell that hosts it (the phone app), never
 * to "a phone". The host gives the page one object, `pisparkHost`, and only on its server's own
 * origin. Messages are small JSON objects with the contract's version and a type; each side ignores
 * what it doesn't know. In a browser there is no host and none of this runs.
 *
 * `GET /api/now` serves the same summary of what is for the person (`ServerNow`) to a paired host
 * showing a server that is not on screen. Design: the host contract change in the design repo.
 */
import { sessionState, type Attention, type AttentionItem, type AttentionKind, type LineAnswer, type SessionState } from "./attention.js";
import { agentIcon, type AgentSummary } from "./agent-protocol.js";
import type { SessionInfo } from "./protocol.js";

export const HOST_CONTRACT = 1;
/** The most a message may be, in characters of its JSON. */
export const HOST_MESSAGE_MAX = 16 * 1024;
/**
 * What a host may offer, named by the job, never by the device:
 * - `places`: it shows its own list of servers when asked;
 * - `notify`: it brings this server's notifications to the device itself, so the browser's own aren't needed
 *   here; the page says so and can open the host's settings for them;
 * - `swipe`: it moves between servers with a sideways swipe, and needs to know when a touch is on something
 *   that scrolls sideways itself.
 */
export type HostCapability = "places" | "notify" | "swipe";
const CAPABILITIES: readonly HostCapability[] = ["places", "notify", "swipe"];
/** What the page offers back: `touch`, it says for each touch whether that spot scrolls sideways. */
export type PageCapability = "touch";

/** One line of Now, as a host shows it. */
export interface NowLine {
  key: string;
  kind: AttentionKind;
  title: string;
  detail: string;
  /** Whose it is (an app or an agent), for its mark. */
  source?: string;
  /** Where it leads, as the page's address (`#/s/<id>`, `#/app/<id>`): what `open` takes. */
  route?: string;
  /** How its session stands now ("" at rest; "working" while it works). Absent for a schedule or routine. */
  state?: SessionState;
  /** The address of its source's icon, on this server, when it has one. */
  icon?: string;
  /** When it happened (ISO). */
  at?: string;
  /** For what waits: how to answer it in a line (see `LineAnswer`). */
  answer?: LineAnswer;
}
/** An app on this server, as a host lists it. */
export interface HostApp {
  id: string;
  name: string;
  /** Where it opens: what `open` takes. */
  route: string;
  /** The address of its icon, on this server, when it has one. */
  icon?: string;
  /** Its notes you haven't seen. */
  count?: number;
  /** How it stands ("" at rest): its own session's state. */
  state?: SessionState;
}
/** What the mark shows, and the first lines of Now. */
export interface NowSummary {
  waiting: number;
  failed: number;
  /** A session is at work. */
  live: boolean;
  items: NowLine[];
  /** What is at work now, newest first. */
  working?: NowLine[];
}
/** `GET /api/now`: who this server is, and its Now. */
export interface ServerNow extends NowSummary {
  v: typeof HOST_CONTRACT;
  name: string;
  version: string;
  /** A newer PiSpark ready to install here. */
  update?: string;
  /** Its apps, by name. */
  apps?: HostApp[];
  /** The apps whose news never notifies (Settings' choice, for every device). */
  muted?: string[];
}

/** What the page tells the host. */
export type ToHost =
  | { v: 1; type: "hello"; app: "pispark"; version: string; can: PageCapability[] }
  | { v: 1; type: "identity"; name: string; version: string; update?: string }
  | ({ v: 1; type: "now" } & NowSummary)
  | { v: 1; type: "where"; route: string; title: string }
  /** The person pressed the server's name: the host shows its servers. */
  | { v: 1; type: "places" }
  /** Open the host's own settings for something it does here (`notify`). */
  | { v: 1; type: "settings"; for: "notify" }
  /** A touch began (only with `swipe`): whether the spot under it scrolls sideways or takes swipes itself. */
  | { v: 1; type: "touch"; sideways: boolean };

/** What the host tells the page. */
export type FromHost =
  /** The host's answer to `hello`: who it is and what it offers. */
  | { v: 1; type: "host"; name: string; version: string; can: HostCapability[] }
  /** Go to a page address (a notification or a shortcut was tapped). */
  | { v: 1; type: "open"; route: string }
  /** What the person calls this server on the host; the page shows it in place of the server's own name. */
  | { v: 1; type: "named"; name: string }
  /** Something shared into PiSpark from another app (a link, some text): it starts a new session's draft, ready to send. */
  | { v: 1; type: "share"; text: string };

const LINES = 20;
/** Now, for a host: the counts and the first lines, waiting first. */
export function nowSummary(attention: Attention): NowSummary {
  const line = ({ key, kind, title, detail, source, href, state, icon, at, answer }: AttentionItem): NowLine => ({
    key,
    kind,
    title,
    detail,
    ...(source ? { source } : {}),
    ...(href ? { route: href } : {}),
    ...(state !== undefined ? { state } : {}),
    ...(icon ? { icon } : {}),
    ...(at ? { at } : {}),
    ...(answer ? { answer } : {}),
  });
  const items = [...attention.waiting, ...attention.failed, ...attention.away].slice(0, LINES).map(line);
  return {
    waiting: attention.waiting.length,
    failed: attention.failed.length,
    live: attention.live,
    items,
    working: attention.working.slice(0, LINES).map(line),
  };
}

/** The apps on this server, each with its icon, its unseen notes and how its own session stands. */
export function hostApps(agents: AgentSummary[], sessions: SessionInfo[]): HostApp[] {
  return agents
    .filter((agent) => agent.valid && agent.home)
    .map((agent) => {
      const own = sessions.find((session) => session.app && session.agent.id === agent.id);
      const icon = agentIcon(agent);
      const state = own ? sessionState(own) : "";
      return {
        id: agent.id,
        name: agent.name,
        route: `#/app/${encodeURIComponent(agent.id)}`,
        ...(icon ? { icon } : {}),
        ...(own?.notes ? { count: own.notes } : {}),
        ...(state ? { state } : {}),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

const text = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;

/** A message from the host, or nothing: too large, not JSON, another version or a type this page doesn't know. */
export function fromHost(message: unknown): FromHost | undefined {
  if (typeof message !== "string" || message.length > HOST_MESSAGE_MAX) return;
  let value: unknown;
  try {
    value = JSON.parse(message);
  } catch {
    return;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const v = value as Record<string, unknown>;
  if (v.v !== HOST_CONTRACT) return;
  if (v.type === "host" && text(v.name, 80) && text(v.version, 40) && Array.isArray(v.can))
    return {
      v: 1,
      type: "host",
      name: v.name,
      version: v.version,
      can: CAPABILITIES.filter((each) => (v.can as unknown[]).includes(each)),
    };
  if (v.type === "open" && text(v.route, 512) && v.route.startsWith("#/")) return { v: 1, type: "open", route: v.route };
  if (v.type === "named" && text(v.name, 80) && v.name.trim()) return { v: 1, type: "named", name: v.name.trim() };
  if (v.type === "share" && text(v.text, 8000) && v.text.trim()) return { v: 1, type: "share", text: v.text.trim() };
  return;
}
