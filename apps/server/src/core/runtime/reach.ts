import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { UUID } from "../../contract/ids.js";
import type { Answer } from "../../contract/verbs.js";
import { WOKEN_ENTRY } from "../../contract/wake-protocol.js";
import type { SessionAccess } from "./session-access.js";
import { titleOf } from "./session-access.js";
import type { SessionMetadata } from "./storage.js";

/** Asks the person in the calling session; false when they say no or can't be asked. */
export type AskPerson = (title: string, message: string) => Promise<boolean>;

/** A session named by its link (`/#/s/<id>`, with or without the address before it) or its id. */
export function sessionRef(value: string): string | undefined {
  const id = /(?:^|\/s\/)([a-f0-9-]{36})\/?$/i.exec(value.trim())?.[1]?.toLowerCase();
  return id && UUID.test(id) ? id : undefined;
}

/** The folder's real path: one spelling for one folder (Windows short names, links). */
function real(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

/**
 * The place a folder belongs to: the repository it is in, with every worktree of it counting as
 * the same place, or the folder itself outside a repository. Compared case-insensitively on Windows.
 */
export function placeOf(folder: string): string {
  const start = real(resolve(folder));
  for (let dir = start; ; dir = dirname(dir)) {
    const git = join(dir, ".git");
    if (existsSync(git)) return key(real(repositoryOf(dir, git) ?? dir));
    if (dirname(dir) === dir) return key(start);
  }
}
const key = (path: string) => (process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path));
/** A worktree's `.git` is a file naming its git folder, whose `commondir` leads to the repository's. */
function repositoryOf(dir: string, git: string): string | undefined {
  try {
    if (statSync(git).isDirectory()) return dir;
    const gitdir = /^gitdir:\s*(.+)$/m.exec(readFileSync(git, "utf8"))?.[1]?.trim();
    if (!gitdir) return undefined;
    const own = isAbsolute(gitdir) ? gitdir : resolve(dir, gitdir);
    const common = existsSync(join(own, "commondir")) ? resolve(own, readFileSync(join(own, "commondir"), "utf8").trim()) : own;
    return dirname(common);
  } catch {
    return undefined;
  }
}

/** What the person and the agent said in a session, oldest first: tool calls, their output and system text left out. */
export interface Said {
  who: "person" | "agent" | "message";
  at: string;
  text: string;
}

/** The words of a query: lowercased, at most eight, each at least two characters. */
const termsOf = (query: string) =>
  [...new Set(query.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_.-]*/gu) ?? [])].filter((t) => t.length > 1).slice(0, 8);

/**
 * What a session said, read from Pi's transcript without loading the session. `terms`: only lines
 * holding one of them are parsed, which keeps a search over many transcripts cheap.
 */
export function readSaid(path: string, terms?: string[]): Said[] {
  let content: string;
  try {
    content = readFileSync(path, "utf8");
  } catch {
    return [];
  }
  if (terms && !terms.some((term) => content.toLowerCase().includes(term))) return [];
  const out: Said[] = [];
  for (const line of content.split("\n")) {
    if (!line || (terms && !terms.some((term) => line.toLowerCase().includes(term)))) continue;
    let entry: {
      type?: string;
      timestamp?: string;
      customType?: string;
      content?: unknown;
      message?: { role?: string; content?: unknown };
    };
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const at = entry.timestamp ?? "";
    if (entry.type === "message" && (entry.message?.role === "user" || entry.message?.role === "assistant")) {
      const text = textOf(entry.message.content);
      if (text) out.push({ who: entry.message.role === "user" ? "person" : "agent", at, text });
    } else if (entry.type === "custom_message" && entry.customType === WOKEN_ENTRY) {
      const text = textOf(entry.content);
      if (text) out.push({ who: "message", at, text });
    }
  }
  return out;
}
function textOf(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  return content
    .filter((part): part is { type: "text"; text: string } => part?.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("\n")
    .trim();
}

/** A short passage around the first term found: about 300 characters, on one line. */
function passage(text: string, terms: string[]): string {
  const flat = text.replace(/\s+/g, " ");
  const lower = flat.toLowerCase();
  const at = Math.min(...terms.map((term) => lower.indexOf(term)).filter((i) => i >= 0));
  const from = Math.max(0, at - 120);
  return `${from > 0 ? "…" : ""}${flat.slice(from, from + 300).trim()}${from + 300 < flat.length ? "…" : ""}`;
}
const day = (iso: string) => iso.slice(0, 10);
const linkOf = (id: string) => `/#/s/${id}`;
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…\n(cut)` : text);

const MAX_SESSIONS = 8;
const MAX_PASSAGES = 6;

/**
 * Reaching sessions this one did not start: finding them by what was said in them, reading one,
 * and sending one a message. A session reaches its own place freely: sessions in the same folder,
 * a repository and its worktrees counting as one. Another place, or a message to a session it did
 * not start, needs the person's yes, asked once in the calling session. A session started by
 * another one stays within its own place and sends nothing: the person doesn't see it to be asked.
 */
export class Reach {
  /** Places and sessions each session was allowed to reach, until PiSpark restarts. */
  private readonly places = new Map<string, Set<string>>();
  private readonly targets = new Map<string, Set<string>>();

  constructor(private readonly sessions: Pick<SessionAccess, "storage" | "deliver" | "now">) {}

  async find(owner: string, { query, folder, agent }: { query: string; folder?: string; agent?: string }, ask: AskPerson): Promise<Answer> {
    const me = this.sessions.storage.read(owner);
    const terms = termsOf(query);
    if (!terms.length) return { ok: false, text: "Give a few words to search for." };
    const where = folder ? resolve(me.cwd, folder) : me.cwd;
    const place = placeOf(where);
    const denied = await this.allowed(me, place, where, ask);
    if (denied) return denied;
    const storage = this.sessions.storage;
    // Many sessions share a folder: each folder's place is worked out once.
    const places = new Map<string, string>();
    const placeOfCached = (cwd: string) => places.get(cwd) ?? places.set(cwd, placeOf(cwd)).get(cwd)!;
    const found = storage
      .list()
      .filter((each) => each.id !== owner && (!agent || each.agent === agent) && placeOfCached(each.cwd) === place)
      .map((each) => {
        const path = storage.transcript(each.id);
        const said = path ? readSaid(path, terms) : [];
        const title = (each.title ?? "").toLowerCase();
        const matched = new Set(terms.filter((term) => title.includes(term) || said.some((s) => s.text.toLowerCase().includes(term))));
        const best = said
          .map((s) => ({ s, score: terms.filter((term) => s.text.toLowerCase().includes(term)).length }))
          .filter((each) => each.score > 0)
          .sort((a, b) => b.score - a.score || b.s.at.localeCompare(a.s.at))
          .slice(0, 2);
        return { each, score: matched.size, best, last: storage.lastActivity(each) };
      })
      .filter((hit) => hit.score > 0)
      .sort((a, b) => b.score - a.score || b.last.localeCompare(a.last));
    if (!found.length) return { ok: true, text: `No session here mentions ${terms.join(", ")}.`, data: { sessions: [] } };
    const shown = found.slice(0, MAX_SESSIONS);
    const lines = shown.map(({ each, best, last }) =>
      [
        `- "${titleOf(each)}" (${linkOf(each.id)}), ${each.agent}, last active ${day(last)}${each.archived ? ", archived" : ""}`,
        ...best.map(
          ({ s }) =>
            `  ${s.who === "person" ? "Person" : s.who === "agent" ? "Agent" : "Message"}, ${day(s.at)}: ${passage(s.text, terms)}`,
        ),
      ].join("\n"),
    );
    const more = found.length > shown.length ? `\n(${found.length - shown.length} more; narrow the words to see them)` : "";
    return {
      ok: true,
      text: `${lines.join("\n")}${more}\n\npispark_look with a session's link reads it; add find to read only the passages about something.`,
      data: { sessions: shown.map(({ each, last }) => ({ id: each.id, title: titleOf(each), agent: each.agent, lastActivity: last })) },
    };
  }

  async look(owner: string, target: string, query: string | undefined, ask: AskPerson): Promise<Answer> {
    const me = this.sessions.storage.read(owner);
    const it = this.metadata(target);
    if (!it) return { ok: false, text: "There is no session with that link." };
    const denied = it.parent === owner ? undefined : await this.allowed(me, placeOf(it.cwd), it.cwd, ask);
    if (denied) return denied;
    const path = this.sessions.storage.transcript(it.id);
    const head = `"${titleOf(it)}" (${linkOf(it.id)}), ${it.agent}, in ${it.cwd}, last active ${day(this.sessions.storage.lastActivity(it))}${it.archived ? ", archived" : ""}`;
    if (!path) return { ok: true, text: `${head}\nNothing has been said in it yet.` };
    if (query !== undefined) {
      const terms = termsOf(query);
      if (!terms.length) return { ok: false, text: "Give a few words to find in it." };
      const hits = readSaid(path, terms)
        .map((s) => ({ s, score: terms.filter((term) => s.text.toLowerCase().includes(term)).length }))
        .filter((each) => each.score > 0);
      if (!hits.length) return { ok: true, text: `${head}\nNothing in it mentions ${terms.join(", ")}.` };
      const best = hits.sort((a, b) => b.score - a.score || a.s.at.localeCompare(b.s.at)).slice(0, MAX_PASSAGES);
      best.sort((a, b) => a.s.at.localeCompare(b.s.at));
      return {
        ok: true,
        text: [
          head,
          ...best.map(
            ({ s }) =>
              `${s.who === "person" ? "Person" : s.who === "agent" ? "Agent" : "Message"}, ${s.at.slice(0, 16).replace("T", " ")}:\n${cut(s.text, 1500)}`,
          ),
        ].join("\n\n"),
      };
    }
    const said = readSaid(path);
    const asked = said.find((s) => s.who === "person");
    const last = [...said].reverse().find((s) => s.who === "agent");
    return {
      ok: true,
      text: [
        head,
        asked ? `It began with:\n${cut(asked.text, 1500)}` : "",
        last ? `It last said:\n${cut(last.text, 8192)}` : "It has not said anything yet.",
      ]
        .filter(Boolean)
        .join("\n\n"),
    };
  }

  async send(owner: string, target: string, text: string, ask: AskPerson): Promise<Answer> {
    const me = this.sessions.storage.read(owner);
    const it = this.metadata(target);
    if (!it) return { ok: false, text: "There is no session with that link." };
    if (it.id === owner) return { ok: false, text: "That is this session." };
    if (me.parent) return { ok: false, text: "A session started by another one can't send to other sessions." };
    if (it.archived) return { ok: false, text: "That session is archived, so it can't be sent anything." };
    const sent = this.targets.get(owner) ?? new Set<string>();
    if (!sent.has(it.id)) {
      const yes = await ask(
        `Send a message to "${titleOf(it)}"?`,
        `This session wants to send the session "${titleOf(it)}" a message. It arrives there as from this session, and that session works on it. You're asked once for each session.`,
      );
      if (!yes) return { ok: false, text: `The person didn't let this session send to "${titleOf(it)}".` };
      sent.add(it.id);
      this.targets.set(owner, sent);
    }
    const title = titleOf(me);
    const heading = `The session "${title}" (${linkOf(owner)}) sends you this. It isn't waiting for an answer: send one with pispark_send and that link only if it asks for something.\n\n`;
    await this.sessions.deliver(it.id, {
      source: { kind: "session", id: owner, label: `${title} · message` },
      text: `${heading}${text}`,
      card: { title, how: "sent a message", start: heading.length },
      due: new Date(this.sessions.now()).toISOString(),
      policy: "queue",
    });
    return { ok: true, text: `Sent to "${titleOf(it)}". It reads it when it is free; it answers only if it chooses to send back.` };
  }

  private metadata(id: string): SessionMetadata | undefined {
    try {
      return this.sessions.storage.read(id);
    } catch {
      return undefined;
    }
  }

  /** Undefined when `me` may reach `place`: its own, or one the person allowed for it. `where` is the folder as the person knows it. */
  private async allowed(me: SessionMetadata, place: string, where: string, ask: AskPerson): Promise<Answer | undefined> {
    if (place === placeOf(me.cwd) || this.places.get(me.id)?.has(place)) return undefined;
    if (me.parent) return { ok: false, text: "A session started by another one reaches only sessions in its own folder." };
    const yes = await ask(
      "Let this session read sessions in another folder?",
      `This session works in ${me.cwd} and wants to read sessions in ${where}. You're asked once for each folder.`,
    );
    if (!yes) return { ok: false, text: `The person didn't let this session read sessions in ${where}.` };
    const allowed = this.places.get(me.id) ?? new Set<string>();
    allowed.add(place);
    this.places.set(me.id, allowed);
    return undefined;
  }
}
