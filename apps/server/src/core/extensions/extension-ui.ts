import { randomUUID } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type {
  ExtensionUIContext,
  ExtensionUIDialogOptions,
  ExtensionWidgetOptions,
  ReadonlyFooterDataProvider,
} from "@earendil-works/pi-coding-agent";
import type { Component, TUI } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import type { Answered, ExtensionDialog, ExtensionView, QuestionChoice, StyledLine } from "../../contract/protocol.js";
import type { Json } from "../../contract/stream-ops.js";
import { SECRET_NAME } from "../../contract/secrets.js";
import { RuntimeError } from "../runtime/errors.js";
import { renderComponent, styledLines, webTheme, webTui } from "./styled-text.js";

type Answer = string | boolean | undefined;
type Owned = Component & { dispose?(): void };
type WidgetFactory = (tui: TUI, theme: Theme) => Owned;
interface Widget {
  placement: "above" | "below";
  lines?: StyledLine[];
  component?: Owned;
}
type Notice = ExtensionView["notices"][number];

/** What the session keeps of an answer: yes or no, the option chosen, or only that it was answered. */
function receipt(dialog: ExtensionDialog, answer: string | boolean | null): Pick<Answered, "said" | "choice"> {
  if (answer === null) return { said: "skipped" };
  if (dialog.kind === "confirm") return { said: answer === true ? "yes" : "no" };
  if (dialog.kind === "select") return { said: "chose", choice: plain(String(answer), 120) };
  if (dialog.kind === "secret") return { said: "chose", choice: `${String(answer)} (saved in Secrets)` };
  return { said: "answered" };
}
type Question = ExtensionDialog extends infer D ? (D extends ExtensionDialog ? Omit<D, "id" | "expiresAt"> : never) : never;

const MAX_NOTICES = 50;
const MAX_TEXT = 64 * 1024;
const plain = (text: string, limit = 2000) =>
  styledLines(String(text))
    .map((line) => line.map((span) => span.text).join(""))
    .join("\n")
    .slice(0, limit);
const firstLine = (text: string) => styledLines(String(text).split("\n")[0]!)[0]!;
/**
 * A question's title as one line, for a nudge or the session's history: its first line with text, without
 * the colon that led into the message under it ("Dangerous command:"), at most 120 characters.
 */
export const headline = (title: string) => {
  const line = (
    title
      .split(/\r?\n/)
      .map((each) => each.trim())
      .find(Boolean) ?? ""
  ).replace(/\s*:$/, "");
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
};

/** Run now, then at most once per `ms` while calls keep coming (animated titles, spinners). */
function coalesce(run: () => void, ms: number): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending = false;
  const tick = () => {
    if (!pending) return void (timer = undefined);
    pending = false;
    run();
    timer = setTimeout(tick, ms);
  };
  return () => {
    if (timer) return void (pending = true);
    run();
    timer = setTimeout(tick, ms);
  };
}

/** The checked-out branch of the repository containing `cwd`, as Pi's footer data reports it. */
function gitBranch(cwd: string): string | null {
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    try {
      const git = join(dir, ".git");
      // A worktree or submodule has a ".git" file pointing at its git directory.
      const gitDir = statSync(git).isDirectory()
        ? git
        : resolve(
            dir,
            readFileSync(git, "utf8")
              .replace(/^gitdir:\s*/, "")
              .trim(),
          );
      const head = readFileSync(join(gitDir, "HEAD"), "utf8").trim();
      return head.startsWith("ref: refs/heads/") ? head.slice(16) : "detached";
    } catch {
      if (dirname(dir) === dir) return null;
    }
  }
}

/**
 * One session's answer to Pi's `ctx.ui`: what Pi's own non-terminal mode supports, kept as
 * session state the browser shows. Terminal-only calls are quiet no-ops, as in Pi's RPC mode.
 */
export class ExtensionUI {
  private readonly dialogs = new Map<string, { dialog: ExtensionDialog; settle: (answer: Answer, direct?: boolean) => void }>();
  private readonly statuses = new Map<string, string>();
  private readonly widgets = new Map<string, Widget>();
  private notices: Notice[] = [];
  private counter = 0;
  private working: { message?: string; frames?: string[]; intervalMs?: number; hidden?: true } = {};
  private thinkingLabel?: string;
  private title?: string;
  private header?: Owned;
  private footer?: Owned;
  private draft?: { id: string; text: string; at: number };
  private closed = false;

  constructor(
    private readonly host: {
      /** Something visible changed. */
      changed: () => void;
      /** Messages so far, so notices stay where they happened. */
      position: () => number;
      /** The session's working folder, for the footer's git branch. */
      cwd: string;
      /** A question opened: the run waits for a person. */
      paused?: () => void;
      /** A question was answered or gave up: `go` lets the extension continue, once the run may. */
      resume?: (go: () => void) => void;
      /** Keeps a notice in the session's history; false while the session is still opening. */
      save?: (notice: Omit<Notice, "id" | "after">) => boolean;
    },
  ) {}

  private readonly notify = coalesce(() => this.host.changed(), 100);
  /**
   * What `view()` last returned. The session's document is read on every streaming update, so widgets,
   * header and footer are rendered (and the git branch read) only after something changed.
   */
  private lastView?: Omit<ExtensionView, "views">;
  private readonly changed = () => {
    this.lastView = undefined;
    this.notify();
  };

  /** What Pi gives footer factories: statuses, the git branch and how many providers are usable. */
  private readonly footerData: ReadonlyFooterDataProvider = {
    getGitBranch: () => gitBranch(this.host.cwd),
    getExtensionStatuses: () => new Map(this.statuses),
    getAvailableProviderCount: () => 1,
    // A footer re-renders after each change, reading the branch then.
    onBranchChange: () => () => {},
  };

  /** Replace one of the single header/footer slots, as terminal Pi does. */
  private replace(slot: "header" | "footer", create: (() => Owned) | undefined) {
    this[slot]?.dispose?.();
    this[slot] = create && !this.closed ? create() : undefined;
    this.changed();
  }

  private ask<T>(
    dialog: Question,
    options: ExtensionUIDialogOptions | undefined,
    fallback: T,
    accept: (answer: string | boolean) => T,
  ): Promise<T> {
    if (this.closed || options?.signal?.aborted) return Promise.resolve(fallback);
    const id = randomUUID();
    return new Promise<T>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      // `direct`: the run is ending (cancelled or closed), so the handler finishes at once.
      const settle = (answer: Answer, direct = false) => {
        if (!this.dialogs.delete(id)) return;
        clearTimeout(timer);
        options?.signal?.removeEventListener("abort", dismiss);
        const finish = () => resolve(answer === undefined ? fallback : accept(answer));
        if (direct || !this.host.resume) finish();
        else this.host.resume(finish);
        this.changed();
      };
      const dismiss = () => settle(undefined);
      options?.signal?.addEventListener("abort", dismiss, { once: true });
      const timeout = options?.timeout;
      if (timeout && timeout > 0) timer = setTimeout(dismiss, timeout);
      this.dialogs.set(id, {
        dialog: {
          ...dialog,
          id,
          ...(timeout && timeout > 0 ? { expiresAt: Date.now() + timeout } : {}),
        } as ExtensionDialog,
        settle,
      });
      if (this.dialogs.size === 1) this.host.paused?.();
      this.changed();
    });
  }

  private setWidget(key: string, content: string[] | WidgetFactory | undefined, options?: ExtensionWidgetOptions) {
    this.widgets.get(key)?.component?.dispose?.();
    this.widgets.delete(key);
    const placement = options?.placement === "belowEditor" ? "below" : "above";
    if (Array.isArray(content)) this.widgets.set(key, { placement, lines: styledLines(content) });
    else if (typeof content === "function" && !this.closed)
      this.widgets.set(key, {
        placement,
        component: content(webTui(this.changed), webTheme),
      });
    this.changed();
  }

  /**
   * A notice in the session. Once the session is open it is saved in the session's history, so it stays
   * where it happened across reopening; notices raised while the session opens are shown only then.
   */
  private notice(message: string, kind: Notice["kind"], answered?: Answered) {
    const lines = answered ? [] : styledLines(String(message).slice(0, MAX_TEXT));
    const at = Date.now();
    const saved = { kind, lines, ...(answered ? { answered } : {}), at };
    if (!this.closed && this.host.save?.(saved)) return;
    this.notices = [...this.notices, { id: ++this.counter, ...saved, after: this.host.position() }].slice(-MAX_NOTICES);
    this.changed();
  }

  /** Pi's extension UI for this session. */
  readonly context: ExtensionUIContext = {
    select: (title, options, opts) =>
      this.ask(
        { kind: "select", title: plain(title), options: options.slice(0, 50).map((o) => plain(o, 500)) },
        opts,
        undefined,
        // Answers name the option as shown; give the extension its own string back.
        (answer) => options.find((o) => plain(o, 500) === answer),
      ),
    confirm: (title, message, opts) =>
      this.ask({ kind: "confirm", title: plain(title), message: plain(message) }, opts, false, (answer) => answer === true),
    input: (title, placeholder, opts) =>
      this.ask(
        { kind: "input", title: plain(title), ...(placeholder ? { placeholder: plain(placeholder, 500) } : {}) },
        opts,
        undefined,
        (answer) => (typeof answer === "string" ? answer : undefined),
      ),
    editor: (title, prefill) =>
      this.ask(
        { kind: "editor", title: plain(title), ...(prefill ? { prefill: String(prefill).slice(0, MAX_TEXT) } : {}) },
        undefined,
        undefined,
        (answer) => (typeof answer === "string" ? answer : undefined),
      ),
    notify: (message, type) => this.notice(message, type ?? "info"),
    setStatus: (key, text) => {
      if (text === undefined) this.statuses.delete(key);
      else this.statuses.set(key, String(text).slice(0, 2000));
      this.changed();
    },
    setWidget: (key: string, content: string[] | WidgetFactory | undefined, options?: ExtensionWidgetOptions) =>
      this.setWidget(key, content, options),
    setWorkingMessage: (message) => {
      this.working = { ...this.working, message: message ? plain(message, 200) : undefined };
      this.changed();
    },
    setWorkingVisible: (visible) => {
      this.working = { ...this.working, hidden: visible ? undefined : true };
      this.changed();
    },
    setWorkingIndicator: (options) => {
      this.working = {
        ...this.working,
        frames: options?.frames?.slice(0, 64).map((frame) => String(frame).slice(0, 200)),
        intervalMs: options?.intervalMs,
      };
      this.changed();
    },
    setHiddenThinkingLabel: (label) => {
      this.thinkingLabel = label ? plain(label, 200) : undefined;
      this.changed();
    },
    setTitle: (title) => {
      this.title = plain(title, 200) || undefined;
      this.changed();
    },
    setHeader: (factory) => this.replace("header", factory && (() => factory(webTui(this.changed), webTheme))),
    setFooter: (factory) => this.replace("footer", factory && (() => factory(webTui(this.changed), webTheme, this.footerData))),
    setEditorText: (text) => {
      // Unique across session instances, so a reopened session never reuses an applied id.
      this.draft = { id: randomUUID(), text: String(text).slice(0, MAX_TEXT), at: Date.now() };
      this.changed();
    },
    pasteToEditor: (text) => this.context.setEditorText(text),
    getEditorText: () => "",
    // Terminal-only, as in Pi's RPC mode.
    onTerminalInput: () => () => {},
    custom: async () => undefined as never,
    addAutocompleteProvider: () => {},
    setEditorComponent: () => {},
    getEditorComponent: () => undefined,
    theme: webTheme,
    getAllThemes: () => [],
    getTheme: () => undefined,
    setTheme: () => ({ success: false, error: "PiSpark uses its own themes" }),
    getToolsExpanded: () => false,
    setToolsExpanded: () => {},
  };

  /**
   * Asks for a secret an extension needs, as a card above the reply box. Resolves with the secret's
   * name the person chose or pasted, or undefined for "Not now".
   */
  askSecret(request: { extension: string; setting: string; label: string; suggested: string }, signal?: AbortSignal) {
    return this.ask(
      {
        kind: "secret",
        title: plain(`${request.extension} needs ${request.label} to continue`),
        extension: plain(request.extension, 120),
        setting: plain(request.label, 120),
        suggested: request.suggested,
      },
      signal ? { signal } : undefined,
      undefined,
      (answer) => (typeof answer === "string" ? answer : undefined),
    );
  }

  /** A question an extension's own component draws and answers (`pispark.ui.ask`). */
  askOwn(title: string, data: Json | undefined, signal?: AbortSignal) {
    return this.ask(
      { kind: "own", title: plain(title), ...(data !== undefined ? { data } : {}) },
      signal ? { signal } : undefined,
      undefined,
      (answer) => (typeof answer === "string" ? answer : undefined),
    );
  }

  /** Something about an extension PiSpark could not use, shown in the session. */
  failed(message: string) {
    this.notice(message.slice(0, 1000), "error");
  }

  /** A failing extension handler, shown instead of failing the session. */
  extensionFailed(name: string, event: string, message: string) {
    this.notice(`The ${name} extension failed in ${event}: ${message.slice(0, 500)}`, "error");
  }

  /** The first open question's title, one line, for a nudge elsewhere. */
  get question(): string | undefined {
    const first = this.dialogs.values().next().value?.dialog.title;
    return (first && headline(first)) || undefined;
  }
  /**
   * How the first open question can be answered away from the session (a notification): yes or no,
   * one of its options, or a line of text. A longer text or a secret is answered in the session.
   */
  get choice(): QuestionChoice | undefined {
    const dialog = this.dialogs.values().next().value?.dialog;
    if (dialog?.kind === "confirm") return { dialog: dialog.id, kind: "confirm" };
    if (dialog?.kind === "select") return { dialog: dialog.id, kind: "select", options: dialog.options.slice(0, 3) };
    if (dialog?.kind === "input") return { dialog: dialog.id, kind: "input" };
    return undefined;
  }
  /** Whether a question is open, so the session can say it waits for someone. */
  get asking(): boolean {
    return this.dialogs.size > 0;
  }

  answer(dialogId: string, answer: string | boolean | null): void {
    const pending = this.dialogs.get(dialogId);
    if (!pending) throw new RuntimeError("not-found");
    const { dialog } = pending;
    if (
      answer !== null &&
      !(dialog.kind === "select"
        ? typeof answer === "string" && dialog.options.includes(answer)
        : dialog.kind === "confirm"
          ? typeof answer === "boolean"
          : dialog.kind === "secret"
            ? typeof answer === "string" && SECRET_NAME.test(answer)
            : typeof answer === "string" && answer.length <= MAX_TEXT)
    )
      throw new RuntimeError("invalid-input");
    pending.settle(answer ?? undefined);
    // What came of a question the extension draws is the extension's to show.
    if (dialog.kind === "own") return;
    // The session keeps what was asked and answered where it happened, as terminal scrollback would.
    this.notice("", "info", { question: headline(dialog.title), ...receipt(dialog, answer) });
    this.changed();
  }

  /** Dismiss open questions, e.g. when the run is cancelled, so waiting handlers finish. */
  dismissAll(): void {
    for (const { settle } of [...this.dialogs.values()]) settle(undefined, true);
  }

  close(): void {
    this.closed = true;
    this.dismissAll();
    for (const widget of this.widgets.values()) widget.component?.dispose?.();
    this.widgets.clear();
    this.header?.dispose?.();
    this.footer?.dispose?.();
    this.header = this.footer = undefined;
  }

  private workingView(): Pick<ExtensionView, "working"> {
    const { message, frames, intervalMs, hidden } = this.working;
    if (!message && !frames && !hidden) return {};
    return {
      working: {
        ...(message ? { message } : {}),
        ...(frames ? { frames: frames.map(firstLine) } : {}),
        ...(frames && intervalMs ? { intervalMs } : {}),
        ...(hidden ? { hidden } : {}),
      },
    };
  }
  private rendered(slot: "header" | "footer") {
    const lines = this[slot] ? renderComponent(() => this[slot]) : undefined;
    return lines ? { [slot]: lines } : {};
  }

  /** What `ctx.ui` shows; the session adds the extensions' placed views. */
  view(): Omit<ExtensionView, "views"> {
    return (this.lastView ??= this.render());
  }
  private render(): Omit<ExtensionView, "views"> {
    return {
      dialogs: [...this.dialogs.values()].map(({ dialog }) => dialog),
      statuses: [...this.statuses].map(([key, text]) => ({ key, line: firstLine(text) })),
      widgets: [...this.widgets].flatMap(([key, widget]) => {
        const lines = widget.component ? renderComponent(() => widget.component) : widget.lines;
        return lines?.length ? [{ key, placement: widget.placement, lines }] : [];
      }),
      notices: this.notices,
      ...this.workingView(),
      ...(this.thinkingLabel ? { thinkingLabel: this.thinkingLabel } : {}),
      ...(this.title ? { title: this.title } : {}),
      ...this.rendered("header"),
      ...this.rendered("footer"),
      ...(this.draft ? { draft: this.draft } : {}),
    };
  }
}
