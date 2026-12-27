import { dirname, relative, resolve } from "node:path";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { extension, sectionSeen } from "@pispark/extension";
import { check, details, files, keep, kindOf, readText, scopeOf, skillDir, type Scope } from "./store.js";

/** The settings an agent gives memory: declared in package.json, passed in by PiSpark as Pi flags. */
const NEW_SESSIONS = "memory-new-sessions";
const STARTED = "memory-started-sessions";
const ADDITIONAL = "memory-additional-files";
/** What all additional files together may add to every session's prompt. */
export const ADDITIONAL_CAP = 16000;

/** How a session uses memory: whether another session started it, and whether it may change memory. */
export interface Use {
  child: boolean;
  writes: boolean;
  /** More of the agent's own detail files to load in full, as the agent's settings name them. */
  additional: string[];
}

/**
 * memory: what an agent remembers across sessions, kept inside the agent itself (and what is about the person, once).
 *
 * A few small files are put in front of the agent at the start of each session: about the person,
 * and what this agent knows with its open items, kept inside the agent's own folder. Skills it
 * learned load like any other, for this agent only. Each file has a cap, so
 * what is always loaded stays small; a write over a cap is refused with what to do instead. Detail
 * goes in files read only when needed, and anything older is in the sessions themselves, which the
 * agent searches with PiSpark's `pispark_find` and reads with `pispark_look`. See README.md.
 */

/** Tools that change nothing worth remembering. */
const QUIET = new Set(["read", "grep", "find", "ls", "tool_search", "pispark_set_title", "pispark_find", "pispark_look"]);
const REMINDER = "memory-reminder";
/** Whether memory is off in this session, as `pi.appendEntry` entries on its branch. */
const STATE = "memory-state";

/** What a write would leave in the file, when its replacements can be applied exactly; else nothing. */
export function edited(before: string | undefined, input: Record<string, unknown>): string | undefined {
  if (before === undefined) return undefined;
  const edits = Array.isArray(input.edits)
    ? input.edits
    : input.oldText !== undefined
      ? [{ oldText: input.oldText, newText: input.newText }]
      : [];
  const spots: { at: number; oldText: string; newText: string }[] = [];
  for (const each of edits as { oldText?: unknown; newText?: unknown }[]) {
    if (typeof each?.oldText !== "string" || typeof each.newText !== "string" || !each.oldText) return undefined;
    const at = before.indexOf(each.oldText);
    if (at < 0 || before.indexOf(each.oldText, at + 1) >= 0) return undefined;
    spots.push({ at, oldText: each.oldText, newText: each.newText });
  }
  if (!spots.length) return undefined;
  spots.sort((a, b) => a.at - b.at);
  let out = "";
  let from = 0;
  for (const spot of spots) {
    if (spot.at < from) return undefined;
    out += before.slice(from, spot.at) + spot.newText;
    from = spot.at + spot.oldText.length;
  }
  return out + before.slice(from);
}

/** The brief: the files with what they hold, where detail goes, and how to find what is older. */
export async function brief(scope: Scope, use: Use): Promise<string> {
  const { child, writes } = use;
  const parts = [
    "## Memory",
    `What you remember across sessions: you.md about the person, for every agent, and your own memory in your agent's folder (${scope.own}), which no other agent reads. Plain files you change with your ordinary file tools. These are loaded at the start of each session; each has a cap, and a write over it is refused, so keep them short and true. A file that doesn't exist yet is created by writing it.`,
  ];
  for (const file of files(scope)) {
    const text = ((await readText(file.path)) ?? "").trim();
    parts.push(`### ${file.what} (${file.path}, ${text.length}/${file.cap})\n${text || "(empty)"}`);
  }
  let room = ADDITIONAL_CAP;
  for (const name of use.additional) {
    const path = resolve(scope.own, name);
    const kind = kindOf(scope, path);
    // Only the agent's own detail files: notes.md and tasks.md are loaded already, and nothing outside its memory is.
    if (!kind || "refused" in kind || kind.kind !== "detail") continue;
    const text = ((await readText(path)) ?? "").trim();
    if (!text || text.length > room) continue;
    room -= text.length;
    parts.push(`### ${name.replace(/\\/g, "/")}, loaded as your settings ask (${path}, ${text.length}/${kind.cap})\n${text}`);
  }
  const index = await details(scope);
  parts.push(
    `### Detail, read when needed (${scope.own})\n${index.length ? index.map((name) => `- ${name}`).join("\n") : "(none yet)"}`,
    [
      "### Where things go",
      "- How the person likes to work, their taste and preferences: you.md.",
      "- What you know about your work (setups, decisions, what is true and will matter): notes.md, rewritten as things change; detail in notes/<topic>.md.",
      '- Each unfinished thing: one line under "## Open" in tasks.md, with its full state in tasks/<name>.md. When it is done, its line moves to "## Done lately" as "YYYY-MM-DD: what was done or decided".',
      '- A lasting instruction ("always", "never", "from now on") is saved at once, where it belongs; a correction you only inferred, ask about once.',
      `- A procedure: a skill. When the person asks you to remember how to do something, or you follow the same steps a second time, write it as skills/<name>/SKILL.md (frontmatter with name: <name> and a description of what it does and when to use it, then the steps) in ${skillDir(scope)}. Fix a skill you used that turned out wrong. Skills load at your next session.`,
      "- Facts every agent working in a repository should know belong in that repository's AGENTS.md, not in your memory.",
      "- Never keep secrets. Don't copy what the project's own files already say: point to them.",
      "- Older detail lives in earlier sessions: pispark_find searches them, pispark_look reads one. Look there before asking the person something they may have settled.",
    ].join("\n"),
  );
  if (child)
    parts.push(
      writes
        ? "You were started by another session: you may keep your own memory up to date, but not you.md, which only the person's own sessions change."
        : "You were started by another session: read memory, but don't write it. Put what should be remembered in your answer.",
    );
  return parts.join("\n\n");
}

export default extension((pi, pispark) => {
  pi.registerFlag(NEW_SESSIONS, { type: "boolean", description: "Memory: on in new sessions" });
  pi.registerFlag(STARTED, { type: "string", description: "Memory: in sessions another one starts (Off, Read, Read and write)" });
  pi.registerFlag(ADDITIONAL, { type: "string", description: "Memory: more of the agent's own memory files to load, comma-separated" });
  /** In a session another one started: memory Off (the person may still turn it on, to read), Read, or Read and write. */
  const started = () => {
    const value = pi.getFlag(STARTED);
    return value === "Read" || value === "Read and write" ? value : "Off";
  };
  const additional = () =>
    String(pi.getFlag(ADDITIONAL) ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean);

  /** What PiSpark says of this session: its agent, and who started it. */
  const self = () => pispark.self.info();

  let scope: Scope | undefined;
  let child = false;
  /** Whether this session may change memory: the person's own sessions may; one another started, if its agent says so. */
  let writes = true;
  /** The brief as it was when the session began or last compacted: kept the same until then, so the prompt cache holds. */
  let frozen: string | undefined;
  /** What this run did: other work, writes to memory , the reminder, what the person said. */
  let run = { worked: false, kept: false, reminded: false, said: undefined as string | undefined };
  const pending = new Map<string, { file: string; before: string | undefined }>();

  /** PiSpark's data folder: as PiSpark says, else two above the session's own folder (`<home>/sessions/<id>`). */
  const homeOf = (ctx: ExtensionContext) => pispark.place.home || dirname(dirname(ctx.sessionManager.getSessionDir()));

  const scopeFor = async (ctx: ExtensionContext) => {
    if (scope) return scope;
    const { agent, startedBy } = self();
    child = startedBy !== undefined;
    scope = scopeOf(homeOf(ctx), agent ?? "default");
    return scope;
  };

  /** Switched off in this session by the person, from the status line: nothing is shown to the agent or saved. Kept with the session. */
  let off = false;
  const show = () =>
    pispark.ui.place("session.status", {
      key: "memory",
      component: new URL("./Status.svelte", import.meta.url),
      props: { off },
      calls: {
        toggle: () => {
          off = !off;
          pi.appendEntry(STATE, { off });
          show();
          return off;
        },
      },
    });

  // The skills this agent learned load like any other, for this agent only (again on reload).
  pi.on("resources_discover", async (_event, ctx) => {
    const { agent } = self();
    return { skillPaths: [skillDir(scopeOf(homeOf(ctx), agent ?? "default"))] };
  });

  pi.on("session_start", async (event, ctx) => {
    // Opening again, it keeps the brief it was given, until it compacts; a reload reads memory anew.
    frozen = event.reason === "reload" ? undefined : sectionSeen(ctx.sessionManager.getBranch(), "memory");
    let chosen: boolean | undefined;
    for (const entry of ctx.sessionManager.getBranch())
      if (entry.type === "custom" && entry.customType === STATE) chosen = (entry.data as { off?: unknown } | undefined)?.off === true;
    await scopeFor(ctx);
    // A session another one started follows its agent's setting for those; any other, its setting for new sessions.
    off = chosen ?? (child ? started() === "Off" : pi.getFlag(NEW_SESSIONS) === false);
    writes = !child || started() === "Read and write";
    show();
  });
  pi.on("session_compact", () => {
    // After a compaction the prompt is new anyway: memory is read again.
    frozen = undefined;
  });

  pi.on("before_agent_start", async (event, ctx) => {
    if (off) {
      run = { worked: false, kept: false, reminded: true, said: undefined };
      return;
    }
    const s = await scopeFor(ctx);
    if (!(event.messageType === "custom" && event.message.customType === REMINDER))
      run = {
        // Work a run did before it stopped to ask the person is still to be remembered.
        worked: run.worked && !run.reminded,
        kept: false,
        reminded: false,
        said: event.messageType === "user" ? event.prompt : undefined,
      };
    frozen ??= await brief(s, { child, writes, additional: additional() });
    event.systemPromptOptions.sections.memory = frozen;
  });

  // ---- Every write to memory is checked, and the version it replaces kept -----------------------

  pi.on("tool_call", async (event, ctx) => {
    const input = event.input as Record<string, unknown>;
    if ((event.toolName !== "write" && event.toolName !== "edit") || typeof input.path !== "string") {
      if (!QUIET.has(event.toolName)) run.worked = true;
      return undefined;
    }
    const s = await scopeFor(ctx);
    const file = resolve(ctx.cwd, input.path.replace(/^@/, ""));
    const kind = kindOf(s, file);
    if (!kind) {
      run.worked = true;
      return undefined;
    }
    if (off) return { block: true, reason: "Not saved. The person switched memory off in this session." };
    if ("refused" in kind) return { block: true, reason: `Not saved. ${kind.refused}` };
    if (!writes) return { block: true, reason: "Not saved. A session started by another one doesn't write memory: put it in your answer." };
    if (child && kind.kind === "you")
      return { block: true, reason: "Not saved. you.md is changed only in the person's own sessions: put it in your answer." };
    const before = await readText(file);
    const after = event.toolName === "write" ? (typeof input.content === "string" ? input.content : undefined) : edited(before, input);
    const reason = after === undefined ? undefined : check(kind.kind, kind.cap, after, kind.skill);
    if (reason) return { block: true, reason: `Not saved. ${reason}` };
    await keep(s, file, before);
    pending.set(event.toolCallId, { file, before });
    return undefined;
  });

  pi.on("tool_result", async (event, ctx) => {
    const change = pending.get(event.toolCallId);
    pending.delete(event.toolCallId);
    if (!change || event.isError) return undefined;
    const s = await scopeFor(ctx);
    const after = await readText(change.file);
    const kind = kindOf(s, change.file);
    // An edit that couldn't be checked beforehand is checked now, and put back if it broke the file.
    const reason = after !== undefined && kind && !("refused" in kind) ? check(kind.kind, kind.cap, after, kind.skill) : undefined;
    if (reason) {
      const { writeFile, rm } = await import("node:fs/promises");
      if (change.before === undefined) await rm(change.file, { force: true });
      else await writeFile(change.file, change.before);
      return { content: [{ type: "text" as const, text: `Not saved: the file was put back as it was. ${reason}` }], isError: true };
    }
    run.kept = true;
    return {
      content: [
        ...event.content,
        { type: "text" as const, text: `\n(Saved to memory: ${relative(s.home, change.file)}. Later sessions see it.)` },
      ],
    };
  });

  // ---- At the end of a run that changed something, one reminder ---------------------------------

  // Sent when the model's run ends, as a follow-up Pi answers in the same run. Not from an end-of-run
  // boundary (`agent_before_settle`): while any extension has one, Pi stops keeping the prompt cache
  // warm between messages.
  // A run a tool ended (a question put to the person) isn't finished: the reminder waits for the run that is.
  pi.on("agent_end", async (event, ctx) => {
    const last = event.messages.findLast((message) => message.role === "assistant");
    if (off || run.reminded || !run.worked || !last || ["aborted", "error", "toolUse"].includes(last.stopReason)) return;
    const s = await scopeFor(ctx);
    if (child) return;
    run.reminded = true;
    // A rule kept in memory only helps if it is acted on: the run's work is checked against it before it ends.
    // The rules are in the session's brief; only lines added since it began are quoted.
    const rules = ((await readText(files(s)[0].path)) ?? "").trim();
    const added = rules
      .split("\n")
      .filter((line) => line.trim() && !frozen?.includes(line))
      .join("\n");
    const content = [
      "Before you finish:",
      rules
        ? `1. Check what you did against the person's rules and preferences (you.md, in Memory), and do now anything they call for that you haven't (for example committing, or how things should look).${added ? ` Added since this session began:\n${added}` : ""}`
        : "1. Check what you did against what the person asked for.",
      `2. Bring memory up to date${run.kept ? " if something changed since you last saved" : ""}: a task that started, changed or finished, or a note that is no longer true.`,
      "If nothing needs doing, end your turn without saying anything more.",
    ].join("\n");
    pi.sendMessage({ customType: REMINDER, content, display: false }, { deliverAs: "followUp" });
  });

  // ---- After a run: what the person said that holds beyond it is kept, whatever the agent did ----

  pi.on("agent_settled", (event, ctx) => {
    const said = run.said;
    const kept = run.kept;
    if (off || event.aborted || !ctx.model) return;
    void (async () => {
      try {
        const s = await scopeFor(ctx);
        // Only the person's own words hold rules: a session another one started was given its starter's.
        if (!child && said && said.trim().length >= 16) await capture(ctx, s, said);
        // What the run changed is put in order: a newer line wins over the line it makes untrue.
        if (kept) await tidy(ctx, s);
      } catch {
        // Nothing here may disturb the session; the agent's own saving still stands.
      }
    })();
  });
});

const TIDY = `You keep an agent's memory true. You get its notes (what it knows) and its task list. Fix only what is no longer true: when a newer line says something that makes an older one wrong (a count, a state, "not committed" after it was committed, an open task that a done line closes), correct or remove the older one. Merge lines that say the same thing. Never drop a fact that nothing contradicts, never invent one, keep the wording otherwise, and keep the task list's shape: "## Open" then "## Done lately", one line per item starting with "- ".

Reply with JSON only: {"notes": "…", "tasks": "…"} with each file's full new text, or {} when nothing needs fixing.`;

/** Puts the agent's notes and tasks in order after a run changed them, on the session's model; kept only when each file still passes its checks. */
async function tidy(ctx: ExtensionContext, scope: Scope): Promise<void> {
  const all = files(scope);
  const notes = all.find((f) => f.key === "notes")!;
  const tasks = all.find((f) => f.key === "tasks")!;
  const before = { notes: (await readText(notes.path)) ?? "", tasks: (await readText(tasks.path)) ?? "" };
  if (!before.notes.trim() && !before.tasks.trim()) return;
  const response = await ctx.modelRegistry.complete(ctx.model!, {
    systemPrompt: TIDY,
    messages: [
      {
        role: "user",
        content: [{ type: "text", text: `notes.md:\n${before.notes}\n\ntasks.md:\n${before.tasks}` }],
        timestamp: Date.now(),
      },
    ],
  });
  const text = response.content
    .filter((c): c is { type: "text"; text: string } => c.type === "text")
    .map((c) => c.text)
    .join("");
  const found = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) as { notes?: unknown; tasks?: unknown };
  const { mkdir, writeFile } = await import("node:fs/promises");
  for (const [file, kind, next] of [
    [notes, "notes", found.notes],
    [tasks, "tasks", found.tasks],
  ] as const) {
    if (typeof next !== "string" || !next.trim()) continue;
    const old = kind === "notes" ? before.notes : before.tasks;
    const fresh = `${next.trimEnd()}\n`;
    if (fresh === old || check(kind, file.cap, fresh)) continue;
    // A tidy that would shrink a file by more than half is more likely a loss than a fix.
    if (fresh.length < old.length / 2) continue;
    await keep(scope, file.path, old || undefined);
    await mkdir(scope.own, { recursive: true });
    await writeFile(file.path, fresh);
  }
}

const CAPTURE = `You keep a person's lasting instructions for their AI agents. You get what memory already holds and one new message from the person. Find only what should hold beyond the task at hand: a rule ("never push without asking"), a preference or taste ("quiet UI, small buttons"), a way of working ("small commits, plain English messages"), or a correction of how the agent works. Ignore requests for this task, questions, and facts about progress.

Each item goes to "you" when it is about how the person likes things done anywhere, or to "agent" when it is a fact about this agent's work (a setup, a decision, how something is done here). Leave out what memory already says, even in other words. Write each item as one short line in plain words.

Reply with JSON only: {"you": ["…"], "agent": ["…"]}. Both lists are usually empty.`;

/** Keeps what holds beyond this run from the person's own words, on the session's model, appended to you.md or notes.md within their caps. */
async function capture(ctx: ExtensionContext, scope: Scope, said: string): Promise<void> {
  const [you, notes] = files(scope).filter((f) => f.key === "you" || f.key === "notes");
  const held = `you.md:\n${(await readText(you!.path)) ?? ""}\n\nnotes.md:\n${(await readText(notes!.path)) ?? ""}`;
  const response = await ctx.modelRegistry.complete(ctx.model!, {
    systemPrompt: CAPTURE,
    messages: [
      {
        role: "user",
        content: [{ type: "text", text: `Memory now:\n${held}\n\nThe person's message:\n${said.slice(0, 4000)}` }],
        timestamp: Date.now(),
      },
    ],
  });
  const text = response.content
    .filter((c): c is { type: "text"; text: string } => c.type === "text")
    .map((c) => c.text)
    .join("");
  const found = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) as { you?: unknown; agent?: unknown };
  const lines = (value: unknown) =>
    Array.isArray(value)
      ? value.filter((v): v is string => typeof v === "string" && v.trim().length > 0).map((v) => v.trim().slice(0, 200))
      : [];
  for (const [file, add] of [
    [you!, lines(found.you)],
    [notes!, lines(found.agent)],
  ] as const) {
    if (!add.length) continue;
    const before = (await readText(file.path)) ?? "";
    const next = `${before.trimEnd()}${before.trim() ? "\n" : ""}${add.map((line) => `- ${line}`).join("\n")}\n`;
    // Over its cap, nothing is added here: the agent is told to make room when it next writes.
    if (next.length > file.cap) continue;
    await keep(scope, file.path, before || undefined);
    const { mkdir, writeFile } = await import("node:fs/promises");
    const { dirname } = await import("node:path");
    await mkdir(dirname(file.path), { recursive: true });
    await writeFile(file.path, next);
  }
}
