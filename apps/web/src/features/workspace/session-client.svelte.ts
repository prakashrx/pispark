import { SvelteMap } from "svelte/reactivity";
import { retryDelay, workspaceEvents } from "./live-stream";
import { getContext, setContext } from "svelte";
import type { Catalog, FolderListing, HostSettings, SessionDoc, SessionInfo } from "../../../../server/src/contract/protocol";
import type { ModelChoice } from "../../../../server/src/contract/provider-protocol";
import type { ThinkingLevel } from "../../../../server/src/contract/agent-protocol";
import { sessionName, sessionRoute, sessionState, type CommandUncertaintyKind } from "./session-presentation";
import { attention } from "../../shell/attention.svelte";
import { Session } from "./session.svelte";
import { CommandFailed, CommandGone, CommandUncertainty, Transport } from "./transport";
import { Attachments, BLOCKED } from "./attachments.svelte";
import { SecretsClient } from "../secrets/secrets-client.svelte";
import { ProviderClient } from "../settings/provider-client.svelte";
import { AgentClient } from "../agent/agent-client.svelte";
import { ScheduleClient } from "../schedules/schedule-client.svelte";
import { ProcessClient, RoutineClient } from "../background/background-client.svelte";
import { HostClient } from "../about/host-client.svelte";
import { RemoteClient } from "../remote/remote-client.svelte";
import { go, type Route } from "../../routes";
import { router } from "../../shell/router.svelte";
const context = Symbol("session-client");

/** How many sessions stay in memory as they were last shown, so opening one again shows it at once. */
const KEPT = 8;

/**
 * The app around the sessions: the session list, which session is open, starting a new one, and PiSpark's
 * settings. Each session that has been opened is a `Session`, which owns everything about it.
 */
export class SessionClient {
  readonly phoneList = { query: "", top: 0 };
  readonly providers = new ProviderClient();
  /** Secrets by name, read when something shows them. */
  readonly secrets = new SecretsClient();
  readonly agents = new AgentClient();
  catalog = $state<Catalog>({ home: "", recentFolders: [], folder: "", separator: "/" });
  /** PiSpark's own settings; undefined until loaded. */
  settings = $state<HostSettings>();
  catalogLoading = $state(true);
  catalogError = $state(false);
  sessions = $state<SessionInfo[]>([]);
  /** How many sessions are archived, and which, once the Archived list has been opened. */
  archivedCount = $state(0);
  archived = $state<SessionInfo[]>();
  /** The session on screen, as the address names it. */
  current = $state<Session>();
  get selected(): string {
    return this.current?.id ?? "";
  }
  /**
   * The app the address names: its own session once the server has said which it is, or why it
   * could not be opened.
   */
  app = $state<{ agent: string; session?: string; failed?: string; why?: string }>();
  /** The page each app was last on, so the way back from a session an app started returns there. */
  private readonly appPages = new Map<string, string | undefined>();
  /** An app's page came on screen. */
  appShown(agent: string, view: string | undefined) {
    this.appPages.set(agent, view);
  }
  /** Where a session's own screen is left for: an app's own session is the app, on the page it was last on. */
  backTo(session: SessionInfo): Route {
    const view = session.app ? this.appPages.get(session.agent.id) : undefined;
    return session.app ? { name: "app", id: session.agent.id, ...(view ? { view } : {}) } : { name: "session", id: session.id };
  }
  /** The server as a whole: "Loading", "Connected" or "Disconnected". */
  private backend = $state("Loading");
  /** The list is read again every few seconds, so a lost server is being retried. */
  retrying = $state(false);
  /** The sessions that needed you at the last read, to nudge only when one starts needing you. */
  private needing?: Set<string>;
  /** The server can't be reached: the app-wide banner says so, once, for every screen. */
  get unreachable(): boolean {
    return this.backend === "Disconnected";
  }
  /** What the shell shows: the open session's connection once the server is reached. */
  get connection(): string {
    return this.backend === "Connected" && this.current ? this.current.connection : this.backend;
  }
  /** What went wrong, for the workspace's banner: an action that failed, or the connection that was lost. */
  error = $state("");
  errorKind = $state<CommandUncertaintyKind>();
  /** The error is about the connection, not an action: it goes once the workspace is connected again. */
  private errorIsConnection = false;
  listNotice = $state("");
  /** A new session is being created. */
  private asking = $state(false);
  /** Something is being sent; the composers wait. */
  get busy(): boolean {
    return this.asking || !!this.current?.sending;
  }
  private readonly transport = new Transport();
  /** Every schedule, read with the session list. */
  readonly schedules = new ScheduleClient(this.transport);
  readonly routines = new RoutineClient(this.transport);
  readonly processes = new ProcessClient(this.transport);
  /** This PiSpark and its updates; after an update restart, the window reconnects by itself. */
  readonly host = new HostClient(this.transport, () => this.reconnect());
  readonly remote = new RemoteClient(this.transport);
  /** Sessions that have been opened, least recently shown first. */
  private readonly opened = new Map<string, Session>();
  /** Sessions a component opened among those its session started: kept while listed, so each stays one object. */
  private readonly helpers = new Map<string, Session>();
  private disposed = false;
  /** Settles once the first session list has been read (or couldn't be): a session's row says whether the server must load it. */
  private listedDone!: () => void;
  private readonly listed = new Promise<void>((resolve) => (this.listedDone = resolve));
  /** The latest select or leave; an earlier one that is still waiting gives way. */
  private choosing = 0;
  /** A full read now and then, in case a change was missed; changes themselves come on the workspace stream. */
  private refreshTimer?: ReturnType<typeof setInterval>;
  private following?: AbortController;
  private refreshing = false;
  /** The first reads are on their way: the stream's first `ready` needn't read again. */
  private fresh = false;
  private mounting = false;
  private offline = () => this.current?.offline();
  private online = () => this.reconnect();
  private beforeUnload = (event: BeforeUnloadEvent) => {
    if (this.agents.unsaved) {
      event.preventDefault();
      event.returnValue = "";
    }
  };
  /** Something asked of the workspace did not work: said where the workspace says such things. */
  report(error: unknown): void {
    this.fail(error);
  }
  /** The person closed the banner, or something new starts: no error shows. */
  clearError() {
    this.error = "";
    this.errorKind = undefined;
    this.errorIsConnection = false;
  }
  /** An action couldn't be done, in the workspace's own words: said until closed or something new starts. */
  private say(message: string) {
    this.clearError();
    this.error = message;
  }
  /** The connection was lost: said until the workspace is connected again. */
  private lost(message: string) {
    this.error = message;
    this.errorKind = undefined;
    this.errorIsConnection = true;
  }
  /** The server answered: connected, no longer retrying, and a lost-connection error is over. */
  private connected() {
    this.backend = "Connected";
    this.retrying = false;
    if (this.errorIsConnection) this.clearError();
  }
  private fail(error: unknown) {
    // A command the server no longer knows no longer runs; there is nothing to warn about.
    if (error instanceof CommandGone) return this.clearError();
    this.errorIsConnection = false;
    // A model that can't be used says why in the server's words: no default, or which model is gone.
    this.error =
      error instanceof CommandFailed && error.code === "model-unavailable" && error.detail ? error.detail : (error as Error).message;
    this.errorKind = error instanceof CommandUncertainty ? error.kind : undefined;
  }

  async mount() {
    if (this.mounting || this.disposed) return;
    this.mounting = true;
    this.backend = "Loading";
    this.clearError();
    // Everything the workspace needs is asked for at once: over a slow link each wait costs a round trip.
    void this.providers.refresh({ usable: true });
    void this.agents.refresh();
    window.addEventListener("beforeunload", this.beforeUnload);
    window.addEventListener("offline", this.offline);
    window.addEventListener("online", this.online);
    this.catalogLoading = true;
    this.catalogError = false;
    // The live stream opens before the first reads, so what changes while they are on their way is
    // told; its first `ready` then doesn't read it all again.
    this.fresh = true;
    this.follow();
    try {
      void this.transport
        .json<HostSettings>("/api/settings")
        .then((settings) => (this.settings = settings))
        .catch(() => {});
      const [catalog] = await Promise.all([this.transport.json<Catalog>("/api/catalog"), this.refresh()]);
      this.catalog = catalog;
      this.catalogLoading = false;
      this.listedDone();
      this.connected();
      this.refreshTimer ??= setInterval(() => void this.poll(), 60_000);
    } catch {
      this.following?.abort();
      this.following = undefined;
      this.listedDone();
      if (!this.disposed) {
        this.backend = "Disconnected";
        this.lost("Backend unavailable. Drafts have not been sent.");
        this.catalogError = this.catalogLoading;
      }
    } finally {
      this.catalogLoading = false;
      this.mounting = false;
    }
  }
  /** Everything the workspace shows: the session list, then schedules, routines, processes and the host. */
  async refresh() {
    for (const store of [this.schedules, this.routines, this.processes, this.host]) void store.refresh().catch(() => {});
    await this.refreshList();
  }
  /**
   * Follows the workspace stream: on `ready` everything is read once, then only what changed. If the
   * stream is lost, a read says whether the server is there, and it follows on again shortly.
   */
  private follow() {
    this.following?.abort();
    const source = new AbortController();
    this.following = source;
    void (async () => {
      let failures = 0;
      while (!source.signal.aborted && !this.disposed) {
        let received = false;
        try {
          for await (const event of workspaceEvents(source.signal)) {
            if (source.signal.aborted) return;
            received = true;
            failures = 0;
            if (event.type === "ready" && this.fresh) this.fresh = false;
            else if (event.type === "ready") await this.poll();
            else await this.changed(event.areas);
          }
        } catch {
          /* lost: read once below to say whether the server is there, then follow on */
        }
        // A stream that ended before its `ready`: the next one reads everything.
        this.fresh = false;
        if (source.signal.aborted || this.disposed) return;
        // The server ends the stream after a while on purpose: follow on at once.
        if (received) continue;
        await this.poll();
        await new Promise((resolve) => setTimeout(resolve, retryDelay(++failures)));
      }
    })();
  }
  private async changed(areas: readonly string[]) {
    try {
      if (areas.includes("sessions")) await this.refreshList();
      if (areas.includes("agents")) void this.agents.refresh().catch(() => {});
      if (areas.includes("schedules")) void this.schedules.refresh().catch(() => {});
      if (areas.includes("routines")) void this.routines.refresh().catch(() => {});
      if (areas.includes("processes")) void this.processes.refresh().catch(() => {});
      if (areas.includes("host")) void this.host.refresh().catch(() => {});
      this.connected();
    } catch {
      /* the next change or the safety read tries again */
    }
  }
  private async refreshList() {
    const result = await this.transport.json<{
      sessions: SessionInfo[];
      truncated: boolean;
      unreadable?: number;
      archived?: number;
    }>("/api/sessions");
    this.sessions = result.sessions;
    this.archivedCount = result.archived ?? 0;
    this.noticeNeeds(result.sessions);
    if (this.archived && this.archived.length !== this.archivedCount) void this.loadArchived();
    const apps = new Set(this.agents.items.filter((agent) => agent.home).map((agent) => agent.id));
    if (this.agents.items.length && result.sessions.some((session) => !!session.agent.home !== apps.has(session.agent.id)))
      void this.agents.refresh();
    for (const row of result.sessions) {
      this.known(row.id)?.listed(row);
    }
    for (const id of this.helpers.keys()) if (!result.sessions.some((row) => row.id === id)) this.helpers.delete(id);
    this.listNotice = result.truncated ? "Showing your latest 256 sessions. Older sessions are still saved." : "";
    if (result.unreadable) {
      this.listNotice = [this.listNotice, `${result.unreadable} session records could not be read.`].filter(Boolean).join(" ");
    }
  }

  /** The Session object, kept from when it was last open or made now. */
  session(id: string): Session {
    const session = this.known(id) ?? this.make(id);
    // Most recently used last. A session with an unsent draft is never dropped.
    this.opened.delete(id);
    this.opened.set(id, session);
    for (const [other, kept] of this.opened) {
      if (this.opened.size <= KEPT) break;
      if (kept !== this.current && kept !== session && !kept.draft) this.opened.delete(other);
    }
    session.row = this.sessions.find((s) => s.id === id) ?? session.row;
    return session;
  }
  private known(id: string): Session | undefined {
    return this.opened.get(id) ?? this.helpers.get(id);
  }
  private make(id: string): Session {
    const session = new Session(id, this.transport, {
      changed: (session) => this.track(id, session),
      refresh: () => this.refresh(),
      roomForDraft: () => [...this.opened.values()].filter((other) => other.draft).length < 32,
      shownView: (sessionId) => {
        const route = router.route;
        if (route.name === "session" && route.id === sessionId) return route.view;
        // An app shows a page at all times: the one the address names, or its home.
        if (route.name === "app" && this.app?.session === sessionId)
          return route.view ?? this.sessions.find((each) => each.id === sessionId)?.agent.home;
        // Placed in another screen, it is on the page the part that placed it shows.
        return this.placed.get(sessionId)?.view();
      },
      showView: (sessionId, key) => {
        const route = router.route;
        if (route.name === "app" && this.app?.session === sessionId) {
          // The home page is the app's own address.
          const home = this.sessions.find((each) => each.id === sessionId)?.agent.home;
          return go({ name: "app", id: route.id, ...(key && key !== home ? { view: key } : {}) });
        }
        const placed = route.name === "session" && route.id === sessionId ? undefined : this.placed.get(sessionId);
        if (placed) return placed.show(key);
        go({ name: "session", id: sessionId, ...(key ? { view: key } : {}) });
      },
      started: (sessionId) => this.sessions.filter((each) => each.parent === sessionId && !each.forkOf),
      // Called while a component draws, so it changes nothing a drawing may not: a new object, or the one there is.
      open: (sessionId, other) => {
        if (!this.startedBy(other, sessionId)) return undefined;
        const known = this.known(other);
        if (known) return known;
        const helper = this.make(other);
        this.helpers.set(other, helper);
        return helper;
      },
      notice: (message) => this.say(message),
      lost: (message) => this.lost(message),
    });
    session.row = this.sessions.find((s) => s.id === id);
    return session;
  }
  /** Whether `owner` started the session `id`, itself or through a session it started. */
  private startedBy(id: string, owner: string): boolean {
    let at = this.sessions.find((each) => each.id === id);
    for (let depth = 0; at?.parent && !at.forkOf && depth < 16; depth++) {
      if (at.parent === owner) return true;
      const parent = at.parent;
      at = this.sessions.find((each) => each.id === parent);
    }
    return false;
  }
  /** Opens a session: it shows at once as it was last seen, and the live stream brings it up to date. */
  async select(id: string) {
    const choice = ++this.choosing;
    await this.listed;
    if (choice !== this.choosing || this.disposed) return;
    const session = this.session(id);
    if (attention.nudge?.id === id) attention.dismissNudge();
    if (this.current === session) return;
    this.current?.hide();
    this.current = session;
    await session.show();
  }
  /** Goes to a session's screen. */
  open(id: string) {
    go({ name: "session", id });
  }
  /** No session is on screen: stop following the one that was. It shows at once when opened again. */
  leave() {
    this.choosing++;
    this.app = undefined;
    this.current?.hide();
    this.current = undefined;
  }
  /** Keep the session list's row in step with what the open session reports. */
  private track(id: string, session: SessionDoc) {
    const row = this.sessions.find((s) => s.id === id);
    const next = {
      title: session.title,
      hasHistory: session.hasHistory,
      status: session.status,
      interrupted: session.interrupted,
      agent: session.agent,
      agentChanged: session.agentChanged,
      waiting: session.waiting,
      queued: session.queued,
    };
    if (
      row &&
      JSON.stringify(next) !==
        JSON.stringify({
          title: row.title,
          hasHistory: row.hasHistory,
          status: row.status,
          interrupted: row.interrupted,
          agent: row.agent,
          agentChanged: row.agentChanged,
          waiting: row.waiting,
          queued: row.queued,
        })
    )
      this.sessions = this.sessions.map((s) => (s.id === id ? { ...s, ...next } : s));
  }
  /** Saves a settings change; rejects when the server refused it. */
  async saveSettings(settings: Partial<HostSettings>): Promise<void> {
    this.settings = await this.transport.json<HostSettings>("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(settings),
    });
  }
  /** Reads the list again; a failure means the server can't be reached (unless an update is restarting it). */
  private async poll() {
    if (this.refreshing || this.disposed) return;
    this.refreshing = true;
    try {
      await this.refresh();
      this.connected();
    } catch {
      if (!this.host.restarting) {
        this.backend = "Disconnected";
        this.retrying = true;
      }
    } finally {
      this.refreshing = false;
    }
  }
  reconnect() {
    // Back online, or the server is back: follow the workspace again now, not after a retry's wait.
    if (this.following) this.follow();
    if (this.refreshTimer) void this.poll();
    if (this.current) void this.current.reconnect();
    else if (!this.refreshTimer) void this.mount();
  }
  /** What one folder on the host holds, by name, for completing a path as it is typed. */
  folder(path: string, files = false): Promise<FolderListing> {
    return this.transport.json<FolderListing>(`/api/folders?path=${encodeURIComponent(path)}${files ? "&files" : ""}`, undefined, {
      limit: 512 * 1024,
      timeout: 8000,
    });
  }
  /** New session's draft and choices, kept while the person looks elsewhere. */
  askDraft = $state("");
  /** Counts edits to the draft, so a start clears only the draft it sent, not a newer edit. */
  private askRevision = 0;
  editAskDraft(text: string) {
    this.askRevision++;
    this.askDraft = text;
  }
  /** The working folder; empty until the catalog names a default. */
  askFolder = $state("");
  /** The model as `{ provider, id }` JSON; empty for the agent's model, or else the default. */
  askModel = $state("");
  /** The thinking level picked for the next session; empty for the agent's, or else the model's own. */
  askThinking = $state<ThinkingLevel | "">("");
  /** Files added to the new session's draft. They wait in the browser: the session starts on Send. */
  readonly askAttachments = new Attachments();
  /** Starts a new session with a first message, in `folder` or, without one, in its project agent's. */
  async ask(text: string, folder: string | undefined, model?: ModelChoice, agent?: string, thinking?: ThinkingLevel): Promise<boolean> {
    if (this.busy || !text.trim()) return false;
    const placed = this.askAttachments.placed(text);
    if (placed.length && this.askAttachments.blocked === "failed") {
      this.say(BLOCKED.failed);
      return false;
    }
    this.asking = true;
    this.clearError();
    const revision = this.askRevision;
    let id: string | undefined;
    try {
      const created = await this.transport.run({
        type: "create",
        ...(folder?.trim() ? { folder: folder.trim() } : {}),
        ...(model ? { model } : {}),
        ...(thinking ? { thinking } : {}),
        ...(agent ? { agent } : {}),
      });
      id = created.sessionId!;
      await this.refresh();
      // New recent folders for the picker.
      void this.transport
        .json<Catalog>("/api/catalog")
        .then((catalog) => (this.catalog = catalog))
        .catch(() => {});
      await this.select(id);
      // Ask's files go to the new session now, then the first message names them.
      if (placed.length && !(await this.askAttachments.uploadAll(placed, id)))
        throw new Error(`An attachment could not be uploaded: ${this.askAttachments.why(placed)}.`);
      const outgoing = placed.length ? this.askAttachments.outgoing(text) : { text, attachments: [] };
      const receipt = await this.transport.submit({
        type: "start",
        sessionId: id,
        text: outgoing.text,
        ...(outgoing.attachments.length ? { attachments: outgoing.attachments } : {}),
      });
      if (receipt.error) throw new CommandFailed(receipt.error);
      this.askAttachments.sent(placed);
      const session = this.session(id);
      void this.transport.settled(receipt, true).catch((error) => {
        if (!this.disposed) session.fail(error);
      });
      if (revision === this.askRevision) this.askDraft = "";
      go({ name: "session", id });
      return true;
    } catch (error) {
      // The session exists: show it with its failure. The draft stays on New session.
      if (id) {
        this.session(id).fail(error);
        go({ name: "session", id });
      } else {
        this.fail(error);
        this.error = `New session: ${this.error}`;
      }
      return false;
    } finally {
      this.asking = false;
    }
  }
  /**
   * An app's own session: the one in the list or, with none there, the one the server chooses (it
   * makes one the first time). No message is sent.
   */
  async appSession(agent: string): Promise<string> {
    await this.listed;
    const known = this.sessions.find((session) => session.app && session.agent.id === agent)?.id;
    if (known) return known;
    const id = (await this.transport.run({ type: "app", agent })).sessionId!;
    await this.refresh();
    return id;
  }
  /**
   * The conversation an app is built in (the `build` command): a session of `builder` in the
   * folder of the app's draft, which the server finds or makes. No message is sent.
   */
  async buildSession(builder: string, what: { name: string } | { app: string }): Promise<string> {
    const id = (await this.transport.run({ type: "build", builder, ...what })).sessionId!;
    await Promise.all([this.refresh(), this.agents.refresh()]);
    return id;
  }
  /** Apps a component placed in another screen, by their own session: the page each is on there. */
  private readonly placed = new SvelteMap<string, { view(): string | undefined; show(key?: string): void }>();
  /** An app is placed in another screen: its pages change there, not at an address. Returns what to call when it leaves. */
  place(sessionId: string, part: { view(): string | undefined; show(key?: string): void }): () => void {
    this.placed.set(sessionId, part);
    return () => {
      if (this.placed.get(sessionId) === part) this.placed.delete(sessionId);
    };
  }
  /** An app comes on screen at its own address, showing its home page or the one the address names. */
  async openApp(agent: string): Promise<void> {
    if (this.app?.agent === agent && this.app.session && this.current?.id === this.app.session) return;
    const choice = ++this.choosing;
    this.app = { agent };
    try {
      const id = await this.appSession(agent);
      if (choice !== this.choosing || this.disposed) return;
      this.app = { agent, session: id };
      await this.select(id);
    } catch (error) {
      if (choice !== this.choosing || this.disposed) return;
      this.current?.hide();
      this.current = undefined;
      const why = (error as { detail?: string }).detail;
      this.app = { agent, failed: (error as Error).message || "It could not be opened.", ...(why ? { why } : {}) };
    }
  }
  /** The archived sessions, newest first. */
  async loadArchived(): Promise<void> {
    const result = await this.transport.json<{ sessions: SessionInfo[] }>("/api/sessions?archived");
    this.archived = result.sessions.reverse();
  }
  /** Puts a session away: it unloads and leaves the list. If it was open, no session is. Undo restores it. */
  /** A person looked at a session: it's read, on every device. */
  async seen(id: string) {
    await this.transport.run({ type: "seen", sessionId: id }).catch(() => {});
    await this.refreshList().catch(() => {});
  }
  /** A person names a session; it keeps that name. Throws so the field can say why. */
  async rename(id: string, title: string) {
    await this.transport.run({ type: "rename", sessionId: id, title });
    await this.refreshList();
  }
  /** Starts fresh from a session: a new one with its setup and no conversation, opened. The old one stays. */
  async clear(id: string): Promise<boolean> {
    this.clearError();
    try {
      const { sessionId } = await this.transport.run({ type: "clear", sessionId: id });
      await this.refresh();
      if (sessionId) this.open(sessionId);
      return true;
    } catch (error) {
      this.fail(error);
      return false;
    }
  }
  async archive(id: string): Promise<boolean> {
    const row = this.sessions.find((session) => session.id === id);
    // An archived session's schedules don't run: say so, since nothing else would until it is restored.
    const timers = this.schedules.schedules.filter((x) => x.sessionId === id && x.on).length;
    const done = await this.manage("archive", id);
    if (done)
      attention.say(
        `Archived “${row ? sessionName(row) : "the session"}”${timers ? ` · its ${timers === 1 ? "schedule doesn’t" : `${timers} schedules don’t`} run while it’s archived` : ""}`,
        { label: "Undo", run: () => void this.restore(id) },
      );
    return done;
  }
  /** A session that starts needing you while you are elsewhere gets a nudge; the first read only notes them. */
  private noticeNeeds(sessions: SessionInfo[]) {
    const now = new Set(sessions.filter((session) => sessionState(session) === "needs-you").map((session) => session.id));
    if (this.needing)
      for (const id of now) {
        if (this.needing.has(id) || id === this.current?.id) continue;
        const row = sessions.find((session) => session.id === id)!;
        attention.needsYou(id, sessionName(row), row.agent.name, row.question, sessionRoute(row));
      }
    this.needing = now;
    if (attention.nudge && !now.has(attention.nudge.id)) attention.dismissNudge();
  }
  /** Stops a session's run, such as one this session started, without opening it. */
  async stop(id: string): Promise<boolean> {
    this.clearError();
    try {
      await this.transport.run({ type: "cancel", sessionId: id });
      return true;
    } catch (error) {
      this.fail(error);
      return false;
    }
  }
  /**
   * An extension asked to keep a session loaded: allow it (for the session's agent) or not now.
   * Or let go of a hold. The list is read again so the session's marks follow.
   */
  async hold(id: string, type: "allow-hold" | "deny-hold" | "release-hold"): Promise<boolean> {
    this.clearError();
    try {
      await this.transport.run({ type, sessionId: id });
      await this.refresh();
      return true;
    } catch (error) {
      this.fail(error);
      return false;
    }
  }
  restore(id: string): Promise<boolean> {
    return this.manage("restore", id);
  }
  /** Deletes an archived session for good. */
  delete(id: string): Promise<boolean> {
    return this.manage("delete", id);
  }
  private async manage(type: "archive" | "restore" | "delete", id: string): Promise<boolean> {
    this.clearError();
    const open = this.opened.get(id);
    // The server closes an archived session's stream: stop following it first.
    if (type === "archive") open?.hide();
    try {
      await this.transport.run({ type, sessionId: id });
    } catch (error) {
      this.fail(error);
      if (open && open === this.current) void open.show();
      return false;
    }
    if (type !== "restore") {
      if (open && open === this.current) {
        this.current = undefined;
        go({ name: "home" });
      }
      this.opened.delete(id);
      this.helpers.delete(id);
    }
    await this.refresh();
    if (this.archived) await this.loadArchived();
    return true;
  }
  dispose() {
    this.host.dispose();
    this.providers.dispose();
    this.disposed = true;
    for (const session of [...this.opened.values(), ...this.helpers.values()]) session.hide();
    this.transport.close();
    clearInterval(this.refreshTimer);
    this.following?.abort();
    window.removeEventListener("beforeunload", this.beforeUnload);
    window.removeEventListener("offline", this.offline);
    window.removeEventListener("online", this.online);
  }
}
export function provideSessions() {
  const client = new SessionClient();
  setContext(context, client);
  return client;
}
export function useSessions(): SessionClient {
  return getContext(context);
}

const sessionContext = Symbol("session-session");
/** Gives one session to everything that draws it. */
export function provideSession(session: Session) {
  setContext(sessionContext, session);
  return session;
}
/** The session this component is drawing. */
export function useSession(): Session {
  return getContext(sessionContext);
}
