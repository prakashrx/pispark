import { ExtensionChoices } from "./extension-choices.js";
import type { ModelKinds } from "./model-kinds.js";
import { homedir, hostname } from "node:os";
import { DependencyPreparationError } from "./extension-dependencies.js";
import { mcpCredentials } from "./pi-boundary.js";
import type { McpHome } from "./mcp.js";
import type { Forwarding } from "../remote/remote-access.js";
import { THINKING_LEVELS, type ThinkingLevel } from "../../contract/agent-protocol.js";
import { sessionTitle } from "../../contract/session-title.js";
import { randomUUID } from "node:crypto";
import type { Readable } from "node:stream";
import { constants, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { copyFile, readdir, rm, stat } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import type { Provider } from "@earendil-works/pi-ai";
import type { Line } from "../../contract/extension.js";
import type { AppData, CompactKeep, HostSettings, ItemsPage, LiveDoc, PartPage, SessionDoc, SessionFile } from "../../contract/protocol.js";
import type { AgentSummary, AgentTarget, ExtensionSettingValue, SessionAgent } from "../../contract/agent-protocol.js";
import type { AppAnswer } from "../../contract/app.js";
import { providerErrorMessages, type ModelChoice } from "../../contract/provider-protocol.js";
import { ProviderError } from "./provider-errors.js";
import { silentLogger, type SafeLogger } from "../logger.js";
import { homePaths, type HomePaths } from "../home.js";
import { AppLogs } from "../app-logs.js";
import type { LogEntry } from "../../contract/log.js";
import { isInside } from "../files.js";
import { AgentStore } from "../agents/store.js";
import { foldDrafts, type Fold } from "../agents/fold-drafts.js";
import { bindingOf, choiceExtension, listAgents, resolveSetup, type Setup } from "../agents/resolve.js";
import { DEFAULT_AGENT, validAgentId } from "../agents/format.js";
import type { Json } from "../../contract/stream-ops.js";
import { Session, validateText, type SessionHost, type RunHandle, type SessionSummary } from "./session.js";
import type { RuntimeConfiguration } from "./configuration.js";
import { deadline, RuntimeError, runtimeError, type RuntimeErrorCode } from "./errors.js";
import { readSettings, validSettings, writeSettings } from "./host-settings.js";
import type { LiveView } from "./live-view.js";
import type { SessionChange } from "./observation.js";
import type { ProviderSettings } from "./provider-settings.js";
import { validChoice } from "./provider-storage.js";
import { RunSlots } from "./run-slots.js";
import { looked, SessionStorage, validateEntryId, validateId, type SessionMetadata } from "./storage.js";
import {
  attachmentPath,
  filesFolder,
  forkAttachmentTags,
  placeAttachments,
  saveAttachment,
  sentAttachmentNames,
  uploadedNames,
  filesIn,
} from "./attachments.js";
import { Schedules } from "./schedules.js";
import { ToolDiscovery } from "./tool-discovery.js";
import { Wakes } from "./wakes.js";
import { reloads, SetupChanges, type Waiting } from "./setup-changes.js";
import type { Routine, RoutineList, ScheduleInput, ScheduleList } from "../../contract/schedule-protocol.js";
import { switchName } from "../../contract/agent-protocol.js";
import { Routines } from "./routines.js";
import { Processes } from "./processes.js";
import type { ProcessInfo, ProcessList, ProcessOutput } from "../../contract/process-protocol.js";
import type { RunningWork } from "../../contract/host-protocol.js";
import { targetOf, type NewSession, type Origin, type SessionAccess } from "./session-access.js";
import { Children } from "./children.js";
import { Handles } from "./handles.js";
import { Arrivals } from "./arrivals.js";
import { Reach } from "./reach.js";
import { scheduleKind, Started } from "./started.js";
import { Holds } from "./holds.js";
import { Runs } from "./runs.js";
import { KeyStore } from "./keys.js";
import { Secrets } from "../secrets/secrets.js";
import { SessionProcesses } from "./session-processes.js";

/**
 * The sessions this host holds, independent of clients: which are loaded, how many may run at once,
 * and when idle ones unload. Each loaded session is a `Session`, which owns its Pi session and lifecycle.
 * No HTTP, browser lifetime, terminal configuration or replay of interrupted tools.
 */

/** How many files of an app's own folder are counted for its size. */
const APP_DATA_FILES = 5000;
/** How long an app is waited for when an extension asks how it stands. */
const APP_CHECK_MS = 30_000;
/** Whether a path is this folder, as the file system has it. */
/** A session in the middle of a turn: waiting for a slot, running, or stopping it. */
function atWork(session?: Session): boolean {
  return !!session && ["queued", "running", "cancelling", "stopping"].includes(session.status);
}

function sameFolder(folder: string): (other: string) => boolean {
  const real = (path: string) => {
    let found = path;
    try {
      found = realpathSync.native(path);
    } catch {
      /* Gone: compared as written. */
    }
    return process.platform === "win32" ? found.toLowerCase() : found;
  };
  const wanted = real(folder);
  return (other) => real(other) === wanted;
}

export class SessionRuntime {
  readonly agents: AgentStore;
  private readonly tools: ToolDiscovery;
  private readonly storage: SessionStorage;
  private readonly live = new Map<string, Session>();
  private readonly host: SessionHost;
  private accepting = true;
  private readonly unwatchAgents: () => void;
  /** Loaded sessions above which idle ones unload early; never a refusal. */
  private readonly maxLive: number;
  private readonly idleUnload: number;
  private readonly sweeper: ReturnType<typeof setInterval>;
  /** Sessions whose agent works now, and the ones waiting for a turn. */
  private readonly slots: RunSlots;
  private readonly settingsPath: string;
  private readonly timeout: number;
  /**
   * What a session says of its agent (name, home view) and which sessions have their own layer. A
   * loaded session's document is read on every streaming update, so these are read from disk once and
   * again only after an agent change.
   */
  private known?: Map<string, AgentSummary>;
  private readonly touchedListeners = new Set<() => void>();
  /** Called whenever a loaded session changes (often; keep it cheap). Returns the unsubscribe. */
  onTouched(listener: () => void): () => void {
    this.touchedListeners.add(listener);
    return () => this.touchedListeners.delete(listener);
  }
  private readonly appsDir: string;
  private readonly agentsDir: string;
  /** Each agent's log (`contract/log.ts`). */
  private readonly appLogs: AppLogs;
  private readonly keyStore: KeyStore;
  /** Every secret, from every provider; values are read only on the server. */
  readonly secrets: Secrets;
  /** Models of the kinds Pi has none of, from the providers the person is connected to. */
  readonly models?: ModelKinds;
  private readonly extensionChoices: ExtensionChoices;
  private readonly layered = new Map<string, boolean>();
  /** Delivery of every wake (whatever asks a session to work besides the person), and Pause all. */
  private readonly wakes: Wakes;
  /** The clock: every session's schedules, delivered as wakes. */
  private readonly schedules: Schedules;
  /** The routines agents offer, each run a new session of the agent. */
  private readonly routines: Routines;
  /** Commands sessions run in the background, owned here so they outlive an idle session. */
  private readonly processes: Processes;
  private unattendedPaused: boolean;
  /** The person's name for this PiSpark; the computer's when absent. */
  private name?: string;
  private ticker?: ReturnType<typeof setInterval>;
  private checking?: Promise<void>;
  /** Sessions started by other sessions. */
  private readonly children: Children;
  private readonly handles: Handles;
  private readonly arrivals = new Arrivals();
  private readonly started: Started;
  /** Sessions reaching sessions they did not start. */
  private readonly reach: Reach;
  /** Extensions keeping their sessions loaded. */
  private readonly holds: Holds;
  /** Runs of schedules and routines, each in a new session. */
  private readonly runs: Runs;
  /** Background processes as sessions and clients see them. */
  private readonly sessionProcesses: SessionProcesses;

  constructor(
    private readonly configuration: RuntimeConfiguration,
    private readonly providers?: ProviderSettings,
    logger: SafeLogger = silentLogger,
  ) {
    const paths = homePaths(configuration.home);
    this.models = providers?.kinds;
    this.tools = new ToolDiscovery(configuration.home, this.models);
    this.extensionChoices = new ExtensionChoices(configuration.home, this.models);
    this.maxLive = configuration.maxLiveSessions ?? 32;
    this.idleUnload = configuration.idleUnloadMs ?? 60 * 60_000;
    this.settingsPath = paths.settings;
    this.appsDir = paths.apps;
    this.agentsDir = paths.agents;
    this.appLogs = new AppLogs(join(paths.logs, "apps"));
    const stored = readSettings(this.settingsPath);
    this.slots = new RunSlots(configuration.maxRunning ?? stored.maxRunning);
    this.unattendedPaused = stored.unattendedPaused;
    this.name = stored.name;
    this.timeout = configuration.operationTimeoutMs ?? 10_000;
    if (![this.maxLive, this.timeout].every((value) => Number.isSafeInteger(value) && value > 0)) throw new RuntimeError("configuration");
    this.storage = new SessionStorage(paths.sessions, logger);
    this.foldSessions(foldDrafts(paths), paths);
    this.agents = new AgentStore(
      paths.agents,
      paths.sessions,
      (sessionId) => this.storage.read(sessionId).agent,
      logger,
      configuration.bundledResources,
    );
    this.keyStore = new KeyStore(paths.keys);
    this.secrets = new Secrets(paths.secrets);
    const unwatch = [
      this.agents.onChange(() => {
        this.known = undefined;
        this.layered.clear();
        this.checkSetups();
        this.holds.grantAllowed(this.live.values());
        // Whoever lists the agents hears of it.
        for (const listener of this.touchedListeners) listener();
      }),
      // A removed agent's keys go with it.
      this.agents.onRemove((id) => this.keyStore.remove(id)),
    ];
    this.unwatchAgents = () => unwatch.forEach((each) => each());
    const access: SessionAccess = {
      storage: this.storage,
      agents: this.agents,
      logger,
      accepting: () => this.accepting,
      admit: () => this.admit(),
      now: () => configuration.now?.() ?? Date.now(),
      live: (id) => this.live.get(id),
      get: (id) => this.get(id),
      ensure: (id) => this.ensure(id),
      stop: (id) => this.stop(id),
      cancel: (id) => this.get(id).cancel("parent-request"),
      archive: (id) => this.archive(id),
      create: (request, origin) => this.createSession(request, origin),
      folderFor: (agent, folder, origin) => this.folderFor(agent, folder, origin),
      deliver: (id, wake) => this.wakes.deliver(id, wake),
      take: (id, which) => this.wakes.take(id, which),
      waiting: (id, sourceId) => this.wakes.waiting(id, sourceId),
      arrival: (id, signal) => this.arrivals.next(id, signal),
      drain: () => void this.wakes.drain(),
      pending: (id) => this.wakes.owed(id) || this.processes.runningIn(id) > 0,
      waitingFor: (id) => {
        const running = this.processes.list(id).filter((p) => p.state === "running");
        if (running.length) return running.length === 1 ? `for ${running[0]!.title ?? "a process"}` : `for ${running.length} processes`;
        return this.wakes.owed(id) ? "for a message" : undefined;
      },
      stopProcesses: (id) => this.processes.stopSession(id),
    };
    this.handles = new Handles((id) => this.storage.directory(id));
    this.children = new Children(access, this.handles);
    this.reach = new Reach(access);
    this.holds = new Holds(access, () => this.unattendedPaused);
    this.runs = new Runs(access);
    this.sweeper = setInterval(() => this.sweep(), Math.min(60_000, Math.max(1000, this.idleUnload / 4)));
    this.sweeper.unref();
    this.host = {
      storage: this.storage,
      slots: this.slots,
      logger,
      timeout: this.timeout,
      callTimeout: configuration.callTimeoutMs,
      points: configuration.points,
      accepting: () => this.accepting,
      holds: (session) => this.live.get(session.id) === session,
      setup: (metadata) => resolveSetup(this.agents, this.target(metadata)),
      secret: (name) => this.secrets.field(name),
      models: this.models,
      mcp: () => this.mcp(),
      keepSetting: (metadata, extension, name, value) => this.keepSetting(metadata, extension, name, value),
      model: (metadata, setup) => this.model(metadata, setup),
      readyProvider: async (runtime, provider) => this.providers?.ready(runtime, provider),
      summary: (session) => this.summary(session.metadata, session),
      released: (session) => {
        if (this.live.get(session.id) === session) {
          this.live.delete(session.id);
          this.setup.forget(session.id);
        }
        this.layered.delete(session.id);
        if (!session.published) this.storage.discardUnpublished(session.id);
      },
      ended: (session, result) => this.children.ended(session, result),
      arrived: (session) => this.arrivals.tell(session.id, "message"),
      hold: (session, request) => this.holds.request(session, request),
      log: (session, line) => this.appLogs.write(session.metadata.agent, line),
      toolsSeen: (fingerprint, paths, tools) => this.tools.remember(fingerprint, paths, tools),
      reach: this.reach,
      started: {
        say: (sessionId, verb, signal, ask) => this.started.say(sessionId, verb, signal, ask),
        handle: (sessionId, kind, id) => this.handles.of(sessionId, kind, id),
      },
      // A waiting wake goes as soon as its session is free; the minute check catches anything missed.
      extensionPending: (id) => this.setup.extension(id) ?? this.extensionCandidates.get(id)?.revision,
      extensionCandidate: (id) => this.extensionCandidates.get(id)?.active,
      fork: (session, entryId) => this.fork(session.id, entryId, true),
      requestSetup: (session, change) => {
        if (!this.accepting || this.live.get(session.id) !== session || !this.setup.add(session.id, change)) return false;
        session.changed();
        // Asked while nothing runs (from an extension's command or view): apply it now.
        if (session.settled) setImmediate(() => this.freedSession(session));
        return true;
      },
      pendingSetup: (id) => this.setup.view(id),
      keys: (session, request) => this.keyStore.answer(session.metadata.agent, request),
      place: () => ({ address: this.address, home: this.dataFolder }),
      forwarding: () => this.forwarding,
      app: (agent) => this.appStanding(agent),
      freed: (session) => this.freedSession(session),
      touched: () => {
        for (const listener of this.touchedListeners) listener();
      },
      // The wait's own limit bounds it. Pausing unattended work lets the session go, as it does a held one.
      waiting: (id) => !this.unattendedPaused && this.started.waiting(id),
      schedules: {
        validate: (sessionId, input) => void this.schedules.validate(sessionId, input),
        add: (sessionId, input, by) => this.schedules.add(sessionId, input, by),
      },
    };
    const sessions = {
      sessions: () => this.storage.list().map((metadata) => ({ id: metadata.id, archived: !!metadata.archived, child: !!metadata.parent })),
      ids: () => this.storage.ids(),
      directory: (id: string) => this.storage.directory(id),
    };
    this.wakes = new Wakes(
      {
        ...sessions,
        free: (id) => {
          const session = this.live.get(id);
          // A wait under way takes what arrives, also when no turn runs (an extension waiting in code).
          return (
            !this.setup.has(id) &&
            !this.extensionCandidates.has(id) &&
            !this.started.waiting(id) &&
            (!session || (session.ready && session.settled))
          );
        },
        settle: async (id, wake) => {
          this.admit();
          // An answer already taken is not sent as well: the session read or waited for this process's end.
          if (wake.word === "answer" && wake.source.kind === "process" && this.processes.endTaken(wake.source.id)) return undefined;
          await this.ensure(id);
          let text = wake.text;
          // An answer or a raise from something the session started: its extensions hear it first and may take it or reword it.
          let quiet = wake.quiet;
          if (wake.report && wake.word) {
            const kind = wake.source.kind === "process" ? "process" : "session";
            const { title, how, text: said, data } = wake.report;
            const from = { id: this.handles.of(id, kind, wake.source.id), kind, title } as const;
            const answer = this.get(id).hear({ word: wake.word, from, how, text: said, ...(data !== undefined ? { data } : {}) });
            if (answer?.action === "skip") return undefined;
            if (answer?.action === "send") [text, quiet] = [answer.text, undefined];
          }
          if (!quiet) return text;
          // A line reads as the person sees it: the card's words.
          const { title = wake.source.label, how = "ended" } = wake.card ?? {};
          await this.get(id).addStatus(text, { session: wake.source.id, title, how, ok: wake.report?.how === "finished" });
          return undefined;
        },
        send: (id, text, details) => {
          validateText(text);
          return this.get(id).start(text, details);
        },
        paused: () => this.unattendedPaused,
      },
      {
        now: configuration.now,
        logger,
        queued: (sessionId, wake) => this.arrivals.tell(sessionId, wake),
        settled: (sessionId, sourceId) => {
          this.schedules.settled(sessionId, sourceId);
          // What a child waited for is settled: it may be at rest now, and owe its parent an answer.
          void this.children.rested(sessionId);
        },
      },
    );
    this.schedules = new Schedules({ ...sessions, spawn: (owner, run) => this.runs.schedule(owner, run) }, this.wakes, {
      now: configuration.now,
      logger,
    });
    this.routines = new Routines(
      {
        agents: () => this.runs.routineAgents(),
        runs: (key) => this.runs.of(key),
        spawn: (agent, run) => this.runs.routine(agent, run),
      },
      this.wakes,
      { now: configuration.now, logger },
    );
    this.processes = new Processes(
      {
        ids: () => this.storage.ids(),
        directory: (id) => this.storage.directory(id),
        // The same variables its commands get in a turn, so a background command behaves the same.
        env: (id) => {
          try {
            const metadata = this.live.get(id)?.metadata ?? this.storage.read(id);
            return resolveSetup(this.agents, this.target(metadata)).env ?? {};
          } catch {
            return {};
          }
        },
        tell: (sessionId, end) => this.sessionProcesses.ended(sessionId, end),
      },
      { logger },
    );
    this.sessionProcesses = new SessionProcesses(access, this.processes, this.handles);
    this.started = new Started(
      this.handles,
      this.children,
      this.sessionProcesses,
      scheduleKind(this.schedules),
      access,
      configuration.processWaitSeconds,
    );
    this.wakes.start();
    this.schedules.start();
    this.processes.load();
    // Processes that ended while PiSpark was stopped are told once everything is in place.
    setImmediate(() => this.processes.announce());
    const tickMs = configuration.wakeTickMs ?? 60_000;
    if (tickMs > 0) {
      this.ticker = setInterval(() => void this.checkWakes(), tickMs);
      this.ticker.unref();
      // What came due while PiSpark was off is looked at soon after it starts.
      setTimeout(() => void this.checkWakes(), Math.min(tickMs, 5000)).unref();
    }
  }

  // ---- Settings and the list ------------------------------------------------------------------

  /** PiSpark's own settings. */
  settings(): HostSettings {
    return { maxRunning: this.slots.max, unattendedPaused: this.unattendedPaused, ...(this.name ? { name: this.name } : {}) };
  }
  /** What this PiSpark is called: the person's name for it, or the computer's. */
  serverName(): string {
    return this.name ?? hostname();
  }
  /** Saves a settings change; a new run limit applies at once (running sessions keep running). */
  updateSettings(input: unknown): HostSettings {
    const { name, ...rest } = { ...this.settings(), ...validSettings(input) };
    const settings: HostSettings = { ...rest, ...(name ? { name } : {}) };
    writeSettings(this.settingsPath, settings);
    this.name = settings.name;
    this.slots.setLimit(settings.maxRunning);
    this.unattendedPaused = settings.unattendedPaused;
    for (const session of this.live.values()) session.changed();
    void this.holds.keep();
    return this.settings();
  }
  /** The sessions in use; archived ones are left out. */
  list(): SessionSummary[] {
    return this.storage
      .list()
      .filter((metadata) => !metadata.archived)
      .map((metadata) => this.summary(metadata, this.live.get(metadata.id)));
  }
  /**
   * The sessions the person put away. A child put away when it was done is not among them while
   * its parent is in use: it was never a row of its own, and is reached from its parent.
   */
  archived(): SessionSummary[] {
    return this.archivedMetadata().map((metadata) => this.summary(metadata));
  }
  /** How many sessions `archived` lists, without describing each one. */
  archivedCount(): number {
    return this.archivedMetadata().length;
  }
  private archivedMetadata(): SessionMetadata[] {
    const all = this.storage.list();
    const inUse = new Set(all.filter((metadata) => !metadata.archived).map((metadata) => metadata.id));
    return all.filter((metadata) => metadata.archived && !(this.children.away(metadata) && inUse.has(metadata.parent!)));
  }
  get unreadableSessions(): number {
    return this.storage.unreadable;
  }
  /**
   * Sessions follow the drafts folded into their apps at start (`foldDrafts`): a conversation that
   * built in a draft's folder builds in the app's; the draft's own sessions (its app session, its
   * helpers and runs) go to the app when the draft became it, and are archived when the app was kept.
   */
  private foldSessions(folds: Fold[], paths: HomePaths): void {
    if (!folds.length) return;
    const same = (a: string, b: string) => sameFolder(a)(b);
    for (const metadata of this.storage.list())
      for (const fold of folds) {
        const draftFolder = join(paths.agents, fold.draft);
        const draftData = join(paths.apps, fold.draft);
        if (metadata.cwd && same(draftFolder, metadata.cwd)) {
          this.storage.write({ ...metadata, cwd: join(paths.agents, fold.app) });
          break;
        }
        if (metadata.agent !== fold.draft) continue;
        if (fold.became)
          this.storage.write({
            ...metadata,
            agent: fold.app,
            ...(metadata.cwd && same(draftData, metadata.cwd) ? { cwd: join(paths.apps, fold.app) } : {}),
          });
        else if (!metadata.archived) this.storage.write({ ...metadata, archived: true });
        break;
      }
  }
  /** The folders the person chose, newest first (`recent-folders.json`); read once. */
  private picked?: string[];
  private get pickedPath() {
    return join(homePaths(this.configuration.home).root, "recent-folders.json");
  }
  /**
   * The folders the person chose for new sessions, newest first, for the folder picker. Before the
   * first choice is kept, the folders of recent sessions stand in.
   */
  recentFolders(limit = 8): string[] {
    const picked = this.readPicked();
    // A folder since removed is not offered.
    return picked ? picked.filter((folder) => existsSync(folder)).slice(0, limit) : this.sessionFolders(limit);
  }
  private readPicked(): string[] | undefined {
    if (this.picked === undefined)
      try {
        const data = JSON.parse(readFileSync(this.pickedPath, "utf8")) as { folders?: unknown };
        this.picked = Array.isArray(data.folders)
          ? data.folders.filter((f): f is string => typeof f === "string" && isAbsolute(f)).slice(0, 16)
          : [];
      } catch {
        return undefined;
      }
    return this.picked;
  }
  /** Keeps a folder the person chose; a write that fails costs only the list. An app's or agent's own folder isn't one to offer. */
  private notePicked(folder: string) {
    if (!this.offered()(folder)) return;
    const folders = [folder, ...(this.readPicked() ?? []).filter((f) => f !== folder)].slice(0, 16);
    this.picked = folders;
    try {
      writeFileSync(this.pickedPath, JSON.stringify({ version: 1, folders }), { mode: 0o600 });
    } catch {
      /* Only the list of recent folders is lost. */
    }
  }
  /**
   * Recent distinct working folders of sessions, newest first. An app's own folder is its own, and an
   * agent's folder is where it is built, not a place to start other work.
   */
  private sessionFolders(limit: number): string[] {
    const folders: string[] = [];
    const offered = this.offered();
    for (const session of this.storage.list().sort((a, b) => b.createdAt.localeCompare(a.createdAt)))
      if (session.cwd && !folders.includes(session.cwd) && offered(session.cwd)) {
        folders.push(session.cwd);
        if (folders.length >= limit) break;
      }
    return folders;
  }
  /** Whether a folder is a place to start work: not an app's own folder, nor where an agent is built. */
  private offered(): (folder: string) => boolean {
    let apps = this.appsDir;
    try {
      apps = realpathSync.native(apps);
    } catch {
      /* No app has a folder yet. */
    }
    let agents = this.agentsDir;
    try {
      agents = realpathSync.native(agents);
    } catch {
      /* No agent has a folder yet. */
    }
    return (folder) => !isInside(apps, folder) && !isInside(agents, folder);
  }
  private summary(metadata: SessionMetadata, session?: Session): SessionSummary {
    let layered = this.layered.get(metadata.id);
    if (layered === undefined) this.layered.set(metadata.id, (layered = this.agents.exists({ session: metadata.id })));
    const known = this.agentsKnown().get(metadata.agent);
    const agent: SessionAgent = {
      id: metadata.agent,
      name: known?.name ?? metadata.agent,
      layered,
      ...(known?.home ? { home: known.home } : {}),
      ...(known?.icon ? { icon: known.icon } : {}),
    };
    const lastActivity = this.storage.lastActivity(metadata);
    const processes = this.processes?.runningIn(metadata.id);
    return {
      id: metadata.id,
      folder: metadata.cwd,
      createdAt: metadata.createdAt,
      lastActivity,
      hasHistory: session ? session.hasHistory : this.storage.hasHistory(metadata.id),
      ...(metadata.title ? { title: metadata.title } : {}),
      status: session?.status ?? "unloaded",
      interrupted: metadata.interrupted || (!session && metadata.active),
      agent,
      ...(session?.setupChanged ? { agentChanged: true } : {}),
      ...(session?.asking ? { waiting: true } : {}),
      ...(session?.question ? { question: session.question } : {}),
      ...(session?.choice ? { choice: session.choice } : {}),
      // New once it rests: a session at work is not new on every step, only when its turn ends.
      ...(metadata.seenAt && lastActivity > metadata.seenAt && !atWork(session) ? { unread: true } : {}),
      ...(session?.workingSince ? { workingSince: new Date(session.workingSince).toISOString() } : {}),
      ...(session?.waitingForSlot || (!session && metadata.queued !== undefined) ? { queued: true } : {}),
      ...(metadata.forkOf
        ? { parent: metadata.forkOf, forkOf: metadata.forkOf }
        : metadata.parent
          ? { parent: metadata.parent, ask: this.children.stand(metadata) }
          : metadata.raise
            ? { raised: metadata.raise }
            : {}),
      // What a session the person started left them: its last note, and how many since they looked.
      ...(!metadata.parent && metadata.note ? { note: metadata.note, ...(metadata.notes ? { notes: metadata.notes } : {}) } : {}),
      ...(metadata.schedule ? { schedule: { ...metadata.schedule } } : {}),
      ...(metadata.from ? { from: this.starter(metadata.from) } : {}),
      ...(metadata.held ? { held: { ...metadata.held } } : {}),
      ...(processes ? { processes } : {}),
      ...(session?.readOnly ? { readOnly: session.readOnly } : {}),
      ...(!session && this.problems.has(metadata.id) ? { problem: this.problems.get(metadata.id)! } : {}),
      // Only while its agent is an app: an agent that stopped being one has ordinary sessions.
      ...(metadata.app && known?.home ? { app: true as const } : {}),
    };
  }
  /**
   * A value for an extension's setting that came about in a conversation (a secret chosen, a line
   * added to a list): kept on the session's agent if it sets that one itself, else in Settings, so
   * every agent has it. Not part of the setup's fingerprint, so no session is asked to reload for it.
   */
  private keepSetting(metadata: SessionMetadata, extension: string, name: string, value: ExtensionSettingValue) {
    const own = { agent: metadata.agent };
    try {
      const { definition, revision } = this.agents.read(own);
      if (definition.extensionSettings?.[extension]?.[name] === undefined) return this.agents.setExtensionValue(extension, name, value);
      const extensionSettings = {
        ...definition.extensionSettings,
        [extension]: { ...definition.extensionSettings[extension], [name]: value },
      };
      this.agents.save(own, revision, { ...definition, extensionSettings });
    } catch (error) {
      this.host.logger.event("agent.save", { outcome: "failed", code: error instanceof Error ? error.message : "failed" }, "error");
    }
  }
  private target(metadata: SessionMetadata): AgentTarget {
    return targetOf(this.agents, metadata);
  }
  /** Every agent as the list has it, read once and again after an agent change. */
  agentsListed(): AgentSummary[] {
    return [...this.agentsKnown().values()];
  }
  /** Every agent as the list has it, by id; read once, and again after an agent change. */
  /** The agent that started a conversation of the person's own: its name and icon, as its sessions show them. */
  private starter(id: string): { id: string; name: string; icon?: string } {
    const known = this.agentsKnown().get(id);
    return { id, name: known?.name ?? id, ...(known?.icon ? { icon: known.icon } : {}) };
  }
  private agentsKnown(): Map<string, AgentSummary> {
    return (this.known ??= new Map(listAgents(this.agents).map((agent) => [agent.id, agent])));
  }
  /**
   * After any agent edit, flag open sessions whose resolved setup no longer matches. An app's own
   * session has no conversation where a person would be offered the reload, so it reloads itself,
   * once it is at rest. While a session works in the app's own folder (its builder, mid-turn), the
   * app waits: the builder's change loads once, when its turn ends or when it asks how the app
   * stands (`appStanding`), not at every file it writes. A change that does not load leaves it
   * unloaded, so it is opened again at the next change, which may be the one that does.
   */
  private checkSetups(): void {
    for (const session of this.live.values()) {
      let fingerprint = "";
      try {
        fingerprint = resolveSetup(this.agents, this.target(session.metadata)).fingerprint;
      } catch {
        /* An unresolvable agent counts as changed. */
      }
      session.checkSetup(fingerprint);
      if (!session.metadata.app || session.stopping) continue;
      if (fingerprint === session.metadata.setup) this.selfReloaded.delete(session.id);
      else if (this.beingBuilt(session.metadata.agent)) this.waitingForBuilder.add(session.id);
      else if (fingerprint && this.host.requestSetup?.(session, { reload: true })) this.selfReloaded.add(session.id);
    }
    for (const id of this.selfReloaded)
      if (!this.live.has(id))
        void this.open(id).catch((error: unknown) => {
          // Put away or gone meanwhile: nothing to bring back. Anything else is tried again at the next change.
          if (runtimeError(error, "execution").code === "not-found") this.selfReloaded.delete(id);
        });
  }
  /** Apps whose change waits for a session at work in their folder to be done (see `checkSetups`). */
  private readonly waitingForBuilder = new Set<string>();
  /** Whether a session works in the agent's own folder and is not at rest: the app's builder, mid-turn. */
  private beingBuilt(agent: string): boolean {
    const same = sameFolder(this.agents.dir({ agent }));
    for (const session of this.live.values())
      if (!session.metadata.app && session.metadata.cwd && !session.settled && same(session.metadata.cwd)) return true;
    return false;
  }
  /** Apps' own sessions that reloaded themselves for a change (see `checkSetups`). */
  private readonly selfReloaded = new Set<string>();
  /** A session keeps its model. A new session: the choice made when starting it, else the agent's, else the default. */
  private async model(metadata: SessionMetadata, setup: Setup) {
    if (this.configuration.fixedModel) {
      const provider: Provider = this.configuration.fixedModel.provider();
      return { fixed: { provider, id: this.configuration.fixedModel.id } };
    }
    if (!this.providers) throw new RuntimeError("configuration");
    const providers = this.providers;
    const preferred = setup.settings.model;
    const slash = preferred?.indexOf("/") ?? -1;
    try {
      if (metadata.model) return { managed: await providers.select(metadata.model) };
      // The agent's own model, or the default: one that can't be used is said, never swapped for another.
      if (preferred && slash > 0)
        return {
          managed: await providers.select(
            { provider: preferred.slice(0, slash), id: preferred.slice(slash + 1) },
            "agent-model-unavailable",
          ),
        };
      return { managed: await providers.select(undefined) };
    } catch (error) {
      // Why, in words a person can act on (no default, the default or the agent's model gone).
      if (error instanceof ProviderError && providerErrorMessages[error.code] && error.code !== "provider-busy")
        throw new RuntimeError("model-unavailable", providerErrorMessages[error.code]);
      throw error;
    }
  }

  // ---- Loading and unloading ------------------------------------------------------------------

  private get(id: string): Session {
    validateId(id);
    const session = this.live.get(id);
    if (!session?.ready) throw new RuntimeError("not-found");
    return session;
  }
  private admit(): void {
    if (!this.accepting) throw new RuntimeError("closed");
  }
  /** Unloads sessions that have been idle for a while. */
  private sweep(): void {
    if (!this.accepting) return;
    const now = Date.now();
    for (const [id, session] of this.live)
      if (session.unloadable && !this.holds.holding(session.metadata) && now - session.lastUsed >= this.idleUnload)
        void this.stop(id).catch(() => {});
  }
  /** Above the backstop, idle sessions unload first, least recently used first. Nobody is refused. */
  private async makeRoom(): Promise<void> {
    while (this.live.size >= this.maxLive) {
      const idle = [...this.live.values()]
        .filter((session) => session.unloadable && !this.holds.holding(session.metadata))
        .sort((a, b) => a.lastUsed - b.lastUsed);
      if (!idle.length) return;
      await this.stop(idle[0]!.id).catch(() => {});
    }
  }
  private load(metadata: SessionMetadata, reopening: boolean, reloading = false): Promise<SessionDoc> {
    const session = new Session(this.host, metadata, reopening, reloading);
    this.live.set(metadata.id, session); // Reserve the session before any async setup.
    return session.load().then(
      (doc) => {
        this.problems.delete(metadata.id);
        return doc;
      },
      (error: unknown) => {
        const detail = error instanceof RuntimeError ? error.detail : undefined;
        if (detail) this.problems.set(metadata.id, detail.slice(0, 500));
        else this.problems.delete(metadata.id);
        // Its row says why: whoever lists the sessions hears of it.
        this.host.touched?.();
        throw error;
      },
    );
  }
  /** Why a session did not load the last time that was tried, where the reason can be said (`SessionInfo.problem`). */
  private readonly problems = new Map<string, string>();
  /**
   * A new session the person starts (New session), where `folderOf` says. A folder they chose is
   * offered first next time; nothing else is remembered as their choice.
   */
  async create(request: NewSession): Promise<SessionDoc> {
    if (!request || Object.keys(request).some((key) => !["folder", "model", "thinking", "agent"].includes(key)))
      throw new RuntimeError("invalid-input");
    const doc = await this.createSession(request);
    if (request.folder !== undefined) this.notePicked(doc.folder);
    return doc;
  }
  /** Where a new session of the person's own starts when they don't choose: the newest folder they chose, else their home folder. */
  defaultFolder(): string {
    return this.recentFolders(1)[0] ?? homedir();
  }
  /**
   * Where a new session works, in this order: a project agent's own folder (nobody else may choose
   * one); the folder given; for a session another one started, where that one works; an app's own
   * place; and for the person's own conversations (not a schedule's runs, which have nobody to
   * choose for them) where New session would start. Undefined when none applies.
   */
  private folderOf(
    bound: { folder?: string; home?: string },
    agent: string,
    folder: string | undefined,
    origin: Origin,
  ): string | undefined {
    if (bound.folder) return folder === undefined ? bound.folder : undefined;
    return (
      folder ??
      (origin.parent ? this.storage.read(origin.parent).cwd : undefined) ??
      (bound.home ? this.appFolder(agent) : undefined) ??
      (origin.schedule ? undefined : this.defaultFolder())
    );
  }
  /** Where a new session of an agent would work, for asking the person before it starts (`folderOf`). */
  private folderFor(agent: string, folder: string | undefined, origin: Origin): string | undefined {
    if (!validAgentId(agent) || !this.agents.exists({ agent })) throw new RuntimeError("agent");
    let bound: ReturnType<typeof bindingOf>;
    try {
      bound = bindingOf(this.agents, { agent });
    } catch {
      throw new RuntimeError("agent");
    }
    return this.folderOf(bound, agent, folder, origin);
  }
  /** `create`, after its input is checked; a child session also names its parent. */
  private async createSession(request: NewSession, child: Origin & Pick<SessionMetadata, "thinking"> = {}): Promise<SessionDoc> {
    this.admit();
    // Only above the backstop is there anything to wait for; below it, admission stays immediate.
    if (this.live.size >= this.maxLive) {
      await this.makeRoom();
      this.admit();
    }
    if (request.model !== undefined && !validChoice(request.model)) throw new RuntimeError("invalid-input");
    if (request.thinking !== undefined && !(THINKING_LEVELS as readonly string[]).includes(request.thinking))
      throw new RuntimeError("invalid-input");
    // An agent made for this session builds on the agents it names, like any session's own layer.
    const agent = request.agent ?? request.layer?.base?.[0] ?? DEFAULT_AGENT;
    if (!validAgentId(agent)) throw new RuntimeError("invalid-input");
    if (!this.agents.exists({ agent })) throw new RuntimeError("agent");
    const id = randomUUID();
    try {
      if (request.layer) this.agents.save({ session: id }, "", request.layer);
      let bound: ReturnType<typeof bindingOf>;
      try {
        bound = bindingOf(this.agents, request.layer ? { session: id } : { agent });
      } catch {
        throw new RuntimeError("agent");
      }
      const folder = this.folderOf(bound, agent, request.folder, child);
      if (typeof folder !== "string" || !isAbsolute(folder) || folder.length > 4096) throw new RuntimeError("invalid-input");
      // The folder is checked and made canonical during setup, after the session is reserved.
      const createdAt = new Date().toISOString();
      const doc = await this.load(
        {
          version: 2,
          id,
          tracksUploads: true,
          cwd: folder,
          agent,
          ...(request.model ? { model: request.model } : {}),
          ...(request.thinking ? { thinking: request.thinking } : {}),
          createdAt,
          // Nothing to read yet: it becomes unread when it does something no one has looked at.
          seenAt: createdAt,
          active: false,
          interrupted: false,
          // A session started by another one is asked from its first message.
          ...(child.parent ? { ask: { from: 0 } } : {}),
          ...child,
        },
        false,
      );
      return doc;
    } catch (error) {
      // Nothing is kept of a session that did not start, the layer made for it included.
      if (request.layer) this.storage.discardUnpublished(id);
      throw error;
    }
  }
  private readonly appSessions = new Map<string, Promise<string>>();
  /**
   * An app's own session: the one its icon opens. An app has one, and it is decided here, so two
   * devices opening the app at once get the same one. With none yet, it is the newest session a
   * person started with the app, or a new one in the app's own place.
   */
  appSession(agent: string): Promise<string> {
    if (!validAgentId(agent)) throw new RuntimeError("invalid-input");
    let finding = this.appSessions.get(agent);
    if (!finding) {
      finding = this.findAppSession(agent).finally(() => this.appSessions.delete(agent));
      this.appSessions.set(agent, finding);
    }
    return finding;
  }
  private async findAppSession(agent: string): Promise<string> {
    this.admit();
    if (!this.agents.exists({ agent })) throw new RuntimeError("agent");
    let home: string | undefined;
    try {
      home = bindingOf(this.agents, { agent }).home;
    } catch {
      throw new RuntimeError("agent");
    }
    // Only an app has one: an agent with a home view.
    if (!home) throw new RuntimeError("invalid-input");
    const sessions = this.storage
      .list()
      .filter((metadata) => metadata.agent === agent && !metadata.archived)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const own = sessions.find((metadata) => metadata.app);
    if (own) return own.id;
    // From before an app had one session: the newest a person started. What the app started itself is its work.
    const earlier = sessions.find((metadata) => !metadata.parent && !metadata.forkOf && !metadata.schedule);
    if (!earlier) return (await this.createSession({ agent }, { app: true })).id;
    const live = this.live.get(earlier.id);
    if (live) live.becomeApp();
    else this.storage.write({ ...earlier, app: true });
    return earlier.id;
  }
  /**
   * How an app stands (`contract/app.ts`): its own session, opened as its icon opens it and
   * brought up to date with its agent's files. Answers when it has loaded or has not; a session
   * that works is waited for, since it reloads once it is at rest. With what keeps it loaded and
   * the newest lines of its log.
   */
  async appStanding(agent: string): Promise<AppAnswer> {
    const answer = await this.standingOf(agent);
    const metadata = answer.session ? (this.live.get(answer.session)?.metadata ?? this.storage.read(answer.session)) : undefined;
    const asked = answer.session ? this.live.get(answer.session)?.holdAsked : undefined;
    const log = validAgentId(agent) ? this.appLogs.read(agent, 10) : [];
    return {
      ...answer,
      ...(metadata?.held ? { held: { ...metadata.held } } : {}),
      ...(asked ? { holdAsked: { ...asked } } : {}),
      ...(log.length ? { log } : {}),
    };
  }
  /** The newest lines of an agent's log, newest first (`GET /api/apps/<agent>/log`). */
  appLog(agent: string): { entries: LogEntry[] } {
    if (!validAgentId(agent)) throw new RuntimeError("invalid-input");
    return { entries: this.appLogs.read(agent, 50) };
  }
  private async standingOf(agent: string): Promise<AppAnswer> {
    let id: string;
    try {
      id = await this.appSession(agent);
    } catch (error) {
      const { code, detail } = runtimeError(error, "execution");
      // An app whose first load fails has no session yet to say why on.
      if (detail) return { ok: false, problem: detail, text: `It did not load. ${detail}` };
      return {
        ok: false,
        text:
          code === "invalid-input"
            ? 'That agent is not an app yet: its agent.json names no home view ("home": the key of a session.view one of its extensions offers).'
            : code === "agent"
              ? "There is no such agent, or its agent.json cannot be read."
              : `It could not be opened (${code}).`,
      };
    }
    const failed = (code: string): AppAnswer => {
      const problem = this.problems.get(id);
      return {
        ok: false,
        session: id,
        text: problem ? `It did not load. ${problem}` : `It did not load (${code}).`,
        ...(problem ? { problem } : {}),
      };
    };
    const until = Date.now() + APP_CHECK_MS;
    // A view may be offered a moment after its session loads.
    let waited = 0;
    while (Date.now() < until) {
      const session = this.live.get(id);
      try {
        if (!session) await this.open(id);
        else if (session.stopping) await session.stopping.catch(() => {});
        else if (session.loading) await session.loading.catch(() => {});
        else {
          const fingerprint = resolveSetup(this.agents, this.target(session.metadata)).fingerprint;
          if (fingerprint === session.metadata.setup) {
            if (session.readOnly)
              return {
                ok: false,
                session: id,
                text: `It is open for reading only (its ${session.readOnly} cannot be used), so its code does not run.`,
              };
            const { views, errors } = session.standing();
            const home = bindingOf(this.agents, { agent }).home;
            const pages = [...views.filter((view) => view.key === home), ...views.filter((view) => view.key !== home)];
            if (!pages.some((view) => view.key === home) && waited++ < 30) {
              await new Promise((resolve) => setTimeout(resolve, 100));
              continue;
            }
            if (!pages.some((view) => view.key === home))
              return {
                ok: false,
                session: id,
                pages,
                errors,
                text: `It loaded, but its home view "${home}" isn't there${errors.length ? `. Its code reported: ${errors.join(" | ")}` : ": no extension placed a session.view with that key."}`,
              };
            return {
              ok: true,
              session: id,
              pages,
              errors,
              text: `It loaded. Pages: ${pages.map((page) => page.title).join(", ")}.${errors.length ? ` Its code reported: ${errors.join(" | ")}` : ""}`,
            };
          }
          // Changed since it loaded: reload it now if it is at rest, else once it is.
          if (session.settled) await this.reload(id);
          else {
            this.host.requestSetup?.(session, { reload: true });
            await new Promise((resolve) => setTimeout(resolve, 250));
          }
        }
      } catch (error) {
        const code = runtimeError(error, "execution").code;
        // Another opening or a reload got there first: look again.
        if (code !== "owned" && code !== "busy") return failed(code);
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
    return { ok: false, session: id, text: "It is still busy. Ask again in a moment." };
  }
  /** Builds are answered one at a time, so a new app is made once however many ask at once. */
  private building: Promise<unknown> = Promise.resolve();
  /**
   * The conversation an app is built in (the `build` command): a session of `builder` working in
   * the app's own folder, so what it changes is the app. The app named, or a new one, made empty,
   * with the name given. The newest such session a person started is the one; with none, a new
   * one, with no first message.
   */
  buildSession(request: { builder: string; app?: string; name?: string }): Promise<string> {
    const found = this.building.then(() => this.findBuildSession(request));
    this.building = found.catch(() => {});
    return found;
  }
  private async findBuildSession({ builder, app, name }: { builder: string; app?: string; name?: string }): Promise<string> {
    this.admit();
    if (!validAgentId(builder) || (app === undefined) === (name === undefined)) throw new RuntimeError("invalid-input");
    if (!this.agents.exists({ agent: builder })) throw new RuntimeError("agent");
    let built: { id: string; name: string };
    try {
      if (app !== undefined) {
        if (!validAgentId(app)) throw new RuntimeError("invalid-input");
        // Only an app of the person's own: one with a home view, not one that ships with PiSpark.
        const found = listAgents(this.agents).find((agent) => agent.id === app && !!agent.home && !agent.bundled && !agent.builtIn);
        if (!found) throw new RuntimeError("not-found");
        built = { id: found.id, name: found.name };
      } else {
        const title = name!.trim();
        if (!title) throw new RuntimeError("invalid-input");
        built = { id: this.agents.createApp(title), name: title };
      }
    } catch (error) {
      throw runtimeError(error, "invalid-input");
    }
    const folder = this.agents.dir({ agent: built.id });
    const same = sameFolder(folder);
    const earlier = this.storage
      .list()
      .filter((metadata) => metadata.agent === builder && !metadata.archived && !metadata.parent && !metadata.forkOf && !metadata.schedule)
      .filter((metadata) => same(metadata.cwd))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    return earlier?.id ?? (await this.createSession({ agent: builder, folder }, { title: built.name })).id;
  }
  /** Where an app keeps its data and, for its own folder under the data root, how much is in it. */
  async appData(agent: string): Promise<AppData> {
    if (!validAgentId(agent)) throw new RuntimeError("invalid-input");
    if (!this.agents.exists({ agent })) throw new RuntimeError("not-found");
    let bound: ReturnType<typeof bindingOf>;
    try {
      bound = bindingOf(this.agents, { agent });
    } catch {
      throw new RuntimeError("agent");
    }
    if (!bound.home) throw new RuntimeError("invalid-input");
    if (bound.folder) return { folder: bound.folder, own: false };
    const folder = join(this.appsDir, agent);
    // Counted as far as a glance needs: a folder with more than this says so.
    let bytes = 0;
    let files = 0;
    const dirs = [folder];
    while (dirs.length && files < APP_DATA_FILES) {
      const dir = dirs.pop()!;
      for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (entry.isDirectory()) dirs.push(join(dir, entry.name));
        else if (entry.isFile() && files < APP_DATA_FILES) {
          bytes += await stat(join(dir, entry.name)).then(
            (found) => found.size,
            () => 0,
          );
          files++;
        }
      }
    }
    return { folder, own: true, bytes, files, ...(dirs.length || files >= APP_DATA_FILES ? { more: true as const } : {}) };
  }
  /**
   * Deletes an app outright, for one the person can add again (an example): its sessions are put
   * away, its agent is removed, and its own data folder is deleted. A project app's folder is the
   * person's and is left as it is.
   */
  async deleteApp(agent: string): Promise<void> {
    if (!validAgentId(agent)) throw new RuntimeError("invalid-input");
    if (!this.agents.exists({ agent })) throw new RuntimeError("not-found");
    const own = !bindingOf(this.agents, { agent }).folder;
    for (const session of this.storage.list())
      if (!session.archived && !session.parent && session.agent === agent) await this.archive(session.id);
    this.agents.remove(agent);
    if (own) await rm(join(this.appsDir, agent), { recursive: true, force: true });
  }
  private appFolder(agent: string): string {
    const dir = join(this.appsDir, agent);
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
    } catch {
      throw new RuntimeError("storage");
    }
    return dir;
  }
  async open(id: string): Promise<SessionDoc> {
    return this.openCurrent(id);
  }
  private async openCurrent(id: string, extensionRevision?: string, reloading = false): Promise<SessionDoc> {
    validateId(id);
    const candidate = this.extensionCandidates.get(id);
    if (candidate && candidate.revision !== extensionRevision) throw new RuntimeError("busy");
    if (this.live.has(id)) throw new RuntimeError("owned");
    this.admit();
    if (this.live.size >= this.maxLive) {
      await this.makeRoom();
      this.admit();
      if (this.live.has(id)) throw new RuntimeError("owned");
    }
    const metadata = this.storage.read(id);
    // An archived session is not opened until it is restored.
    if (metadata.archived) throw new RuntimeError("not-found");
    return this.load(metadata, true, reloading);
  }
  /** Loads a session that is not loaded (or waits for one that is loading), so it can be sent to. */
  async ensure(id: string): Promise<void> {
    validateId(id);
    const session = this.live.get(id);
    if (session?.stopping) await session.stopping.catch(() => {});
    else if (session?.loading) {
      await session.loading.catch(() => {});
      if (this.live.has(id)) return;
    } else if (session && !((session.readOnly || session.status === "error") && session.settled)) return;
    // A read-only session gets a full open again: what it lacked may be back. A session whose last
    // run failed starts again from its transcript, as reopening it would, so the next message goes.
    else if (session) await this.stop(id);
    await this.open(id);
  }
  /**
   * Restart a session's Pi session from its transcript, picking up agent changes. With a model, the
   * session runs that one from now on (how a read-only session whose model is gone goes on). While
   * the session works, the reload waits until it is free (`pending` in its document).
   */
  async reload(id: string, model?: ModelChoice): Promise<SessionDoc> {
    validateId(id);
    if (model !== undefined && !validChoice(model)) throw new RuntimeError("invalid-input");
    const session = this.live.get(id);
    if (!session) return this.reloadCurrent(id, model);
    if (session.loading || session.stopping) throw new RuntimeError("busy");
    this.setup.add(id, { reload: true, ...(model ? { model } : {}) });
    if (!session.settled) {
      session.changed();
      return session.doc();
    }
    const failure = await this.applySetup(session);
    if (failure) throw new RuntimeError(failure);
    return this.get(id).doc();
  }
  private async reloadCurrent(id: string, model?: ModelChoice, extensionRevision?: string, thinking?: ThinkingLevel): Promise<SessionDoc> {
    if (this.extensionCandidates.get(id)?.revision !== extensionRevision) throw new RuntimeError("busy");
    const session = this.live.get(id);
    if (session) {
      if (session.loading || !["idle", "error", "read-only"].includes(session.status)) throw new RuntimeError("busy");
      await this.stop(id, "reload");
    }
    if (model || thinking) {
      const metadata = this.storage.read(id);
      if (metadata.archived) throw new RuntimeError("not-found");
      this.storage.write({
        ...metadata,
        ...(model ? { model: { provider: model.provider, id: model.id } } : {}),
        ...(thinking ? { thinking } : {}),
      });
    }
    return this.openCurrent(id, extensionRevision, true);
  }
  /** Changes to what each session runs, waiting until it is free. */
  private readonly setup = new SetupChanges();
  /** An extension revision a reload is loading, by session: what the session opens with meanwhile. */
  private readonly extensionCandidates = new Map<
    string,
    { revision: string; active: import("./extension-revisions.js").ExtensionChange[] }
  >();
  /** A session became free: what waited for it is applied, then waiting wakes may go. */
  private freedSession(session: Session): void {
    if (!this.accepting) return;
    // A session is done while an app waits for its builder: the app loads its change now, unless a builder still works.
    if (!session.metadata.app && this.waitingForBuilder.size) {
      this.waitingForBuilder.clear();
      this.checkSetups();
    }
    void this.applySetup(session)
      .catch(() => undefined)
      .finally(() => void this.wakes.drain());
  }
  /**
   * Applies what waited for the session (`SetupChanges`) now that it is free: another model or
   * thinking level through Pi, or one reload that takes them along with the agent as it is now and
   * any staged extension revision. Whoever asked from inside the session is woken with the outcome;
   * the person's own changes are quiet unless they fail. Returns the failure's code.
   */
  private async applySetup(session: Session): Promise<RuntimeErrorCode | undefined> {
    const { id } = session;
    if (this.live.get(id) !== session || !session.settled || !this.accepting) return undefined;
    const waiting = this.setup.take(id);
    if (!waiting) return undefined;
    // The person stopped the turn: what was asked for from inside it is not carried out.
    if (session.lastRunStopped && !waiting.reload) {
      if (waiting.extension) this.extensionOutcome(session, "The extension change was skipped because the turn was stopped.");
      waiting.extension = undefined;
      waiting.asked = [];
    }
    if (!reloads(waiting)) {
      if (!waiting.model && !waiting.thinking) return undefined;
      try {
        await session.configure({
          ...(waiting.model ? { model: waiting.model } : {}),
          ...(waiting.thinking ? { thinking: waiting.thinking } : {}),
        });
        return undefined;
      } catch (error) {
        const code = runtimeError(error, "configuration").code;
        this.live.get(id)?.setupNotice(`The model or thinking change could not be applied (${code}).`);
        return code;
      }
    }
    const outcome = await this.reloadWith(session, waiting);
    if (!outcome) return undefined;
    if (outcome.failed) this.live.get(id)?.setupNotice(outcome.text);
    if (waiting.asked.length)
      void this.wakes
        .deliver(id, {
          source: { kind: "reload", id: "reload", label: outcome.failed ? "Reload failed" : "Session reloaded" },
          text: `${outcome.text}\n\nThis reload was asked for by ${waiting.asked.join("; ")}. Carry on from here and check that the change works.`,
          due: new Date().toISOString(),
          policy: "queue",
        })
        .catch(() => {});
    return outcome.failed ? outcome.code : undefined;
  }
  /**
   * Reloads the session, with the staged extension revision that waited if there is one. If that
   * revision fails to load, the session opens again with the previous selection. Nothing when the
   * session got busy again while the revision was prepared: it waits again.
   */
  private async reloadWith(
    session: Session,
    waiting: Waiting,
  ): Promise<{ text: string; failed: boolean; code?: RuntimeErrorCode } | undefined> {
    const { id, extensionRevisions: revisions } = session;
    const before = revisions.read();
    let change = waiting.extension ? before.staged : undefined;
    if (waiting.extension && change?.revision !== waiting.extension) {
      this.extensionOutcome(session, "The extension change was skipped because the staged revision changed.");
      change = undefined;
    }
    if (change) {
      try {
        revisions.verify(change);
        await revisions.prepare(change);
      } catch (error) {
        const reason = error instanceof DependencyPreparationError ? error.message : "The staged files could not be prepared.";
        this.extensionOutcome(session, `Could not apply ${change.name}. ${reason}`);
        change = undefined;
      }
      if (this.live.get(id) !== session || !this.accepting) return undefined;
      if (!session.settled) {
        this.setup.restore(id, { ...waiting, extension: change?.revision });
        session.changed();
        return undefined;
      }
      if (change && revisions.read().staged?.revision !== change.revision) {
        this.extensionOutcome(session, "The extension change was skipped because the staged revision changed during preparation.");
        change = undefined;
      }
    }
    if (!change) {
      try {
        await this.reloadCurrent(id, waiting.model, undefined, waiting.thinking);
        return { text: "The session reloaded with its agent's current setup.", failed: false };
      } catch (error) {
        const code = runtimeError(error, "configuration").code;
        return { text: `The session could not reload (${code}).`, failed: true, code };
      }
    }
    const prior = before.active.find((item) => item.name === change.name);
    const next = { active: [...before.active.filter((item) => item.name !== change.name), ...(change.snapshot ? [change] : [])] };
    try {
      this.extensionCandidates.set(id, { revision: change.revision, ...next });
      const doc = await this.reloadCurrent(id, waiting.model, change.revision, waiting.thinking);
      if (doc.status !== "idle") throw new RuntimeError("extension");
    } catch (error) {
      this.extensionCandidates.delete(id);
      const code = runtimeError(error, "extension").code;
      let text = `The session could not reload with ${change.name} revision ${change.revision} (${code}); the previous extension selection is restored.`;
      revisions.write({ ...before, outcome: text });
      if (this.accepting) await this.reloadCurrent(id).catch(() => (text += " The session could not be reopened."));
      return { text, failed: true, code };
    } finally {
      this.extensionCandidates.delete(id);
    }
    const text = `The session reloaded and ${change.snapshot ? `loaded ${change.name}` : `removed ${change.name}`} (revision ${change.revision}).`;
    revisions.write({ ...next, outcome: text });
    revisions.prune(prior?.snapshot);
    return { text, failed: false };
  }
  /** Records how a staged extension change went, for `inspect`, and says so in the session. */
  private extensionOutcome(session: Session, text: string): void {
    session.extensionRevisions.write({ ...session.extensionRevisions.read(), outcome: text });
    this.live.get(session.id)?.setupNotice(text);
  }
  async stop(id: string, reason: "quit" | "reload" = "quit"): Promise<void> {
    validateId(id);
    const session = this.live.get(id);
    if (!session) throw new RuntimeError("not-found");
    if (session.loading) {
      await deadline(session.loading, this.timeout).catch((error: unknown) => {
        if (this.live.has(id)) throw error;
      });
      if (!this.live.has(id)) return;
    }
    await session.stop(reason);
  }
  /**
   * Puts a session away: it unloads and leaves the list. Refused while it runs, waits for an answer
   * or has a prompt waiting for its turn.
   */
  async archive(id: string): Promise<void> {
    validateId(id);
    // A parent takes its children along; nothing is put away while any of them works.
    const ids = [
      ...this.children
        .under(id)
        .filter((child) => !child.archived)
        .map((child) => child.id),
      id,
    ];
    if (ids.some((each) => this.live.get(each) && !this.live.get(each)!.settled)) throw new RuntimeError("busy");
    for (const each of ids) {
      if (this.live.has(each)) await this.stop(each);
      const metadata = this.storage.read(each);
      if (metadata.queued !== undefined || this.live.has(each)) throw new RuntimeError("busy");
      // Put away, an app's own session is no longer the app: opening the app makes a new one.
      const { held: _held, app: _app, ...kept } = metadata;
      this.storage.write({ ...kept, archived: true });
      this.processes.stopSession(each);
      // The ports it opened to the person's devices close with it.
      void this.forwarding?.closeSession(each).catch(() => {});
    }
  }
  /**
   * Another model or thinking level for this session, from its next reply on. While the session
   * works, the change waits until it is free (`pending` in its document).
   */
  async configure(id: string, change: { model?: ModelChoice; thinking?: ThinkingLevel }): Promise<SessionDoc> {
    validateId(id);
    if (change.model !== undefined && !validChoice(change.model)) throw new RuntimeError("invalid-input");
    if (change.thinking !== undefined && !THINKING_LEVELS.includes(change.thinking)) throw new RuntimeError("invalid-input");
    if (!change.model && !change.thinking) throw new RuntimeError("invalid-input");
    await this.ensure(id);
    const session = this.live.get(id);
    if (!session) throw new RuntimeError("not-found");
    if (!session.settled && !session.loading && !session.stopping && !session.readOnly) {
      this.setup.add(id, change);
      session.changed();
    } else await session.configure(change);
    return session.doc();
  }
  /**
   * Snapshot history through Pi: all of it, or the path up to and including one entry. A fork has
   * navigation ancestry but no parent result routing.
   */
  async fork(sourceId: string, entryId?: string, fromCommand = false): Promise<string> {
    validateId(sourceId);
    if (entryId !== undefined) validateEntryId(entryId);
    this.admit();
    const source = this.storage.read(sourceId);
    const session = this.live.get(sourceId);
    // An extension's command forks its own session while that command runs; what it forks is saved.
    if (source.archived || source.queued !== undefined || (session && !session.settled && !fromCommand)) throw new RuntimeError("busy");
    const transcript = this.storage.validateHistory(source);
    if (!transcript) throw new RuntimeError("not-found");
    const id = randomUUID();
    const destination = this.storage.prepare(id);
    try {
      const fork = SessionManager.forkFrom(transcript, source.cwd, destination, { id });
      // Forked from a point: only the path to it, as Pi's own branched session keeps.
      const kept = entryId === undefined ? fork.getEntries() : fork.getBranch(entryId);
      if (entryId !== undefined && kept.at(-1)?.id !== entryId) throw new RuntimeError("not-found");
      const movedUploads = new Map<string, string>();
      const files = this.files(sourceId);
      if (files.length) mkdirSync(filesFolder(destination), { mode: 0o700 });
      for (const file of files) {
        const from = this.attachment(sourceId, file.name);
        const to = join(filesFolder(destination), file.name);
        mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
        await copyFile(from, to, constants.COPYFILE_FICLONE);
        if (file.by === "you") {
          movedUploads.set(from, to);
          const markers = join(destination, "uploads");
          mkdirSync(markers, { recursive: true, mode: 0o700 });
          writeFileSync(join(markers, file.name), "", { mode: 0o600 });
        }
      }
      if (movedUploads.size || entryId !== undefined) {
        const entries = [fork.getHeader(), ...kept.map((entry) => forkAttachmentTags(entry, movedUploads))];
        writeFileSync(fork.getSessionFile()!, entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n", { mode: 0o600 });
      }
      this.admit();
      const createdAt = new Date().toISOString();
      this.storage.write({
        version: 2,
        id,
        cwd: source.cwd,
        agent: source.agent,
        model: source.model,
        thinking: source.thinking,
        title: sessionTitle(`Fork of ${source.title ?? "conversation"}`),
        createdAt,
        seenAt: createdAt,
        active: false,
        interrupted: false,
        tracksUploads: true,
        forkOf: sourceId,
      });
      return id;
    } catch (error) {
      this.storage.remove(id);
      throw runtimeError(error, "storage");
    }
  }
  async compact(id: string, options: { keep?: CompactKeep; focus?: string } = {}): Promise<void> {
    validateId(id);
    await this.ensure(id);
    await this.get(id).compact(options);
  }
  /**
   * Starts fresh: a new session with this one's folder, agent, model and thinking, and no
   * conversation. This one stays as it is, so nothing is lost. Pi has no way to empty a session;
   * terminal Pi starts a new one too.
   */
  async clear(sourceId: string): Promise<string> {
    validateId(sourceId);
    const source = this.storage.read(sourceId);
    if (source.archived) throw new RuntimeError("busy");
    // A project agent decides its own folder; any other agent works where this one did.
    let ownFolder: string | undefined;
    try {
      ownFolder = bindingOf(this.agents, { agent: source.agent }).folder;
    } catch {
      throw new RuntimeError("agent");
    }
    const doc = await this.createSession(
      { agent: source.agent, ...(ownFolder ? {} : { folder: source.cwd }), ...(source.model ? { model: source.model } : {}) },
      source.thinking ? { thinking: source.thinking } : {},
    );
    return doc.id;
  }
  /** A person looked at a session (on any device): it's read. */
  seen(id: string): void {
    validateId(id);
    const at = new Date().toISOString();
    const live = this.live.get(id);
    if (live) return live.seen(at);
    this.storage.write(looked(this.storage.read(id), at));
  }
  /** A person names a session, loaded or not; the agent's title tool no longer changes it. */
  rename(id: string, input: string): void {
    validateId(id);
    const title = sessionTitle(input);
    if (!title) throw new RuntimeError("invalid-input");
    const live = this.live.get(id);
    if (live) return live.rename(title);
    this.storage.write({ ...this.storage.read(id), title, renamed: true });
  }
  /**
   * Brings a session back, with what was put away along with it: a schedule's runs, and the
   * children it kept or that still owe it an answer. A child put away when it was done stays
   * put away; its row in the conversation brings it back.
   */
  restore(id: string): void {
    validateId(id);
    const had = this.children.under(id).filter((child) => !this.children.away(child));
    for (const each of [id, ...had.map((child) => child.id)]) {
      const { archived, ...metadata } = this.storage.read(each);
      if (archived) this.storage.write(metadata);
    }
  }
  /**
   * Deletes an archived session for good, with everything in its folder. Its working folder, and
   * an app's own folder, are not its to remove.
   */
  delete(id: string): void {
    validateId(id);
    const metadata = this.storage.read(id);
    const children = this.children.under(id);
    if (!metadata.archived || [id, ...children.map((child) => child.id)].some((each) => this.live.has(each)))
      throw new RuntimeError("busy");
    for (const each of [...children.map((child) => child.id), id]) {
      this.storage.remove(each);
      this.layered.delete(each);
      this.problems.delete(each);
      this.schedules.forget(each);
      this.wakes.forget(each);
      this.processes.forget(each);
      this.handles.forget(each);
    }
    // A deleted child's reports are no longer kept by its parent.
    if (metadata.parent) this.wakes.forgetSource(metadata.parent, id);
  }

  /**
   * The options an extension gives a choice setting of its own (`pispark.settings.choices`): the
   * extension in the agent's setup, or as Settings lists it. Undefined when none declares one.
   */
  async choices(extension: string, setting: string, agent?: string) {
    const location = choiceExtension(this.agents, extension, setting, agent);
    return location ? this.extensionChoices.choices(location, setting) : undefined;
  }

  /**
   * The tools an agent (or a session's own layer) provides, found by loading its extensions without a
   * session. Nothing when the agent cannot be resolved; its view says why.
   */
  async discoverTools(target: AgentTarget) {
    let setup: Setup;
    try {
      setup = resolveSetup(this.agents, target);
    } catch {
      return undefined;
    }
    return this.tools.tools(setup);
  }

  // ---- Processes ------------------------------------------------------------------------------

  /** A session's processes, for clients. */
  listProcesses(sessionId: string): ProcessInfo[] {
    return this.sessionProcesses.list(sessionId);
  }
  /** Every process still running, with its session's title. */
  runningProcesses(): ProcessList {
    return this.sessionProcesses.running();
  }
  processOutput(sessionId: string, id: string, since: number): ProcessOutput {
    return this.sessionProcesses.output(sessionId, id, since);
  }
  /** The person stops a process; its session is told. */
  stopProcess(sessionId: string, id: string): void {
    this.sessionProcesses.stopByPerson(sessionId, id);
  }
  /**
   * The address PiSpark reaches itself at on its own computer, set once the server listens (the
   * development web server's, when there is one). Extensions get it as `place.address`; the person
   * may be elsewhere, and links to it are pointed at their address when they follow one.
   */
  address = "";
  /** Opening ports to the person's devices, when the server has remote access (`pispark_forward`). */
  forwarding?: Forwarding;
  /** The data folder this runtime reads and writes. */
  private mcpHome?: Promise<McpHome>;
  /** MCP sign-ins and log, one for every session: `mcp-auth.json` and `logs/mcp.log` in PiSpark's home. */
  mcp(): Promise<McpHome> {
    this.mcpHome ??= mcpCredentials(join(this.dataFolder, "mcp-auth.json"), this.dataFolder).then((credentials) => ({
      credentials,
      logPath: join(this.dataFolder, "logs", "mcp.log"),
      fill: (text) => this.secrets.resolve(text).text,
    }));
    this.mcpHome.catch(() => (this.mcpHome = undefined));
    return this.mcpHome;
  }
  get dataFolder(): string {
    return homePaths(this.configuration.home).root;
  }
  /** What a restart would interrupt now: replies in progress and background processes. */
  runningWork(): RunningWork {
    // What `list` would say is busy, read from the sessions themselves rather than a summary of each.
    const replies = this.storage.list().flatMap((metadata) => {
      if (metadata.archived) return [];
      const session = this.live.get(metadata.id);
      const busy = session
        ? ["running", "queued", "stopping"].includes(session.status) || session.asking || session.waitingForSlot
        : metadata.queued !== undefined;
      return busy ? [{ session: metadata.id, title: metadata.title ?? "New session" }] : [];
    });
    const processes = this.runningProcesses().processes.map((p) => ({
      session: p.sessionId,
      title: p.session.title ?? "New session",
      name: p.title || p.command,
    }));
    return { replies, processes };
  }

  // ---- Hold -----------------------------------------------------------------------------------

  /** The person answers a hold request: allowing it switches `hold:<extension>` on in the agent. */
  answerHold(id: string, allow: unknown): void {
    this.holds.answer(id, allow);
  }
  /** The person lets go of a hold: the session unloads when idle. The agent still allows it. */
  releaseHold(id: string): void {
    this.holds.release(id);
  }

  // ---- Routines -------------------------------------------------------------------------------

  listRoutines(): RoutineList {
    return { paused: this.unattendedPaused, routines: this.routines.list() };
  }
  /** Switches a routine on or off: an ordinary switch (`routine:<id>`) in the agent's own definition. */
  setRoutine(agent: string, id: string, on: unknown): Routine {
    if (!validAgentId(agent) || typeof id !== "string" || typeof on !== "boolean") throw new RuntimeError("invalid-input");
    if (
      !this.runs
        .routineAgents()
        .find((p) => p.id === agent)
        ?.routines.some((r) => r.id === id)
    )
      throw new RuntimeError("not-found");
    this.agents.setSwitch(agent, switchName("routine", id), on);
    if (on) this.routines.switchedOn(agent, id);
    return this.routines.list().find((r) => r.agent.id === agent && r.id === id)!;
  }
  /** Run now, with the person watching. */
  runRoutine(agent: string, id: string): Promise<void> {
    if (!this.accepting) throw new RuntimeError("closed");
    if (!validAgentId(agent) || typeof id !== "string") throw new RuntimeError("invalid-input");
    return this.routines.runNow(agent, id);
  }

  // ---- Schedules ------------------------------------------------------------------------------

  /** Every schedule, with what a list needs of its session, and whether all are paused. */
  listSchedules(): ScheduleList {
    const sessions = new Map(this.storage.list().map((metadata) => [metadata.id, metadata]));
    return {
      paused: this.unattendedPaused,
      schedules: this.schedules.list().flatMap((schedule) => {
        const metadata = sessions.get(schedule.sessionId);
        if (!metadata) return [];
        const { title, agent } = this.summary(metadata, this.live.get(metadata.id));
        return [{ ...schedule, session: { ...(title ? { title } : {}), agent } }];
      }),
    };
  }
  /** A schedule the person added, to a session given by `sessionId`. */
  addSchedule(input: ScheduleInput) {
    if (!input || typeof input !== "object" || typeof input.sessionId !== "string") throw new RuntimeError("invalid-input");
    validateId(input.sessionId);
    const { sessionId, ...rest } = input;
    return this.schedules.add(sessionId, rest, "person");
  }
  updateSchedule(id: string, input: ScheduleInput) {
    return this.schedules.update(id, input);
  }
  removeSchedule(id: string): void {
    this.schedules.remove(id);
  }
  /** Run now, with the person watching; refused while the session is busy. */
  runSchedule(id: string): Promise<void> {
    if (!this.accepting) throw new RuntimeError("closed");
    return this.schedules.runNow(id);
  }
  /**
   * The minute check: the clock delivers what is due, then waiting wakes are looked at. Overlapping
   * calls share one pass.
   */
  checkWakes(): Promise<void> {
    if (!this.accepting) return Promise.resolve();
    return (this.checking ??= (async () => {
      await this.schedules.check();
      await this.routines.check();
      await this.holds.keep();
      await this.wakes.drain();
    })().finally(() => (this.checking = undefined)));
  }
  async shutdown(): Promise<void> {
    this.accepting = false;
    clearInterval(this.sweeper);
    if (this.ticker) clearInterval(this.ticker);
    this.unwatchAgents();
    this.schedules.shutdown();
    const results = await Promise.allSettled([
      this.checking?.catch(() => {}).then(() => this.wakes.shutdown()) ?? this.wakes.shutdown(),
      this.agents.shutdown(),
      this.processes.shutdown(),
      ...[...this.live.keys()].map((id) => this.stop(id)),
    ]);
    const failed = results.find((result) => result.status === "rejected");
    if (failed?.status === "rejected") throw runtimeError(failed.reason, "execution");
  }

  // ---- One session, by id ------------------------------------------------------------------------

  /** Everything about a session except its history: status, model, queue and what extensions show. */
  session(id: string): SessionDoc {
    return this.get(id).doc();
  }
  /** The live document: session state, the items in flight and what running tools reported. */
  liveDoc(id: string): LiveDoc {
    return this.get(id).liveDoc();
  }
  /** Finalized items on the session's active branch, read straight from Pi's session. */
  items(id: string, options: { before?: string; after?: string; limit?: number }): ItemsPage {
    return this.get(id).page(options);
  }
  image(id: string, itemId: string, part: number) {
    return this.get(id).image(itemId, part);
  }
  text(id: string, itemId: string, part: number, offset: number): PartPage {
    return this.get(id).text(itemId, part, offset);
  }
  /** A connection's live view of the session, and the invalidations that say when to ask it for more. */
  observeLive(id: string): { view: LiveView; events: AsyncIterableIterator<SessionChange> & { close(): void } } {
    return this.get(id).observe();
  }
  /** An extension component's `host.call`: a function of its own placement, and its result. */
  call(id: string, point: string, key: string, name: string, data?: Json): Promise<Json | undefined> {
    return this.get(id).call(point, key, name, data);
  }
  /** An extension component's `host.line`: an open line to its own placement. */
  line(id: string, point: string, key: string, name: string, line: Line) {
    return this.get(id).line(point, key, name, line);
  }
  /** An extension component's `host.file`: the path of a file in the folder its own placement named. */
  file(id: string, point: string, key: string, path: string): string {
    return this.get(id).file(point, key, path);
  }
  /** An extension component's `host.put`: a file written into the folder its own placement named. */
  put(id: string, point: string, key: string, path: string, body: Readable): Promise<number> {
    return this.get(id).put(point, key, path, body);
  }
  /** Answer a question an extension asked through Pi's `ctx.ui`. */
  answer(id: string, dialogId: string, answer: string | boolean | null): void {
    this.get(id).answer(dialogId, answer);
  }
  /** Send a prompt: it runs now if a run slot is free, else it waits for one. */
  start(id: string, text: string, attachments: readonly string[] = []): RunHandle {
    validateText(text);
    if (!this.accepting) throw new RuntimeError("closed");
    const run = this.get(id).start(this.withAttachments(id, text, attachments));
    this.children.told(id, text);
    return run;
  }
  /**
   * Sends one of the person's messages again, edited: Pi's tree navigation moves the session to just
   * before it, then the new text goes as any message does. What followed stays as another version.
   */
  async edit(id: string, entryId: string, text: string, attachments: readonly string[] = []): Promise<RunHandle> {
    validateText(text);
    validateEntryId(entryId);
    if (!this.accepting) throw new RuntimeError("closed");
    await this.ensure(id);
    const session = this.get(id);
    const entry = session.entryOf(entryId);
    if (entry?.type !== "message" || entry.message.role !== "user") throw new RuntimeError("not-found");
    const message = this.withAttachments(id, text, attachments);
    await session.navigate(entryId, false);
    return session.start(message);
  }
  /**
   * Shows another version of one of the person's messages: the session moves to the newest point
   * of what followed that version.
   */
  async branch(id: string, entryId: string): Promise<SessionDoc> {
    validateEntryId(entryId);
    await this.ensure(id);
    const session = this.get(id);
    const leaf = session.latestUnder(entryId);
    if (!leaf) throw new RuntimeError("not-found");
    await session.navigate(leaf, true);
    return session.doc();
  }
  /** Steer or follow up a running session. */
  async queue(id: string, text: string, kind: "steer" | "follow-up", attachments: readonly string[] = []): Promise<"queued" | "handled"> {
    validateText(text);
    if (kind !== "steer" && kind !== "follow-up") throw new RuntimeError("invalid-input");
    const outcome = await this.get(id).queue(this.withAttachments(id, text, attachments), kind);
    this.children.told(id, text);
    return outcome;
  }

  // ---- Attachments ----------------------------------------------------------------------------

  /** Stores a file a person attaches to a message in the session's `files/` folder; returns its stored name. */
  async attach(id: string, name: string, body: Readable): Promise<{ name: string; size: number }> {
    validateId(id);
    const metadata = this.storage.read(id);
    if (metadata.archived) throw new RuntimeError("busy");
    return saveAttachment(this.storage.directory(id), name, body);
  }
  /** The session's files folder, in its folders too: what the person attached and what the agent made there, newest first. */
  files(id: string): SessionFile[] {
    validateId(id);
    const metadata = this.storage.read(id);
    const directory = this.storage.directory(id);
    const uploads = uploadedNames(directory);
    let sent: Set<string> | undefined;
    if (uploads.size || !metadata.tracksUploads) {
      const session = this.live.get(id);
      if (session?.ready && !session.readOnly) sent = session.sentFiles();
      else {
        // A damaged transcript cannot establish which uploads were sent. Still list agent files.
        try {
          const transcript = this.storage.validateHistory(metadata);
          if (transcript) sent = sentAttachmentNames(directory, SessionManager.open(transcript, directory).getEntries());
        } catch {
          // Leave the uploads hidden until a valid transcript can confirm them.
        }
      }
    }
    return filesIn(directory)
      .filter(({ path }) => !uploads.has(path) || sent?.has(path))
      .map(({ path, stats }) => ({
        name: path,
        size: stats.size,
        modified: stats.mtime.toISOString(),
        by: sent?.has(path) ? ("you" as const) : metadata.tracksUploads ? ("agent" as const) : undefined,
      }))
      .sort((a, b) => b.modified.localeCompare(a.modified))
      .slice(0, 200);
  }
  /** The path of a file of this session (`name`, or `folder/…/name`), to be served as inert data. */
  attachment(id: string, name: string): string {
    validateId(id);
    this.storage.read(id);
    const path = attachmentPath(this.storage.directory(id), name);
    if (!path) throw new RuntimeError("not-found");
    return path;
  }
  private withAttachments(id: string, text: string, attachments: readonly string[]): string {
    if (!attachments.length) return text;
    const placed = placeAttachments(this.storage.directory(id), text, attachments);
    validateText(placed);
    return placed;
  }
  /**
   * The person's Stop. A child still working on what its parent asked is stopped as its parent
   * could stop it: what it started stops too, and the parent gets a note of it.
   */
  cancel(id: string): Promise<void> {
    return this.children.stoppedByPerson(id) ?? this.get(id).cancel();
  }
}

export type { RuntimeConfiguration } from "./configuration.js";
export type { RunHandle, RunResult, SessionStatus, SessionSummary } from "./session.js";
export { RuntimeError } from "./errors.js";
export type { SessionChange } from "./observation.js";
