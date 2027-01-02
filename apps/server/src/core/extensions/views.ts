import { lstatSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Line, OpenLine } from "../../contract/extension.js";
import type { ExtensionContribution, ToolWords } from "../../contract/protocol.js";
import type { Json } from "../../contract/stream-ops.js";
import { RuntimeError } from "../runtime/errors.js";
import { isInside } from "../files.js";
import { compileView } from "./view-compiler.js";

/**
 * The items of a session's history, the same for every client: `item.tool:<name>` (a tool's
 * output, like Pi's tool renderers) and `item.custom:<customType>` (custom messages and entries,
 * like Pi's message and entry renderers). Every other point is one the host's client draws, named
 * in its configuration.
 */
const ITEM_POINT = /^item\.(tool:[\w.-]{1,64}|custom:[\w.:-]{1,64})$/;
/**
 * The point that takes whole views of a session: each offer has a key and a title, the person
 * chooses which one shows, and an offer may ask to be shown. A client that draws it names it in
 * its points like any other.
 */
const VIEW_POINT = "session.view";
const TITLE = /^\P{Cc}{1,40}$/u;
const MAX_VIEWS = 6;
const NAME = /^[\w.:-]{1,64}$/;
const KEY = /^[\w.:-]{0,64}$/;
const MAX_JSON = 64 * 1024;
const MAX_CONTRIBUTIONS = 64;
const MAX_CALLS = 32;
/** Lines open at once in a session, over all its components and the devices showing them. */
const MAX_LINES = 16;
const MAX_PENDING = 16;
/** Where a contribution is kept: one point and key holds one component. */
const placement = (point: string, key: string) => `${point}\u0000${key}`;
/** A path a component names to read or write a file: some text, not too long, no NUL. */
const validPath = (path: unknown): path is string => typeof path === "string" && !!path && path.length <= 1024 && !path.includes("\0");

/** A function a component may call: `host.call(name, data)` runs `calls[name](data, { signal })`. */
type Call = (data: Json | undefined, context: { signal: AbortSignal }) => unknown;

interface Placed {
  point: string;
  key: string;
  file: string;
  props?: Json;
  calls: Record<string, Call>;
  lines: Record<string, OpenLine>;
  /** A folder whose files the component may read (`host.file(path)`). */
  files?: string;
  /** The component may also write files into that folder (`host.put(path, data)`). */
  writable?: true;
  /** Set once the component compiled. */
  url?: string;
  /** A whole view's name, for the person to choose it by. */
  title?: string;
  /** How many times a whole view asked to be shown. */
  attention?: number;
  /** What a whole view shows with its name before it is opened. */
  badge?: string;
  /** A whole view that asks for half the screen, not a column. */
  wide?: true;
  /** A whole view that rises as a sheet on a phone. */
  sheet?: true;
  /** A tool's calls kept in the activity line, in these words. */
  activity?: ToolWords;
  /** A tool's calls drawn as one component with those around them of the same group. */
  group?: string;
}

const PHRASE = /^\P{Cc}{1,60}$/u;
const ARGUMENT = /^[\w-]{1,64}$/;

/** A tool's words for the activity line, or a reason they don't fit. */
function activityOf(value: unknown): ToolWords {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("activity must be { doing, done, object?, aside?, summary? }");
  const { doing, done, object, aside, summary, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length) throw new Error(`unknown field activity.${Object.keys(rest)[0]}`);
  const phrase = (text: unknown, what: string) => {
    if (typeof text !== "string" || !PHRASE.test(text.trim())) throw new Error(`activity.${what} is 1 to 60 characters`);
    return text.trim();
  };
  const name = (text: unknown, what: string) => {
    if (text === undefined) return undefined;
    if (typeof text !== "string" || !ARGUMENT.test(text)) throw new Error(`activity.${what} is a field's name`);
    return text;
  };
  if (summary !== undefined && (!Array.isArray(summary) || summary.length !== 2))
    throw new Error("activity.summary is [one, many], many with {n}");
  const words: ToolWords = { doing: phrase(doing, "doing"), done: phrase(done, "done") };
  const argument = name(object, "object");
  const field = name(aside, "aside");
  if (argument) words.object = argument;
  if (field) words.aside = field;
  if (summary) {
    const many = phrase(summary[1], "summary");
    if (!many.includes("{n}")) throw new Error("activity.summary's second phrase says {n}");
    words.summary = [phrase(summary[0], "summary"), many];
  }
  return words;
}

/** A view's badge as it is shown: a count above zero, or one to eight characters. Nothing, an empty text and zero show none. */
function badgeOf(badge: unknown): string | undefined {
  if (badge === undefined || badge === null || badge === "" || badge === 0) return undefined;
  if (typeof badge === "number" && Number.isInteger(badge) && badge > 0) return badge > 99 ? "99+" : String(badge);
  if (typeof badge === "string" && /^[^\p{C}]{1,8}$/u.test(badge.trim())) return badge.trim();
  throw new Error("a badge is a count or 1 to 8 characters");
}

/** The extension's own error from a call, given back to the component that made it. */
export class CallError extends RuntimeError {
  constructor(readonly detail: string) {
    super("extension");
  }
}

/** JSON that fits, or a reason it does not. */
function json(value: unknown, what: string): Json | undefined {
  if (value === undefined) return undefined;
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch {
    text = undefined;
  }
  if (text === undefined || text.length > MAX_JSON) throw new Error(`${what} must be JSON of at most 64 KiB`);
  return JSON.parse(text) as Json;
}

/** Props, which every component gets beside PiSpark's own `session`, `data` and `host`: none may take their names. */
function propsOf(value: unknown): Json | undefined {
  const props = json(value, "props");
  const taken = props && typeof props === "object" && !Array.isArray(props) ? GIVEN.find((name) => name in props) : undefined;
  if (taken) throw new Error(`props can't have ${taken}: PiSpark gives every component its own ${taken}. Use another name`);
  return props;
}
const GIVEN = ["session", "data", "host"];

/** The functions a placement gives its component, as `calls` or as `lines`. */
function functions<F>(what: "calls" | "lines", value: unknown): Record<string, F> {
  if (value === undefined) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${what} must be an object of functions`);
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > MAX_CALLS) throw new Error(`too many ${what}`);
  for (const [name, fn] of entries)
    if (!NAME.test(name) || typeof fn !== "function") throw new Error(`${what}.${name} must be a function with a short name`);
  return Object.fromEntries(entries) as Record<string, F>;
}

/**
 * One session's extension components. An extension shows one with `pispark.ui.place`, giving it
 * props, the functions it may call and, if it wants, a folder of files it may read. A component
 * must be a `.svelte` file inside the folder of an extension the session loads, and it can only
 * reach what its own placement gave it.
 */
export class ExtensionViews {
  private readonly placed = new Map<string, Placed>();
  private readonly compiled = new Map<string, Promise<string>>();
  private readonly running = new Set<AbortController>();
  private readonly open = new Set<Line>();
  private readonly roots: string[];
  private readonly points: ReadonlySet<string>;
  private closed = false;
  private initial?: { root: string; compiling: Set<Promise<string>> };
  /** The last few things that could not be placed or compiled, each one line: kept for the app check. */
  private problems: string[] = [];

  constructor(
    extensionFolders: string[],
    private readonly host: {
      changed: () => void;
      /** A contribution that could not be used, in words for the session. */
      failed: (message: string) => void;
      /** How long a call may take. */
      callTimeoutMs?: number;
      /**
       * The points the client draws, besides the items of the history. One ending in `:*` is a
       * family: `markdown.fence:*` takes `markdown.fence:mermaid`, `markdown.fence:chart`…
       */
      points?: readonly string[];
      activationFolder?: string;
    },
  ) {
    this.points = new Set(host.points);
    if (host.activationFolder) this.initial = { root: realpathSync.native(host.activationFolder), compiling: new Set() };
    this.roots = extensionFolders.flatMap((folder) => {
      try {
        return [realpathSync.native(folder)];
      } catch {
        return [];
      }
    });
  }

  /** Validate only the views offered by the candidate while Pi loads it. */
  async finishActivation(): Promise<void> {
    const initial = this.initial;
    this.initial = undefined;
    if (initial) await Promise.all(initial.compiling);
  }

  /** An absolute path, from a `file:` URL (a `URL` or its string) or a path. */
  private path(value: unknown, what: string): string {
    const text = value instanceof URL ? value.href : value;
    if (typeof text !== "string" || text.length > 4096) throw new Error(`${what} must be a file URL or path`);
    const path = text.startsWith("file:") ? fileURLToPath(text) : text;
    if (!isAbsolute(path)) throw new Error(`${what} must be an absolute path`);
    return path;
  }
  /** The component's real path and the extension folder it is in. */
  private componentFile(component: unknown): { file: string; root: string } {
    const path = this.path(component, "component");
    if (!path.endsWith(".svelte")) throw new Error("component must be an absolute path to a .svelte file");
    let real: string;
    try {
      real = realpathSync.native(path);
    } catch {
      throw new Error(`${path} does not exist`);
    }
    const root = this.roots.find((folder) => isInside(folder, real) && folder !== real);
    if (!root) throw new Error(`${path} is not inside an extension this session loads`);
    return { file: real, root };
  }
  /** The folder a placement lets its component read files from. */
  private folder(files: unknown): string | undefined {
    if (files === undefined || files === null) return undefined;
    const path = this.path(files, "files");
    try {
      const real = realpathSync.native(path);
      if (statSync(real).isDirectory()) return real;
    } catch {
      /* Reported below. */
    }
    throw new Error(`files must be an existing folder: ${path}`);
  }

  /**
   * Places a component (`pispark.ui.place`), changes it, or with no component takes it away. One
   * that can't be placed (a point this client doesn't draw, a file outside the extension) is a
   * notice in the session, never a failure of the extension.
   */
  place(data: unknown): void {
    try {
      this.placeOrThrow(data);
    } catch (error) {
      this.fail(`A view was not placed: ${(error as Error).message}`);
    }
  }
  /** Says it in the session, and keeps it for `failures()`: a saved notice is not read back. */
  private fail(message: string): void {
    this.problems = [...this.problems, message.replace(/\s+/g, " ").slice(0, 500)].slice(-5);
    this.host.failed(message);
  }
  /** What could not be placed or compiled lately, for whoever checks the session's views. */
  failures(): readonly string[] {
    return this.problems;
  }
  private placeOrThrow(data: unknown): void {
    if (this.closed) return;
    if (!data || typeof data !== "object" || Array.isArray(data))
      throw new Error(
        "expected { point, component, props?, calls?, lines?, files?, writable?, key?, title?, attention?, badge?, wide?, sheet?, activity?, group? }",
      );
    const {
      point,
      key = "",
      title,
      attention,
      badge,
      wide,
      sheet,
      component,
      props,
      calls: given,
      lines,
      files,
      writable,
      activity,
      group,
      ...rest
    } = data as Record<string, unknown>;
    if (Object.keys(rest).length) throw new Error(`unknown field ${Object.keys(rest)[0]}`);
    if (typeof point !== "string" || !(ITEM_POINT.test(point) || this.drawn(point))) throw new Error(`unknown point ${String(point)}`);
    if (typeof key !== "string" || !KEY.test(key)) throw new Error("key must be a short name");
    const view = point === VIEW_POINT;
    if (view && !key) throw new Error(`${point} needs a key`);
    // Any contribution may be titled (a panel's heading); only a view must be, and only a view asks to be shown.
    if (!view && attention !== undefined) throw new Error(`${point} takes no attention: only a view does`);
    if (!view && badge !== undefined) throw new Error(`${point} takes no badge: only a view does`);
    if (!view && wide !== undefined) throw new Error(`${point} takes no wide: only a view does`);
    if (!view && sheet !== undefined) throw new Error(`${point} takes no sheet: only a view does`);
    if (activity !== undefined && !point.startsWith("item.tool:")) throw new Error(`${point} takes no activity: only a tool does`);
    if (group !== undefined) {
      if (!point.startsWith("item.tool:")) throw new Error(`${point} takes no group: only a tool does`);
      if (activity !== undefined) throw new Error("a tool is in the activity line or in a group, not both");
      if (typeof group !== "string" || !ARGUMENT.test(group)) throw new Error("group must be a short name");
    }
    const words = activity === undefined ? undefined : activityOf(activity);
    if (!view && title !== undefined && (typeof title !== "string" || !TITLE.test(title.trim())))
      throw new Error("a title is 1 to 40 characters");
    const id = placement(point, key);
    // No component: remove what this point and key held.
    if (component === undefined || component === null) {
      if (this.placed.delete(id)) this.host.changed();
      return;
    }
    const { file, root } = this.componentFile(component);
    const folder = this.folder(files);
    if (writable !== undefined && typeof writable !== "boolean") throw new Error("writable must be true or false");
    if (writable && !folder) throw new Error("writable needs files: the folder the component may write into");
    const previous = this.placed.get(id);
    if (!previous && this.placed.size >= MAX_CONTRIBUTIONS) throw new Error("too many views");
    if (view) {
      if (typeof title !== "string" || !TITLE.test(title.trim())) throw new Error("a view needs a title of 1 to 40 characters");
      if (attention !== undefined && typeof attention !== "boolean") throw new Error("attention must be true or false");
      if (wide !== undefined && typeof wide !== "boolean") throw new Error("wide must be true or false");
      if (sheet !== undefined && typeof sheet !== "boolean") throw new Error("sheet must be true or false");
      if (!previous && this.count(point) >= MAX_VIEWS) throw new Error(`at most ${MAX_VIEWS} views at ${point}`);
    }
    const entry: Placed = {
      point,
      key,
      file,
      props: propsOf(props),
      calls: functions<Call>("calls", given),
      lines: functions<OpenLine>("lines", lines),
      files: folder,
      ...(writable ? { writable } : {}),
      // New props for the same file show at once; the compiled component is reused.
      url: previous?.file === file ? previous.url : undefined,
      // Each request to be shown counts once, so a client can tell a new one from one it has seen.
      ...(typeof title === "string" ? { title: title.trim() } : {}),
      ...(view ? { attention: (previous?.attention ?? 0) + (attention ? 1 : 0) } : {}),
      ...(view ? { badge: badgeOf(badge) } : {}),
      ...(wide === true ? { wide } : {}),
      ...(sheet === true ? { sheet } : {}),
      ...(words ? { activity: words } : {}),
      ...(typeof group === "string" ? { group } : {}),
    };
    this.placed.set(id, entry);
    this.host.changed();
    if (entry.url) return;
    // Each file compiles once per session; a reopened session compiles it again, so edits show.
    let compiling = this.compiled.get(file);
    if (!compiling) this.compiled.set(file, (compiling = compileView(file, root)));
    if (this.initial?.root === root) this.initial.compiling.add(compiling);
    compiling.then(
      (hash) => {
        if (this.closed || this.placed.get(id) !== entry) return;
        entry.url = `/api/views/${hash}.js`;
        this.host.changed();
      },
      (error: Error) => {
        this.compiled.delete(file);
        if (this.closed || this.placed.get(id) !== entry) return;
        this.placed.delete(id);
        this.fail(`The view ${file} could not be compiled: ${error.message.slice(0, 500)}`);
        this.host.changed();
      },
    );
  }

  private drawn(point: string): boolean {
    if (this.points.has(point)) return true;
    const family = point.slice(0, point.lastIndexOf(":") + 1);
    return family !== "" && this.points.has(family + "*") && NAME.test(point.slice(family.length));
  }

  /** Whether any component is placed at a point; custom entries with one are sent to the browser. */
  has(point: string): boolean {
    return this.count(point) > 0;
  }
  private count(point: string): number {
    let count = 0;
    for (const entry of this.placed.values()) if (entry.point === point) count++;
    return count;
  }

  /**
   * A component's `host.call(name, data)`: runs that function of its own placement and gives back
   * its result. Bounded, cancelled when the session closes, and timed out.
   */
  async call(point: string, key: string, name: string, data: Json | undefined): Promise<Json | undefined> {
    const fn = this.placed.get(placement(point, key))?.calls[name];
    if (this.closed || !fn) throw new RuntimeError("not-found");
    if (this.running.size >= MAX_PENDING) throw new RuntimeError("limit");
    const controller = new AbortController();
    this.running.add(controller);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          // Report the timeout first, then tell the function to stop.
          reject(new RuntimeError("timeout"));
          controller.abort();
        }, this.host.callTimeoutMs ?? 30_000);
      });
      const cancelled = new Promise<never>((_, reject) =>
        controller.signal.addEventListener("abort", () => reject(new RuntimeError("closed")), { once: true }),
      );
      // Whichever loses the race may still reject later; that is not an error of the process.
      timeout.catch(() => {});
      cancelled.catch(() => {});
      let result: unknown;
      try {
        result = await Promise.race([Promise.resolve().then(() => fn(data, { signal: controller.signal })), timeout, cancelled]);
      } catch (error) {
        if (error instanceof RuntimeError) throw error;
        throw new CallError(error instanceof Error ? error.message.slice(0, 500) : String(error).slice(0, 500));
      }
      try {
        return json(result, "The result");
      } catch (error) {
        throw new CallError((error as Error).message);
      }
    } finally {
      clearTimeout(timer);
      this.running.delete(controller);
    }
  }

  /** A component's `host.line(name)`: that line of its own placement, open until either end closes it or the session does. */
  line(point: string, key: string, name: string, line: Line): { heard(message: unknown): void; closed(): void } {
    const open = this.placed.get(placement(point, key))?.lines[name];
    if (this.closed || !open) throw new RuntimeError("not-found");
    if (this.open.size >= MAX_LINES) throw new RuntimeError("limit");
    const ends = open(line);
    this.open.add(line);
    return {
      heard: (message) => ends.heard(message),
      closed: () => {
        if (!this.open.delete(line)) return;
        try {
          ends.closed?.();
        } catch {
          // The line is gone either way, and nobody is there to tell.
        }
      },
    };
  }

  /**
   * A component's `host.file(path)`: the real path of a file inside the folder its own placement
   * named. Nothing outside that folder, and nothing when the placement named none.
   */
  file(point: string, key: string, path: string): string {
    const root = this.placed.get(placement(point, key))?.files;
    if (this.closed || !root || !validPath(path)) throw new RuntimeError("not-found");
    try {
      const real = realpathSync.native(resolve(root, path));
      if (isInside(root, real) && root !== real && statSync(real).isFile()) return real;
    } catch {
      /* Not there. */
    }
    throw new RuntimeError("not-found");
  }

  /**
   * A component's `host.put(path, data)`: where it may write a file, inside the folder its own
   * placement named and let it write into. A new file or one that replaces a file; the folder it
   * goes in is there already and is really inside (a link does not lead out).
   */
  target(point: string, key: string, path: string): string {
    const placed = this.placed.get(placement(point, key));
    const root = placed?.files;
    if (this.closed || !root) throw new RuntimeError("not-found");
    if (!placed.writable) throw new RuntimeError("unsupported");
    if (!validPath(path)) throw new RuntimeError("invalid-input");
    const wanted = resolve(root, path);
    try {
      const target = join(realpathSync.native(dirname(wanted)), basename(wanted));
      if (isInside(root, target) && root !== target && (lstatSync(target, { throwIfNoEntry: false })?.isFile() ?? true)) return target;
    } catch {
      /* Its folder is not there. */
    }
    throw new RuntimeError("invalid-input");
  }

  /** What the browser mounts: compiled contributions, in the order they were placed. */
  view(): ExtensionContribution[] {
    return [...this.placed.values()].flatMap(({ point, key, url, props, title, attention, badge, wide, sheet, activity, group }) =>
      url
        ? [
            {
              point,
              key,
              url,
              ...(props === undefined ? {} : { props }),
              ...(title === undefined ? {} : { title }),
              ...(attention ? { attention } : {}),
              ...(badge ? { badge } : {}),
              ...(wide ? { wide } : {}),
              ...(sheet ? { sheet } : {}),
              ...(activity ? { activity } : {}),
              ...(group ? { group } : {}),
            },
          ]
        : [],
    );
  }

  close(): void {
    this.closed = true;
    this.placed.clear();
    for (const controller of this.running) controller.abort();
    for (const line of this.open) line.close();
  }
}
