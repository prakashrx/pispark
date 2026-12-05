import { homedir } from "node:os";
import { join, relative, resolve } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { check, details, files, keep, kindOf, readText, scopeOf, type Scope } from "./store.js";

/**
 * memory: what an agent remembers across sessions, kept by PiSpark outside every project.
 *
 * A few small files are put in front of the agent at the start of each session: about the person,
 * about its own way of working, and how this place stands with its open items. Each has a cap, so
 * what is always loaded stays small; a write over a cap is refused with what to do instead. Detail
 * goes in files read only when needed, and anything older is in the sessions themselves, which the
 * agent searches with PiSpark's `pispark_find` and reads with `pispark_look`. See README.md.
 */

/** Tools that change nothing worth remembering. */
const QUIET = new Set(["read", "grep", "find", "ls", "tool_search", "pispark_set_title", "pispark_find", "pispark_look"]);
const REMINDER = "memory-reminder";
/** Words that mark a lasting instruction. Kept narrow: a false match costs the person a needless extra turn. */
const LASTING = /\b(from now on|always|never|next time|every time|in future|going forward|remember (to|that)|i told you)\b/i;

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
export async function brief(scope: Scope, child: boolean): Promise<string> {
  const parts = [
    "## Memory",
    `What you remember across sessions. PiSpark keeps it outside the project, in ${scope.root}, as plain files you change with your ordinary file tools. These are loaded at the start of each session; each has a cap, and a write over it is refused, so keep them short and true.`,
  ];
  for (const file of files(scope)) {
    const text = ((await readText(file.path)) ?? "").trim();
    parts.push(`### ${file.what} (${file.path}, ${text.length}/${file.cap})\n${text || "(empty)"}`);
  }
  const index = await details(scope);
  parts.push(
    `### Detail, read when needed (${scope.placeDir})\n${index.length ? index.map((name) => `- ${name}`).join("\n") : "(none yet)"}`,
    [
      "### Where things go",
      "- How the person likes to work, their taste and preferences: you.md.",
      "- A lesson about doing your work well, true in any place: your agent file.",
      "- How this place is now (its setup, what is true and will matter): notes.md, rewritten as things change; detail in notes/<topic>.md.",
      '- Each unfinished thing: one line under "## Open" in tasks.md, with its full state in tasks/<name>.md. When it is done, its line moves to "## Done lately" as "YYYY-MM-DD: what was done or decided".',
      '- A lasting instruction ("always", "never", "from now on") is saved at once, where it belongs; a correction you only inferred, ask about once.',
      "- Never keep secrets. Don't copy what the project's own files already say: point to them.",
      "- Older detail lives in earlier sessions: pispark_find searches them, pispark_look reads one. Look there before asking the person something they may have settled.",
    ].join("\n"),
  );
  if (child)
    parts.push("You were started by another session: read memory, but don't write it. Put what should be remembered in your answer.");
  return parts.join("\n\n");
}

interface Self {
  agent?: string;
  startedBy?: string;
}

export default function memory(pi: ExtensionAPI) {
  let home: string | undefined;
  pi.events.emit("pispark:api", (api: { place?: { home?: string } }) => (home = api.place?.home || undefined));

  /** What PiSpark says of this session: its agent, and who started it. */
  const self = () =>
    new Promise<Self>((done) => {
      const message = {
        request: { verb: "self", action: "inspect" },
        reply: (answer: { ok: boolean; text: string }) => {
          try {
            done(answer.ok ? (JSON.parse(answer.text) as Self) : {});
          } catch {
            done({});
          }
        },
        taken: false,
      };
      pi.events.emit("pispark:verb", message);
      if (!message.taken) done({});
    });

  let scope: Scope | undefined;
  let child = false;
  /** The brief as it was when the session began: kept the same all session, so the prompt cache holds. */
  let frozen: string | undefined;
  let run = { worked: false, kept: false, reminded: false, said: undefined as string | undefined };
  const pending = new Map<string, { file: string; before: string | undefined }>();

  const scopeFor = async (ctx: ExtensionContext) => {
    if (scope) return scope;
    const { agent, startedBy } = await self();
    child = startedBy !== undefined;
    scope = scopeOf(home ?? join(homedir(), ".pispark"), agent ?? "default", ctx.cwd);
    return scope;
  };

  pi.on("session_start", () => {
    frozen = undefined;
  });
  pi.on("session_compact", () => {
    // After a compaction the prompt is new anyway: memory is read again.
    frozen = undefined;
  });

  pi.on("before_agent_start", async (event, ctx) => {
    const s = await scopeFor(ctx);
    if (!(event.messageType === "custom" && event.message.customType === REMINDER))
      run = { worked: false, kept: false, reminded: false, said: event.messageType === "user" ? event.prompt : undefined };
    frozen ??= await brief(s, child);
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
    if ("refused" in kind) return { block: true, reason: `Not saved. ${kind.refused}` };
    if (child) return { block: true, reason: "Not saved. A session started by another one doesn't write memory: put it in your answer." };
    const before = await readText(file);
    const after = event.toolName === "write" ? (typeof input.content === "string" ? input.content : undefined) : edited(before, input);
    const reason = after === undefined ? undefined : check(kind.kind, kind.cap, after);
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
    const reason = after !== undefined && kind && !("refused" in kind) ? check(kind.kind, kind.cap, after) : undefined;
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
        { type: "text" as const, text: `\n(Saved to memory: ${relative(s.root, change.file)}. Later sessions see it.)` },
      ],
    };
  });

  // ---- At the end of a run that changed something, one reminder ---------------------------------

  pi.on("agent_before_settle", async (event, ctx) => {
    if (event.outcome !== "completed" || run.reminded || run.kept) return undefined;
    if (!(run.worked || (run.said && LASTING.test(run.said)))) return undefined;
    await scopeFor(ctx);
    if (child) return undefined;
    run.reminded = true;
    return {
      entries: [
        ...event.entries,
        {
          type: "custom_message" as const,
          customType: REMINDER,
          content:
            "Before you finish, bring memory up to date for this run: a task that started, changed or finished; a note about this place that is no longer true; a lasting instruction or a lesson worth keeping. Keep each file short. If nothing needs changing, write nothing and end your turn without saying anything more.",
          display: false,
        },
      ],
      continue: true,
    };
  });
}
