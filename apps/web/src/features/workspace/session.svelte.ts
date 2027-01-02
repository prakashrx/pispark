import { untrack } from "svelte";
import { createSubscriber } from "svelte/reactivity";
import type { ThinkingLevel } from "../../../../server/src/contract/agent-protocol";
import type { Json } from "../../../../server/src/contract/stream-ops";
import type { Session as ComponentSession } from "../../../../server/src/contract/extension";
import type {
  CallRequest,
  CallResponse,
  CompactKeep,
  ExtensionContribution,
  Item,
  PartPage,
  Receipt,
  SessionDoc,
  SessionInfo,
  ToolProgress,
  SessionFile,
} from "../../../../server/src/contract/protocol";
import type { CommandUncertaintyKind } from "./session-presentation";
import { contributionsFor } from "./extension-views";
import { LiveSession } from "./live-session.svelte";
import { Retry, liveEvents } from "./live-stream";
import { CommandFailed, CommandGone, CommandUncertainty, RequestFailed, type Transport } from "./transport";
import { Attachments, BLOCKED } from "./attachments.svelte";

/** Why a component's `host.put` was refused, in words for its author. */
const PUT_REFUSED: Record<string, string> = {
  "not-found": "This placement named no folder (files), or it is gone.",
  unsupported: "This placement's folder is for reading: offer it with writable: true.",
  "invalid-input": "The path must name a file inside the folder, in a folder that is there.",
  limit: "The file is larger than 100 MB.",
};

/** Nothing runs or waits in it: it has said what it had to say. */
const atRest = (session: SessionDoc) => (session.status === "idle" || session.status === "error") && !session.queued && !session.waiting;

/** How long a session that was Live may take to follow on before it says it is reconnecting. */
const QUIET_MS = 2000;

/** What a session needs from the app that holds it. */
export interface SessionHost {
  /** The session reported new state: the session list keeps its row in step. */
  changed(session: SessionDoc): void;
  /** Read the session list again. */
  refresh(): Promise<void>;
  /** Whether one more session may hold an unsent draft. */
  roomForDraft(): boolean;
  /** Something to say that is not about this session alone. */
  notice(message: string): void;
  /** The connection was lost: said until the workspace is connected again. */
  lost(message: string): void;
  /** The key of the view of a session that the address says shows; none for its conversation alone. */
  shownView(sessionId: string): string | undefined;
  /** Goes to a view of a session, or back to its conversation alone (no key). */
  showView(sessionId: string, key?: string): void;
  /** The sessions a session started that are listed, as the session list has them. */
  started(sessionId: string): SessionInfo[];
  /** The object of a session that `sessionId` started, itself or through one it started; none for any other. */
  open(sessionId: string, id: string): Session | undefined;
}

/**
 * One session in the browser: the web's counterpart of the server's `Session`. It holds what the session
 * is doing now (its state, its items as they stream, what running tools report), follows it live
 * while it is on screen, and has the actions a person can take.
 *
 * Every view of a session is given this object and nothing else: PiSpark's own conversation, and
 * the views extensions offer. The members up to `open` are what a view may rely on.
 */
/** A session as the page holds it; what a component is given of it is `ComponentSession` (`contract/extension.ts`). */
export class Session implements ComponentSession {
  /** Reading position across workspace screens. Undefined follows the live end. */
  readingTop?: number;
  /** Everything about the session except its history: status, title, model, queue, what extensions show. */
  get doc(): SessionDoc | undefined {
    this.read();
    return this.live.doc?.session;
  }
  /** The session as the list knows it, until its own state has arrived. */
  get info(): SessionInfo | undefined {
    return this.doc ?? this.row;
  }
  /** Everything in order, oldest first: saved items, then what is still being written. */
  get items(): Item[] {
    this.read();
    return this.live.items;
  }
  /** Older items exist than the ones read so far (`loadEarlier`). */
  get more(): boolean {
    return this.live.more;
  }
  /** What running tools have reported so far, by call id. */
  get progress(): Record<string, ToolProgress> {
    return this.live.doc?.progress ?? {};
  }
  /**
   * "Live" while the session is followed; otherwise why not ("Reconnecting", "Disconnected", …).
   * "Resuming" is the first moment after a break: nothing is said yet, but nothing can be sent.
   */
  connection = $state("Connected");
  /** Its live state has not arrived yet; its messages may already show. */
  opening = $state(true);
  /** What went wrong with the last thing asked of this session, in words. */
  error = $state("");
  errorKind = $state<CommandUncertaintyKind>();
  /** The server's code for the failure, when a command failed there ("execution": the run failed). */
  errorCode = $state<string>();
  /** The unsent reply. Kept while other sessions are shown. */
  draft = $state("");
  /** A message is being handed to the server. */
  sending = $state(false);
  /**
   * One of the person's messages being edited in the reply box, to send again from just before it;
   * the draft it replaced comes back if the edit is cancelled.
   */
  editing = $state<{ entryId: string; draft: string }>();

  /** Files added to the reply draft, uploaded as they are added. */
  readonly attachments = new Attachments();
  setDraft(text: string) {
    if (text && !this.draft && !this.host.roomForDraft())
      return this.host.notice("Draft limit: clear an existing draft before starting another.");
    this.draft = text.slice(0, 65536);
    this.draftRevision++;
  }
  /** The reply box showing this session, which puts text at its cursor; absent while another session is shown. */
  private input?: { insert(text: string): void };
  /** A reply box shows this session; the function it returns says it no longer does. */
  showIn(input: { insert(text: string): void }) {
    this.input = input;
    return () => {
      if (this.input === input) this.input = undefined;
    };
  }
  /** Puts text into the reply at its cursor, over any selection, as pasting would; at the end while the reply isn't shown. */
  insert(text: string) {
    if (this.input) this.input.insert(text);
    else this.setDraft(this.draft + text);
  }
  /** Edit one of the person's messages in the reply box. */
  edit(entryId: string, text: string) {
    if (!this.editing) this.editing = { entryId, draft: this.draft };
    else this.editing.entryId = entryId;
    this.setDraft(text);
  }
  /** Stop editing: the reply box gets back what it had. */
  cancelEdit() {
    if (!this.editing) return;
    const { draft } = this.editing;
    this.editing = undefined;
    this.setDraft(draft);
  }
  /** Show another version of one of the person's messages, and what followed it. */
  async branch(entryId: string) {
    this.clearError();
    await this.command({ type: "branch", sessionId: this.id, entryId });
  }
  /**
   * Sends a message to an idle session: the given text, or the draft (cleared once it is accepted,
   * unless it changed meanwhile). Whether the server accepted it; a failure is in `error`.
   */
  async send(text?: string): Promise<boolean> {
    const message = text ?? this.draft;
    const revision = this.draftRevision;
    // After a failed reply the next message goes too: the server starts the session again first.
    if (this.sending || this.doc?.compacting || !message.trim() || !["idle", "error"].includes(this.doc?.status ?? "")) return false;
    // The draft's attachments go with it, each named where it sits; a given text carries none.
    const placed = text === undefined ? this.attachments.placed(message) : [];
    if (placed.length && this.attachments.blocked) {
      this.error = BLOCKED[this.attachments.blocked];
      return false;
    }
    const outgoing = placed.length ? this.attachments.outgoing(message) : { text: message, attachments: [] };
    // The draft being an edit of one of the person's messages, it goes again from just before that one.
    const editing = text === undefined ? this.editing : undefined;
    this.sending = true;
    this.clearError();
    try {
      const attachments = outgoing.attachments.length ? { attachments: outgoing.attachments } : {};
      const receipt = await this.transport.submit(
        editing
          ? { type: "edit", sessionId: this.id, entryId: editing.entryId, text: outgoing.text, ...attachments }
          : { type: "start", sessionId: this.id, text: outgoing.text, ...attachments },
      );
      if (receipt.error) throw new CommandFailed(receipt.error);
      if (editing && this.editing === editing) this.editing = undefined;
      if (text === undefined && this.draftRevision === revision) {
        this.draft = "";
        this.attachments.sent(placed);
      }
      this.watch(receipt);
      this.wanted();
      return true;
    } catch (error) {
      this.fail(error);
      return false;
    } finally {
      this.sending = false;
    }
  }
  /** Stops the run, or takes a message that waits for its turn off the queue. */
  async stop() {
    this.clearError();
    await this.command({ type: "cancel", sessionId: this.id });
  }
  /** Answers a question an extension is waiting on; null dismisses it. */
  async answer(dialogId: string, value: string | boolean | null) {
    await this.command({ type: "answer", sessionId: this.id, dialogId, value });
  }
  /** Reads the next older items in; `false` when that failed. */
  async loadEarlier(): Promise<boolean> {
    try {
      await this.live.loadEarlier(this.id);
      return true;
    } catch (error) {
      this.fail(error);
      return false;
    }
  }
  /** A chunk of a long text part that arrived clipped. */
  readPart(ref: { id: string; part: number }, offset: number) {
    return this.transport.json<PartPage>(`/api/sessions/${this.id}/items/${ref.id}/parts/${ref.part}?offset=${offset}`);
  }
  /**
   * Restarts the session's Pi session so agent changes apply; with a model, it runs that one from now
   * on (a read-only session whose model is gone goes on this way). The transcript is kept. While the
   * session works the reload waits for it (its document says so), and the conversation stays live.
   */
  async reload(model?: { provider: string; id: string }) {
    this.clearError();
    const status = this.doc?.status;
    if (status === "running" || status === "cancelling" || status === "queued") {
      try {
        await this.transport.run({ type: "reload", sessionId: this.id, ...(model ? { model } : {}) });
      } catch (error) {
        this.fail(error);
      }
      return;
    }
    this.source?.abort();
    this.connection = "Connecting";
    try {
      await this.transport.run({ type: "reload", sessionId: this.id, ...(model ? { model } : {}) });
      await this.host.refresh();
    } catch (error) {
      this.fail(error);
    }
    if (this.followed && !this.transport.closed) this.observe();
  }
  /** Another model or thinking level from the next reply on (waiting while one runs). Throws so the picker can say why. */
  async configure(change: { model?: { provider: string; id: string }; thinking?: ThinkingLevel }) {
    await this.transport.run({ type: "configure", sessionId: this.id, ...change });
  }
  /** Summarizes the earlier conversation: keeping recent work, or less; `focus` says what the summary must keep. */
  async compact(options: { keep?: CompactKeep; focus?: string } = {}) {
    const focus = options.focus?.trim();
    await this.transport.run({
      type: "compact",
      sessionId: this.id,
      ...(options.keep && options.keep !== "recent" ? { keep: options.keep } : {}),
      ...(focus ? { focus } : {}),
    });
  } /** A new session from this one's history: all of it, or up to and including one entry. */
  async fork(entryId?: string) {
    return (await this.transport.run({ type: "fork", sessionId: this.id, ...(entryId ? { entryId } : {}) })).sessionId;
  }
  /** The session's files: what the person attached and what the agent made (its artifacts). */
  async files(): Promise<SessionFile[]> {
    const files = (await this.transport.json<{ files?: SessionFile[] }>(`/api/sessions/${this.id}/attachments`)).files;
    return Array.isArray(files) ? files : [];
  }
  /** A person names the session; it keeps that name. Throws so the form can say why. */
  async rename(title: string) {
    await this.transport.run({ type: "rename", sessionId: this.id, title });
    await this.host.refresh();
  }
  /** Follows the session again after the connection was lost. Never sends a message again. */
  async reconnect() {
    try {
      await this.host.refresh();
      if (this.followed) await this.follow();
    } catch {
      this.connection = "Disconnected";
      this.host.lost("Reconnect failed. No prompt was resent.");
    }
  }
  /**
   * An extension component's `host.call(name, data)`: runs a function its own placement gave it
   * and resolves with the result, or rejects with the extension's own message.
   */
  async call(point: string, key: string, name: string, data?: unknown): Promise<unknown> {
    const request: CallRequest = { point, key, name, ...(data === undefined ? {} : { data: data as Json }) };
    // The extension's own error comes as an answer; the host's as a failed request. Either is its words.
    const answer = await this.transport
      .json<CallResponse>(
        `/api/sessions/${this.id}/calls`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request) },
        { timeout: 40_000 },
      )
      .catch((error: unknown): CallResponse => {
        if (error instanceof RequestFailed)
          return { error: error.code ?? "The call failed", ...(error.detail ? { detail: error.detail } : {}) };
        throw error;
      });
    if (answer.error) throw new Error(answer.detail ?? answer.error);
    return answer.result;
  }
  /** An extension component's `host.line(name, on)`: a line to its extension that stays open. What is sent before it is open waits. */
  line(point: string, key: string, name: string, on: { heard(message: unknown): void; closed?(): void }) {
    const address = new URL(`/api/sessions/${this.id}/line?${new URLSearchParams({ point, key, name })}`, location.href);
    address.protocol = address.protocol.replace("http", "ws");
    const web = new WebSocket(address);
    web.binaryType = "arraybuffer";
    const early: string[] = [];
    web.onopen = () => early.splice(0).forEach((message) => web.send(message));
    web.onmessage = ({ data }) => on.heard(typeof data === "string" ? JSON.parse(data) : data);
    web.onclose = () => on.closed?.();
    return {
      send: (message: unknown) => {
        const text = JSON.stringify(message);
        if (web.readyState === WebSocket.CONNECTING) early.push(text);
        else if (web.readyState === WebSocket.OPEN) web.send(text);
      },
      close: () => web.close(),
    };
  }
  /** An extension component's `host.file(path)`: the address of a file in the folder its placement named. */
  fileUrl(point: string, key: string, path: string): string {
    return `/api/sessions/${this.id}/files?${new URLSearchParams({ point, key, path })}`;
  }
  /**
   * An extension component's `host.put(path, data)`: writes one file into the folder its placement
   * named, in place of what is there, and resolves with its size. Rejects with why not: the
   * placement does not let it write, the path leaves the folder, or the file is too large.
   */
  async putFile(point: string, key: string, path: string, data: Blob | BufferSource | string): Promise<{ size: number }> {
    try {
      return await this.transport.json<{ size: number }>(
        this.fileUrl(point, key, path),
        { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: data },
        { timeout: 10 * 60_000 },
      );
    } catch (error) {
      if (!(error instanceof RequestFailed)) throw error;
      throw new Error(PUT_REFUSED[error.code ?? ""] ?? "The file could not be written.");
    }
  }

  // ---- What shows the session ------------------------------------------------------------------

  /** The whole views extensions offer of this session (`session.view`), in the order first offered. */
  get views(): ExtensionContribution[] {
    return contributionsFor(this.doc?.extensions, "session.view");
  }
  /**
   * The key of the view that shows with the conversation; none while the conversation shows alone.
   * It is what the address says, so Back, a reload and a link keep it. A view the address names
   * that is not offered yet shows once it is.
   */
  get shownView(): string | undefined {
    const key = this.host.shownView(this.id);
    return key && this.views.some((view) => view.key === key) ? key : undefined;
  }
  /** Shows a view, or the conversation alone (no key). */
  showView(key?: string) {
    this.host.showView(this.id, key);
  }

  // ---- The sessions it started -------------------------------------------------------------------

  /**
   * The sessions this one started that are listed, as rows: `id`, `title`, `status`, and `ask`,
   * where what each was asked stands, with its last `note`. One that answered and was not kept
   * has been put away and is no longer here.
   */
  get started(): SessionInfo[] {
    return this.host.started(this.id);
  }
  /**
   * One of the sessions this one started (or that one of those started), as an object like this
   * one: its state, its items as they stream, and send, stop and answer. While something drawn
   * reads it, it is followed as it works and read once when it is at rest. Throws for any other session.
   */
  open(id: string): Session {
    const session = this.host.open(this.id, id);
    if (!session) throw new Error("This session did not start that one.");
    return session;
  }

  // ---- For the app that holds the session --------------------------------------------------------

  /** The session's row in the session list. */
  row = $state<SessionInfo>();
  /** The session list has its row again: if it did something since, a component reading it follows it again. */
  listed(row: SessionInfo) {
    const before = this.row;
    this.row = row;
    // Loaded or unloaded by the server is not something it did.
    const works = row.status !== before?.status && !["idle", "unloaded", "error"].includes(row.status);
    if (before && (works || before.lastActivity !== row.lastActivity)) this.wanted();
    // On screen, and the server could not load it when it was last asked: it is loaded now, so it is followed again.
    // One that is only starting is not loaded yet: following it then would ask for it again each time it fails.
    if (this.inView && this.connection === "Unloaded" && row.status !== "unloaded" && row.status !== "starting") void this.follow();
  }
  /** The session's history and live document, as the server's operations keep them. */
  readonly live: LiveSession;
  /** How often each view had asked to be shown when last looked; unset until the session shows. */
  private asked?: Map<string, number>;
  private draftRevision = 0;
  /** The last draft an extension set that this session applied, so each fills the reply box once. */
  private extensionDraft?: string;
  private source?: AbortController;
  /** Runs out when "Resuming" has taken too long. */
  private quiet?: ReturnType<typeof setTimeout>;
  private unsettled?: CommandUncertainty;
  private checking?: CommandUncertainty;
  private shown = false;
  private showing = 0;
  /** Something drawn reads it while it is not on screen: a component of the session that started it. */
  private reading = false;
  /** Followed for something drawn while it is not on screen. */
  private aside = false;
  /** How many conversations of it, with the reply box, are on screen inside another session's screen. */
  private attended = 0;
  /** On screen: its own screen, or a conversation of it with the reply box placed in another's. */
  private get inView(): boolean {
    return this.shown || this.attended > 0;
  }
  private get followed(): boolean {
    return this.inView || this.aside;
  }
  /**
   * It is on screen in a place other than its own screen, placed there by an extension's component:
   * its conversation with the reply box, or its app's pages. There it is followed as on its own
   * screen, at rest too, so a message can be sent and its reply seen at once, and a page shows what
   * the app shows now. Returns what to call when it leaves that place.
   */
  attend(): () => void {
    // Called from a component's effect: what following reads here (the row, the connection) must not
    // become that effect's own, or every change to the session would leave and attend again.
    return untrack(() => {
      const before = this.inView;
      this.aside = false;
      this.attended++;
      // Followed as a session on screen from here, which never waits for room among the page's sessions.
      if (!before) void this.follow();
      let left = false;
      return () => {
        if (left) return;
        left = true;
        untrack(() => {
          this.attended--;
          if (this.inView) return;
          // Still drawn somewhere without a reply box: followed again from there, while it works.
          this.unfollow();
          this.wanted();
        });
      };
    });
  }
  /**
   * Read by something drawn, the session is followed while it works, and once more to read what it
   * said when it is at rest; then it holds no connection until it does something again. On screen
   * it is followed anyway (`show`, `hide`), so only reads from elsewhere count.
   */
  private readonly subscribe = createSubscriber(() => {
    this.reading = true;
    this.wanted();
    return () => {
      this.reading = false;
      this.rest();
    };
  });
  private read() {
    if (!this.shown) this.subscribe();
  }
  /** A component reads it and it may have more to say: it is followed. */
  private wanted() {
    if (this.inView || !this.reading || this.aside) return;
    this.aside = true;
    void this.follow();
  }
  /** Unless it is on screen, it is no longer followed. */
  private rest() {
    this.aside = false;
    if (!this.inView) this.unfollow();
  }

  constructor(
    readonly id: string,
    private readonly transport: Transport,
    private readonly host: SessionHost,
  ) {
    this.live = new LiveSession((path) => transport.json(path));
  }

  /** The session is on screen: load it on the server if it is not, then follow it live. */
  async show() {
    this.shown = true;
    this.rest();
    this.asked = undefined;
    await this.follow();
  }
  private async follow() {
    const showing = ++this.showing;
    this.source?.abort();
    // Only a session with nothing to show yet is opening; one seen before shows as it was.
    this.opening = !this.live.doc;
    if (this.connection === "Unloaded") this.connection = "Connected";
    try {
      if (this.row?.status === "unloaded")
        await this.transport.run({ type: "open", sessionId: this.id }).catch((error: unknown) => {
          // "owned": it was loaded meanwhile (its app opened it, say), which is what was asked.
          if (!(error instanceof CommandFailed && error.code === "owned")) throw error;
        });
      if (showing !== this.showing || this.transport.closed) return;
      this.observe();
    } catch (error) {
      this.fail(error);
      if (showing === this.showing) {
        this.opening = false;
        // The server answered that it cannot load the session: that is not a lost connection.
        this.connection = error instanceof CommandFailed ? "Unloaded" : "Disconnected";
      }
    }
  }
  /** The session left the screen: stop following it. What it showed is kept for the next time. */
  hide() {
    this.shown = false;
    if (this.attended) return;
    this.unfollow();
    // Still drawn by a component of another session: followed again from there.
    this.wanted();
  }
  private unfollow() {
    this.showing++;
    this.source?.abort();
  }
  /** The network went away. */
  offline() {
    this.source?.abort();
    this.interrupted();
  }
  /** The live connection broke. A session that was Live says so only if it isn't back soon. */
  private interrupted() {
    if (this.connection === "Resuming") return;
    if (this.connection !== "Live") {
      this.connection = "Reconnecting";
      return;
    }
    this.connection = "Resuming";
    clearTimeout(this.quiet);
    this.quiet = setTimeout(() => {
      if (this.connection === "Resuming") this.connection = "Reconnecting";
    }, QUIET_MS);
  }
  fail(error: unknown) {
    // Nothing runs for a command the server no longer knows: the session's own state says the rest.
    if (error instanceof CommandGone) return this.clearError();
    this.error = (error as Error).message;
    this.errorKind = error instanceof CommandUncertainty ? error.kind : undefined;
    this.unsettled = error instanceof CommandUncertainty && error.receipt ? error : undefined;
    this.errorCode = error instanceof CommandFailed ? error.code : undefined;
  }
  private clearError() {
    this.unsettled = undefined;
    this.error = "";
    this.errorKind = undefined;
    this.errorCode = undefined;
  }
  /** Re-observe the original receipt after reconnect. The command itself is never replayed. */
  async recheckCommand(): Promise<void> {
    const pending = this.unsettled;
    if (!pending?.receipt || this.checking === pending || this.transport.closed) return;
    this.checking = pending;
    try {
      await this.transport.settled(pending.receipt, pending.longRunning);
      if (this.unsettled === pending) this.clearError();
    } catch (error) {
      if (this.unsettled === pending && (error instanceof CommandFailed || error instanceof CommandGone)) this.fail(error);
    } finally {
      if (this.checking === pending) this.checking = undefined;
    }
  }
  private async command(command: Parameters<Transport["run"]>[0]) {
    try {
      await this.transport.run(command);
    } catch (error) {
      this.fail(error);
    }
    this.wanted();
  }
  private watch(receipt: Receipt) {
    void this.transport.settled(receipt, true).catch((error) => {
      if (!this.transport.closed) this.fail(error);
    });
  }
  private observe() {
    this.source?.abort();
    const source = new AbortController();
    this.source = source;
    const { id } = this;
    void (async () => {
      const retry = new Retry();
      while (!source.signal.aborted && !this.transport.closed) {
        let end: "closed" | "unloaded" | "resync" | "lost" = "closed";
        try {
          // History is read once, alongside the live view; a reconnect only catches up on what the
          // session gained since.
          this.live.prefetch(id);
          for await (const event of liveEvents(id, source.signal, this.inView)) {
            if (source !== this.source || source.signal.aborted) return;
            if (event.sessionId !== id) throw new Error("Invalid event");
            if (event.type === "unloaded") {
              end = "unloaded";
              break;
            }
            if (!(await this.live.apply(id, event))) {
              end = "resync";
              break;
            }
            retry.heard();
            const session = this.live.doc!.session;
            // What an extension asks of the person's screen (a draft, a view to show) is for the session on it;
            // a draft is also for its reply box where that is on screen.
            if (this.inView) this.applyExtensionDraft(session, event.type === "snapshot");
            if (this.shown) this.applyAttention();
            this.opening = false;
            this.connection = "Live";
            if (event.type === "snapshot") void this.recheckCommand();
            this.host.changed(session);
            // Read from elsewhere and at rest: it needs no connection until it does something again.
            if (!this.inView && atRest(session)) {
              this.connection = "Connected";
              return this.rest();
            }
          }
          if (end === "unloaded") {
            if (source !== this.source || source.signal.aborted) return;
            // The server unloaded the session while it was idle: load it again and carry on.
            try {
              await this.transport.run({ type: "open", sessionId: id });
            } catch (error) {
              // "owned": a reply sent meanwhile already loaded it again.
              if (!(error instanceof CommandFailed && error.code === "owned")) {
                this.connection = "Unloaded";
                return;
              }
            }
            continue;
          }
        } catch {
          // Lost connection or bounded decoder rejection: reconnect from a fresh snapshot, never resend commands.
          end = "lost";
        }
        if (source.signal.aborted || this.transport.closed) return;
        const wait = retry.next();
        // The server ends every live stream after a while on purpose: follow on at once, still Live.
        if (end === "closed" && !wait) continue;
        // Keep showing the last state; the reply box stays disabled until Live.
        this.interrupted();
        if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
      }
    })();
  }
  /** An extension called Pi's `setEditorText`: put its text in this session's reply box. */
  private applyExtensionDraft(session: SessionDoc, initial: boolean) {
    const draft = session.extensions?.draft;
    if (!draft || this.extensionDraft === draft.id) return;
    this.extensionDraft = draft.id;
    // When a session is opened, only a fresh draft counts (a new session's first run may set one);
    // an older one was meant for an earlier view, and a typed reply always wins.
    if (initial && (Date.now() - draft.at > 30_000 || this.draft)) return;
    this.draft = draft.text;
    this.draftRevision++;
  }
  /**
   * A view asked to be shown while the person is looking at the session: show it. What views had
   * asked before the session came on screen is only noted, so opening a session replays nothing.
   */
  private applyAttention() {
    const before = this.asked;
    this.asked = new Map(this.views.map((view) => [view.key, view.attention ?? 0]));
    if (!before) return;
    const asking = this.views.findLast((view) => (view.attention ?? 0) > (before.get(view.key) ?? 0));
    if (asking) this.showView(asking.key);
  }
}
