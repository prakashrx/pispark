import { basename, extname } from "node:path";
import { createEventBus } from "@earendil-works/pi-coding-agent";
import type { DiscoveredTool } from "../../contract/agent-protocol.js";
import { HANDOVER, type Choice, type PiSpark } from "../../contract/extension.js";
import type { Setup } from "../agents/resolve.js";
import { pispark } from "../extensions/pispark.js";
import { modelsOf, type ModelKinds } from "./model-kinds.js";
import { loadExplicitExtensions } from "./pi-boundary.js";

/** What loading a setup's extensions found: their tools, and whether any failed to load. */
export interface Discovered {
  tools: DiscoveredTool[];
  incomplete: boolean;
}

/** An extension's name as the agent lists it: its folder, or its file without the extension. */
const extensionName = (path: string) => {
  const file = basename(path);
  return /^index\.[cm]?[jt]s$/.test(file) ? basename(path.slice(0, -file.length - 1)) : basename(file, extname(file));
};

const notHere = (): never => {
  throw new Error("Not in a session: PiSpark is only listing this extension's tools.");
};
/** What an extension's choice settings are filled with (`pispark.settings.choices`), by setting. */
type Choices = Map<string, () => Promise<Choice[]> | Choice[]>;

/**
 * `pispark` while extensions load without a session (to list their tools, or their choices): what
 * they place goes nowhere and what needs a session refuses; models and choices work.
 */
function listingOnly(models: ModelKinds | undefined, choices?: Choices): PiSpark {
  const refused = { state: "refused" as const, text: "Not in a session." };
  return {
    models: modelsOf(models),
    settings: {
      choices: (setting, list) => {
        if (typeof setting === "string" && typeof list === "function") choices?.set(setting, list);
      },
    },
    ui: { place: () => ({ update() {}, ask() {}, remove() {} }) },
    sessions: { start: notHere, startForPerson: notHere, get: notHere, find: notHere },
    processes: { start: notHere, get: notHere },
    schedules: { add: notHere, get: notHere },
    wait: notHere,
    raise: notHere,
    note: notHere,
    self: {
      info: notHere,
      started: notHere,
      reload: notHere,
      keepAwake: () => refused,
      letSleep: () => refused,
      setResult() {},
      onArrival: () => () => {},
    },
    keys: { get: () => undefined, set: notHere, delete: notHere, names: () => [] },
    log() {},
    apps: { status: notHere },
    place: { address: "", home: "" },
    signal: AbortSignal.abort(),
  };
}

/**
 * The tools an agent's setup provides, found by running its extensions' factories without starting
 * a session (Pi allows it: "Extension factories may run in invocations that never start a session").
 * PiSpark's built-in extension and Pi's built-in ones (codemode, tool search) count as core. Kept per setup fingerprint, which
 * changes when the agent or its extension files change.
 */
const CHOICES_TIMEOUT = 15_000;
const MAX_CHOICES = 1000;

export class ToolDiscovery {
  private readonly found = new Map<string, Promise<Discovered>>();
  /** Tools running sessions of a setup had that loading it without a session did not show, by fingerprint. */
  private readonly seen = new Map<string, Map<string, DiscoveredTool>>();

  /** Extensions loaded for their choices, by entry file, kept a minute. */
  private readonly choicesOf = new Map<string, { at: number; choices: Promise<Choices> }>();

  constructor(
    private readonly cwd: string,
    private readonly models?: ModelKinds,
  ) {}

  /**
   * The options an extension gives one of its choice settings: it is loaded on its own, without a
   * session, and asked. Undefined when it gives none.
   */
  async choices(location: string, setting: string): Promise<Choice[] | undefined> {
    let loaded = this.choicesOf.get(location);
    if (!loaded || Date.now() - loaded.at > 60_000) {
      loaded = { at: Date.now(), choices: this.loadChoices(location) };
      if (this.choicesOf.size >= 32) this.choicesOf.delete(this.choicesOf.keys().next().value!);
      this.choicesOf.set(location, loaded);
      loaded.choices.catch(() => this.choicesOf.delete(location));
    }
    const list = (await loaded.choices).get(setting);
    if (!list) return undefined;
    const given = await Promise.race([
      Promise.resolve().then(list),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), CHOICES_TIMEOUT).unref()),
    ]);
    if (!Array.isArray(given)) return [];
    return given
      .filter((c): c is Choice => !!c && typeof c.value === "string" && typeof c.label === "string" && c.value.length <= 512)
      .slice(0, MAX_CHOICES)
      .map((c) => ({
        value: c.value,
        label: c.label.slice(0, 200),
        ...(typeof c.group === "string" ? { group: c.group.slice(0, 120) } : {}),
      }));
  }

  private async loadChoices(location: string): Promise<Choices> {
    const choices: Choices = new Map();
    const bus = createEventBus();
    bus.on(HANDOVER, (take) => typeof take === "function" && take(listingOnly(this.models, choices)));
    const loaded = await loadExplicitExtensions(pispark(), [location], this.cwd, bus);
    loaded.runtime.invalidate("Choices listed");
    return choices;
  }

  /**
   * A running session of a setup has these tools (Pi's `getAllTools`). Those an extension registered
   * only once running, or MCP servers' tools, are remembered for the editor; Pi's own are listed anyway.
   */
  remember(
    fingerprint: string,
    extensionPaths: string[],
    tools: { name: string; description?: string; sourceInfo?: { path?: string } }[],
  ): void {
    const names = new Map(extensionPaths.map((path) => [path, extensionName(path)]));
    const known = this.seen.get(fingerprint) ?? new Map<string, DiscoveredTool>();
    for (const tool of tools.slice(0, 500)) {
      const mcp = /^mcp__([^_]+(?:_[^_]+)*)__/.exec(tool.name);
      const extension = tool.sourceInfo?.path ? names.get(tool.sourceInfo.path) : undefined;
      const source: DiscoveredTool["source"] | undefined = mcp
        ? { kind: "mcp", name: mcp[1]! }
        : extension
          ? { kind: "extension", name: extension }
          : undefined;
      if (source)
        known.set(tool.name, { name: tool.name, ...(tool.description ? { description: tool.description.slice(0, 1000) } : {}), source });
    }
    if (!known.size) return;
    if (!this.seen.has(fingerprint) && this.seen.size >= 64) this.seen.delete(this.seen.keys().next().value!);
    this.seen.set(fingerprint, known);
  }

  async tools(setup: Setup): Promise<Discovered> {
    const discovered = await this.discovered(setup);
    const extra = [...(this.seen.get(setup.fingerprint)?.values() ?? [])].filter(
      (tool) => !discovered.tools.some((each) => each.name === tool.name),
    );
    return extra.length ? { ...discovered, tools: [...discovered.tools, ...extra] } : discovered;
  }
  private discovered(setup: Setup): Promise<Discovered> {
    let found = this.found.get(setup.fingerprint);
    if (!found) {
      found = this.load(setup);
      // A bounded cache: fingerprints of old setups are dropped first.
      if (this.found.size >= 64) this.found.delete(this.found.keys().next().value!);
      this.found.set(setup.fingerprint, found);
      found.catch(() => this.found.delete(setup.fingerprint));
    }
    return found;
  }

  private async load(setup: Setup): Promise<Discovered> {
    // Only listed, never run: PiSpark's own tools get nothing to call, and extensions an inert `pispark`.
    const bus = createEventBus();
    bus.on(HANDOVER, (take) => typeof take === "function" && take(listingOnly(this.models)));
    const loaded = await loadExplicitExtensions(pispark(), setup.extensionPaths, setup.folder ?? this.cwd, bus);
    try {
      const tools = loaded.extensions.flatMap((extension) =>
        [...extension.tools.values()].map(({ definition }): DiscoveredTool => ({
          name: definition.name,
          ...(definition.label ? { label: definition.label } : {}),
          ...(definition.description ? { description: definition.description } : {}),
          source: extension.path.startsWith("builtin:") ? { kind: "core" } : { kind: "extension", name: extensionName(extension.path) },
        })),
      );
      return { tools, incomplete: loaded.errors.length > 0 };
    } finally {
      loaded.runtime.invalidate("Tool discovery finished");
    }
  }
}
