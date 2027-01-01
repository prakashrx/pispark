import { dirname, join } from "node:path";
import { Type, type TSchema } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { sectionSeen } from "../../contract/extension.js";
import { sessionTitle } from "../../contract/session-title.js";
import { toolOf, type Verb, type VerbName } from "../../contract/verbs.js";
import { focusOwnCompactions } from "../runtime/compaction.js";
import { registerExtensionTool } from "../runtime/extension-tool.js";
import { registerForwardTool } from "../runtime/forward-tool.js";
import type { OwnTools } from "../runtime/session-requests.js";
import { guardUnattendedSwitches } from "../runtime/switch-guard.js";
import { TITLE_TOOL } from "../runtime/session-title.js";

/** "2026-11-13 14:30 (UTC+01:00)": the server's local time, for the agent to schedule by. */
function localNow(now = new Date()): string {
  const pad = (n: number) => String(Math.abs(n)).padStart(2, "0");
  const offset = -now.getTimezoneOffset();
  const zone = `UTC${offset < 0 ? "-" : "+"}${pad(Math.trunc(offset / 60))}:${pad(offset % 60)}`;
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())} (${zone})`;
}

/**
 * PiSpark's own extension, made for every hosted session with that session's `tools` (none where
 * tools are only listed). Its title tool names the session with Pi's own `setSessionName`; the
 * session's name is the session title. Its other tools are the verbs (`contract/verbs.ts`): what a
 * session says about what it started, and how it reaches other sessions.
 */
export function pispark(tools?: OwnTools) {
  return (pi: ExtensionAPI): void => own(pi, tools);
}

function own(pi: ExtensionAPI, tools: OwnTools | undefined): void {
  registerExtensionTool(pi, tools);
  registerForwardTool(pi, tools);
  // PiSpark's data folder is two above the session's own folder (`<home>/sessions/<id>`).
  guardUnattendedSwitches(pi, (ctx) => dirname(dirname(ctx.sessionManager.getSessionDir())));
  focusOwnCompactions(pi);
  pi.registerTool({
    name: TITLE_TOOL,
    label: "Set session title",
    description:
      "Give this session a short, meaningful title when its purpose is clear. Update it only when the topic meaningfully changes.",
    parameters: Type.Object({ title: Type.String({ maxLength: 4096 }) }, { additionalProperties: false }),
    async execute(_id, parameters, signal) {
      if (signal?.aborted) throw new Error("Cancelled");
      const title = typeof parameters.title === "string" && parameters.title.length <= 4096 ? sessionTitle(parameters.title) : "";
      if (!title) throw new Error("The title must contain printable text");
      pi.setSessionName(title);
      return {
        content: [{ type: "text", text: "Session title updated." }],
        details: undefined,
      };
    },
  });
  // The verbs (`contract/verbs.ts`): each tool is a schema and one call.
  const say = (request: Verb, signal?: AbortSignal) =>
    tools ? tools.say(request, signal) : Promise.resolve({ ok: false, text: "Not available here.", details: undefined });
  const tool = (verb: VerbName, label: string, description: string, properties: Record<string, TSchema>) =>
    pi.registerTool({
      name: toolOf(verb),
      label,
      description,
      parameters: Type.Object(properties, { additionalProperties: false }),
      async execute(_id, parameters, signal) {
        if (signal?.aborted) throw new Error("Cancelled");
        const answer = await say({ verb, ...parameters } as Verb, signal);
        if (!answer.ok) throw new Error(answer.text);
        return { content: [{ type: "text", text: answer.text }], details: answer.details };
      },
    });
  const id = (what: string) =>
    Type.String({ maxLength: 64, description: `${what}, by its id, such as session-1 or process-2 (pispark_look lists them).` });
  const target = (what: string) =>
    Type.String({
      maxLength: 200,
      description: `${what}: something this session started, by its id such as session-1 or process-2 (pispark_look lists them), or any other session by its link (/#/s/<id>, as pispark_find gives).`,
    });
  const pattern = (description: string) => Type.String({ maxLength: 200, description });

  tool(
    "start_session",
    "Start a session",
    "Hand work to another PiSpark session, which runs on its own while this one carries on. It sees only the brief. It answers once, when it is done, and its answer arrives here as a message. It is then put away, unless you keep it. Set it up as a person sets up a new session: a folder, an agent and a model.",
    {
      brief: Type.String({
        maxLength: 65536,
        description: "Its first message, complete on its own: the outcome, the limits, and what done means.",
      }),
      title: Type.Optional(Type.String({ maxLength: 200, description: "A short title for it; named from the brief when left out." })),
      agent: Type.Optional(
        Type.Union([Type.String({ maxLength: 64 }), Type.Object({}, { additionalProperties: true })], {
          description:
            "An agent id, or an agent definition made for this session, in the shape of an agent.json (base, on, off, resources, settings): it names agents, skills, extensions and prompts that exist, and holds no code. The Default agent when left out.",
        }),
      ),
      folder: Type.Optional(
        Type.String({
          maxLength: 4096,
          description: "Where it works, absolute or relative to this session's folder; this session's folder when left out.",
        }),
      ),
      model: Type.Optional(Type.String({ maxLength: 400, description: "As provider/id; its agent's own model when left out." })),
      keep: Type.Optional(
        Type.Boolean({
          description:
            "true keeps it after its answer, so pispark_send can tell it more later with all it knows; pispark_stop then puts it away. Left out, it is put away once it is done.",
        }),
      ),
    },
  );
  tool(
    "new_session",
    "Start a conversation for the person",
    "Start a conversation of the person's own: a new session listed with theirs, which runs brief as its first message at once and then carries on with them, not with you. It never answers here. PiSpark asks the person first, showing the agent, folder and first message. Use it to hand them a ready-made chat (an agent to try, a fix to talk through); for work whose result you need back, use pispark_start_session.",
    {
      brief: Type.String({ maxLength: 65536, description: "Its first message, written as the person's request and complete on its own." }),
      title: Type.Optional(Type.String({ maxLength: 200, description: "A short title for it; named from the brief when left out." })),
      agent: Type.Optional(Type.String({ maxLength: 64, description: "An agent id; the Default agent when left out." })),
      folder: Type.Optional(
        Type.String({
          maxLength: 4096,
          description:
            "Where it works, absolute or relative to this session's folder. Left out, it starts where New session would (the person's newest folder); give one when the work belongs somewhere.",
        }),
      ),
      model: Type.Optional(Type.String({ maxLength: 400, description: "As provider/id; its agent's own model when left out." })),
    },
  );
  tool(
    "start_process",
    "Run in the background",
    "Run a command in the background on this host (a dev server, a build, a test suite). PiSpark owns it, so it keeps running while this session is idle. Returns at once with its id and first output. When it ends this session is told once, with its exit code and last output.",
    {
      command: Type.String({ maxLength: 8192, description: "The shell command." }),
      title: Type.Optional(Type.String({ maxLength: 120, description: "A short name." })),
      folder: Type.Optional(Type.String({ maxLength: 4096, description: "Where to run it; this session's folder when left out." })),
      stop_after_seconds: Type.Optional(
        Type.Number({
          minimum: 1,
          maximum: 604800,
          description: "Stop it after this long. Without it, it runs until it ends or is stopped.",
        }),
      ),
      raise_on: Type.Optional(
        pattern(
          "A regular expression, e.g. 'error|failed': this session is woken when a line of its output matches, at most once a minute.",
        ),
      ),
    },
  );
  tool(
    "schedule",
    "Schedule",
    "Schedule a prompt to be sent later, as if the person typed it: once (in_minutes or at) or repeating (cron). PiSpark asks the person before adding it.",
    {
      prompt: Type.String({ maxLength: 8192, description: "What to send at that time, written as the person's request." }),
      cron: Type.Optional(
        Type.String({
          maxLength: 100,
          description: "Repeating: minute hour day-of-month month day-of-week, in the server's local time, e.g. '0 9 * * 1-5'.",
        }),
      ),
      in_minutes: Type.Optional(Type.Integer({ minimum: 1, maximum: 525600, description: "Once, this many minutes from now." })),
      at: Type.Optional(Type.String({ maxLength: 40, description: "Once, at this local date and time, e.g. '2026-11-14T09:00'." })),
      run: Type.Optional(
        Type.Union([Type.Literal("here"), Type.Literal("new")], {
          description:
            "'here' sends each run to this session (default); 'new' starts each run as a new session under this one: better for a check that doesn't need this conversation, as each run here reads all of it again.",
        }),
      ),
    },
  );
  tool(
    "send",
    "Send",
    "Tell something this session started. A session takes text: working, it reads the text at its next pause; waiting for your answer to what it raised, or kept and at rest, it is asked anew and answers again. A process takes raise_on. Given another session's link, it sends that session the text as a message from this one, which it reads when it is free; the person is asked once for each such session, and nothing comes back unless it sends back.",
    {
      id: target("What to tell"),
      text: Type.Optional(Type.String({ maxLength: 65536, description: "For a session: the message." })),
      raise_on: Type.Optional(pattern("For a process: a new regular expression to raise on, or '' to stop raising.")),
      when: Type.Optional(
        Type.Union([Type.Literal("now"), Type.Literal("after")], {
          description: "For a working session: 'now' (default) at its next pause; 'after' once it has finished what it is doing.",
        }),
      ),
    },
  );
  tool(
    "wait",
    "Wait",
    "Wait for sessions and processes this session started, and get their answers together, rather than ending your turn or checking on them. It ends early if one of them raises something or a message arrives for you. Answers returned here are not sent again, and what is still open when the wait ends stays open. Use it only when you need the answers in this turn; otherwise end your turn and each arrives as a message. A process that runs until stopped (a dev server, a watcher) never ends: wait for it with until, not for its end.",
    {
      ids: Type.Optional(
        Type.Array(Type.String({ maxLength: 64 }), {
          minItems: 1,
          maxItems: 50,
          description: "What to wait for, such as ['session-1', 'process-2']; everything still open when left out.",
        }),
      ),
      for: Type.Optional(
        Type.Union([Type.Literal("all"), Type.Literal("any")], {
          description: "'all' (default) waits for every one; 'any' returns when the first is in.",
        }),
      ),
      until: Type.Optional(pattern("A regular expression: return when a process's output shows it, e.g. 'ready|listening'.")),
      seconds: Type.Optional(
        Type.Number({
          minimum: 1,
          maximum: 604800,
          description:
            "Give up after this long. Without it a wait on a process gives up after 10 minutes, and a wait on sessions only has no limit.",
        }),
      ),
    },
  );
  tool(
    "look",
    "Look",
    "See what this session started, without disturbing it. Without id: every session, process and schedule, with its id and state. With id: a session's state, last note and what it last said; a process's unread output; a schedule's runs. Given another session's link: how it began and what it last said, or with find, the passages that mention those words.",
    {
      id: Type.Optional(target("One thing to look at")),
      find: Type.Optional(
        Type.String({
          maxLength: 200,
          pattern: "^[^\\r\\n]+$",
          description:
            "For a process: literal text to search for in its output, case-insensitive. For another session: words to find in what was said there.",
        }),
      ),
    },
  );
  tool(
    "find",
    "Find sessions",
    "Find earlier sessions by what was said in them: what was decided, tried or asked before. Searches the sessions in this session's folder (a repository and its worktrees count as one) and gives each match's title, link and a passage. folder searches another folder's sessions; the person is asked once for each. Read one with pispark_look and its link.",
    {
      query: Type.String({ maxLength: 200, description: "A few words to look for, such as 'release version step'." }),
      folder: Type.Optional(
        Type.String({ maxLength: 4096, description: "Another folder whose sessions to search, absolute or relative to this session's." }),
      ),
      agent: Type.Optional(Type.String({ maxLength: 64, description: "Only sessions of this agent, by its id." })),
    },
  );
  tool(
    "stop",
    "Stop",
    "Stop something this session started: a session and what it started, a process, or a schedule (which is removed). A session you kept that is at rest is put away.",
    {
      id: id("What to stop"),
    },
  );
  tool(
    "raise",
    "Raise",
    "Say you need a decision from whoever asked for this work. It does not end your turn, and the answer arrives as a message. Use it only when the answer changes what you do next.",
    { text: Type.String({ maxLength: 65536, description: "What you need, complete on its own, with what you recommend." }) },
  );
  tool(
    "note",
    "Note",
    "Leave a line for whoever asked for this work, such as progress worth knowing. It never interrupts anyone, and nothing comes back.",
    {
      text: Type.String({ maxLength: 65536, description: "The line." }),
    },
  );
  tool(
    "self",
    "This session",
    "The calling session itself. inspect: its loaded resources, tools, extensions and recent errors. reload: restart it with its agent's current setup after you change that agent; it happens when this turn ends and you get the outcome as a new message.",
    { action: Type.Union([Type.Literal("inspect"), Type.Literal("reload")]) },
  );

  /** What PiSpark knows of this session that its agent is told: who started it, if a session did, and its own agent and model. */
  const self = async (): Promise<{ startedBy?: string; agent?: string; model?: string }> => {
    try {
      return JSON.parse((await say({ verb: "self", action: "inspect" })).text) as { startedBy?: string; agent?: string; model?: string };
    } catch {
      return {};
    }
  };
  // The project's context files (AGENTS.md) stay as the session last saw them until it compacts,
  // also when it opens again after they changed (often by the agent itself); a reload reads them anew.
  let projectContext: string | undefined;
  pi.on("session_start", (event, ctx) => {
    projectContext = event.reason === "reload" ? undefined : sectionSeen(ctx.sessionManager.getBranch(), "project_context");
  });
  pi.on("session_compact", () => (projectContext = undefined));
  pi.on("before_agent_start", async (event, ctx) => {
    const active = pi.getActiveTools();
    const has = (verb: VerbName) => active.includes(toolOf(verb));
    const { startedBy: parent, agent, model } = await self();
    const guidance = [
      pisparkContext(ctx.sessionManager.getSessionDir()),
      active.includes(TITLE_TOOL)
        ? "PiSpark hosts this session. In your first reply, once its purpose is clear, call pispark_set_title with a short title of a few words; change it only when the topic meaningfully changes."
        : "",
      active.includes("bash") || active.includes("powershell")
        ? "What a command prints stays in the conversation and is read again at every step, so print only what you need. In a long file, find the place with a search first, then read that part; read a whole file when you need all of it. Don't dump minified or generated files, logs or data: filter, count or cut them (long lines too, as with cut -c1-300)."
        : "",
      has("schedule")
        ? "When the person asks to do something later or repeatedly in this session, use pispark_schedule; PiSpark asks them to confirm."
        : "",
      has("start_session")
        ? `For work that can run on its own (research, a long job, one of several parallel parts), hand it to another session with pispark_start_session and carry on. Each session answers once, when it is done, and is then put away; start it with keep: true if you will tell it more after its answer. To use the answers in this turn, call pispark_wait (all of them, or the first with for 'any'); otherwise end your turn and each answer arrives here as a message. What this session starts gets a short id such as session-1 or process-2: pispark_look shows them, pispark_send tells one something, pispark_stop stops one.${
            agent
              ? ` A session you start uses the Default agent and that agent's model unless you say otherwise; this session's agent is "${agent}"${model ? ` and its model is "${model}"` : ""}, to pass when it should work as you do.`
              : ""
          }`
        : "",
      has("find")
        ? "Earlier sessions keep what was said, tried and decided: pispark_find searches them by words, and pispark_look reads one by its link (/#/s/<id>). Look there before asking the person something they may have settled already."
        : "",
      has("start_process")
        ? "For commands that run long or never end on their own (dev servers, watchers, long builds or test runs), use pispark_start_process instead of bash. When one ends this session is told once, so don't check on it repeatedly: pispark_wait blocks until it ends or its output shows something (until), and pispark_look is for a deliberate look at its output."
        : "",
      // What every session started by another one is told: who asked, how it talks, and its limit.
      parent !== undefined
        ? `The session "${parent}" started this one and gave it its first message. What you say when you finish is your answer to it: it is sent once, when you are done and nothing you started is still running, so stop processes you no longer need. Use pispark_note for progress worth a line, and pispark_raise only when you need a decision from it before you can go on. You cannot start sessions.`
        : has("raise")
          ? "pispark_note and pispark_raise speak to the person: a note leaves them a line, a raise says this session needs them. Use them to pass on what a session you started raised and you cannot decide, not for ordinary replies."
          : "",
    ].filter(Boolean);
    event.systemPromptOptions.appendSystemPrompt = [event.systemPromptOptions.appendSystemPrompt, ...guidance].filter(Boolean).join("\n\n");
    const sections = event.systemPromptOptions.sections;
    // The time has a section of its own: when it changes, only that line is sent again.
    if (has("schedule")) sections.time = `The server's local time now is ${localNow()}.`;
    if (projectContext !== undefined) sections.project_context = projectContext;
  });
}

/**
 * What every PiSpark session is told, whatever its agent: where it runs and how it is seen, where
 * files for the person go, and which built-in skills say more. Short on purpose: the skills carry
 * the detail, and Pi loads them only when they are needed.
 */
function pisparkContext(sessionFolder: string): string {
  return [
    "This Pi session runs in PiSpark, not a terminal. The person may be on a phone or desktop in the same workspace, and not on the computer you run on: link a PiSpark page relatively (/#/app/<id>, /#/s/<session>), and don't expect them to open this computer's localhost. PiSpark displays GitHub Markdown (tables, task lists, footnotes, highlighted code, math in $…$ or $$…$$, Mermaid diagrams in ```mermaid blocks), inline images, file previews and rich tool results. Pi extensions can customize rendering and add views and controls.",
    `Files you make for the person to keep or open (documents, images, PDFs, audio, data exports) go in this session's files folder, in folders there if you like: ${join(sessionFolder, "files")}. Name one in a reply as files/<path>: a link opens it, an embed (![…](files/<path>)) shows it in place. Project changes stay in the project; session-only Pi extension drafts belong in ${join(sessionFolder, "extension-drafts")}, outside the project and outside auto-loaded agent resources. Use pispark_extension apply for authorized session-only drafts.`,
    "Own the requested outcome within the user's authorization. Resolve routine failures and verify the result without asking the user to supervise retries. Pause for a genuine blocker, a consequential decision, or expanded authorization. Report verified outcomes and remaining decisions, not a running account of recoverable errors.",
    "Delegate only when it helps and the user has not asked to work directly with you. Give the worker the relevant decisions, constraints, and acceptance criteria, and independently check its result; responsibility stays with you.",
    `PiSpark's data folder is ${dirname(dirname(sessionFolder))}. Read the pispark skill for workspace settings, files, sessions and agents, or pispark-extensions before planning or writing an extension.`,
  ].join(" ");
}
