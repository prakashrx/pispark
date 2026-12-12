import { declaredSettings, fits, flagValue } from "./extension-settings.js";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join, relative } from "node:path";
import type {
  DiscoveredTool,
  ItemType,
  LayerRef,
  AgentDefinition,
  ExtensionSettingValue,
  ExtensionCatalogEntry,
  ExtensionSetting,
  AgentSummary,
  AgentTarget,
  AgentView,
  ResolvedItem,
  ResolvedTool,
  RoutineDefinition,
} from "../../contract/agent-protocol.js";
import { BUILTIN_TOOLS, DEFAULT_AGENT, digest, fail, frontmatter, parseSwitch, AgentError } from "./format.js";
import type { LayerItem, AgentStore } from "./store.js";
import { iconIn, type Icon } from "./icon.js";

const MAX_LAYERS = 16;

interface Layer {
  ref: LayerRef;
  target: AgentTarget;
  definition: AgentDefinition;
  revision: string;
}
interface Entry {
  item: LayerItem;
  resolved: ResolvedItem;
}

/** What a Pi session receives. */
export interface Setup {
  layers: LayerRef[];
  items: ResolvedItem[];
  tools: ResolvedTool[];
  settings: AgentDefinition["settings"] & {};
  /** The folder the agent works in, when it is a project agent. */
  folder?: string;
  /** The view an app agent's sessions open on. For clients: Pi has no use for it. */
  home?: string;
  instructions: { name: string; text: string }[];
  skillDirs: string[];
  prompts: {
    name: string;
    description: string;
    argumentHint?: string;
    content: string;
    filePath: string;
  }[];
  extensionPaths: string[];
  /** Pi flag values from the extensions' declared settings; a secret's holds the secret's name, resolved at session start. */
  flags?: { name: string; value: string | boolean; secret?: true }[];
  /**
   * Its extensions' secret settings: which flag, the secret it points to (if any) and whether the
   * extension needs it. Read when one of the extension's tools runs, so a secret chosen while a
   * session is open is used at once; for that reason they are not part of the fingerprint.
   */
  secretSettings?: { extension: string; flag: string; label: string; required: boolean; secret?: string }[];
  /** Environment variables for its shell commands, nearest layer first per name. */
  env?: Record<string, string>;
  /** The same, with the layer that set each: for the agent page. */
  envSources?: { name: string; value: string; setBy: LayerRef }[];
  mcpServers: Record<string, Record<string, unknown>>;
  /** Built-in tools to enable, and any tool names switched off. */
  toolsOn: string[];
  toolsOff: string[];
  /** Hash of everything above that affects the agent. */
  fingerprint: string;
  /** What it offers to run on a schedule (the nearest layer's list), each on only if switched on. */
  routines: (RoutineDefinition & { on: boolean })[];
  /** Extensions allowed to keep its sessions loaded while no one watches (`hold:<extension>`). */
  holds: string[];
}

/**
 * Default → parents (flattened: each agent once, ancestors first, in listed order) → target.
 * Each layer adds its items (a same-name item replaces the earlier one), then applies its
 * `on` and `off` switches. Later layers win.
 */
function resolveLayers(store: AgentStore, target: AgentTarget, override?: AgentDefinition): Layer[] {
  const load = (layerTarget: AgentTarget): Layer => {
    const viewing = JSON.stringify(layerTarget) === JSON.stringify(target) && override;
    if ("agent" in layerTarget && !store.exists(layerTarget)) fail("missing-parent", 400, layerTarget.agent);
    const { definition, revision } = viewing ? { definition: override, revision: "" } : store.read(layerTarget);
    const id = "agent" in layerTarget ? layerTarget.agent : "session";
    return {
      ref: {
        id,
        name: "session" in layerTarget ? "This session" : (definition.name ?? id),
      },
      target: layerTarget,
      definition,
      revision,
    };
  };
  const ordered: Layer[] = [];
  const done = new Set<string>([DEFAULT_AGENT]);
  const visit = (layer: Layer, stack: string[]) => {
    for (const parent of layer.definition.base ?? []) {
      if (stack.includes(parent)) fail("cycle", 400, parent);
      if (done.has(parent)) continue;
      visit(load({ agent: parent }), [...stack, parent]);
    }
    const key = layer.ref.id;
    if (!done.has(key) || key === "session") {
      done.add(key);
      ordered.push(layer);
    }
    if (ordered.length > MAX_LAYERS) fail("limit", 400, "layers");
  };
  const top = load(target);
  const isDefault = "agent" in target && target.agent === DEFAULT_AGENT;
  const first = isDefault ? top : load({ agent: DEFAULT_AGENT });
  if (!isDefault) visit(top, ["agent" in target ? target.agent : "session"]);
  return [first, ...ordered];
}

/**
 * What binds an agent: the folder it works in (a project agent) and the view its sessions open
 * on (an app agent). For each, the nearest layer that names one.
 */
function bound(layers: Layer[]): { folder?: string; home?: string } {
  const nearest = (key: "folder" | "home") => layers.findLast((layer) => layer.definition[key])?.definition[key];
  const folder = nearest("folder");
  const home = nearest("home");
  return { ...(folder ? { folder } : {}), ...(home ? { home } : {}) };
}
export const bindingOf = (store: AgentStore, target: AgentTarget) => bound(resolveLayers(store, target));

/** Every agent, each with its folder and home view, and the model and thinking it runs with when it names them. */
export function listAgents(store: AgentStore): AgentSummary[] {
  return store.list().map((summary) => {
    try {
      if (!summary.valid) return summary;
      const layers = resolveLayers(store, { agent: summary.id });
      const model = layers.findLast((layer) => layer.definition.settings?.model)?.definition.settings?.model;
      const thinking = layers.findLast((layer) => layer.definition.settings?.thinking)?.definition.settings?.thinking;
      return { ...summary, ...bound(layers), ...(model ? { model } : {}), ...(thinking ? { thinking } : {}) };
    } catch {
      // A missing parent or a cycle: the agent's own view says so.
      return summary;
    }
  });
}

/** Where a value set in Settings › Extensions comes from, as an agent's page says it. */
export const SETTINGS_LAYER: LayerRef = { id: "settings", name: "Settings" };

const switchKey = (type: ItemType, name: string) => `${type}:${name}`;

function fold(store: AgentStore, layers: Layer[]) {
  const entries = new Map<string, Entry>();
  const tools = new Map<string, ResolvedTool>();
  let settings: Setup["settings"] = {};
  const env = new Map<string, { value: string; setBy: LayerRef }>();
  /** Extension → setting → the value and the layer that set it; nearest layer wins per setting. */
  const extensionValues = new Map<string, Map<string, { value: ExtensionSettingValue; layer: LayerRef }>>();
  // Settings › Extensions is the first layer: what every agent starts from.
  for (const [extension, values] of Object.entries(store.extensionValues.all()))
    extensionValues.set(extension, new Map(Object.entries(values).map(([name, value]) => [name, { value, layer: SETTINGS_LAYER }])));
  for (const layer of layers) {
    for (const [extension, values] of Object.entries(layer.definition.extensionSettings ?? {})) {
      const map = extensionValues.get(extension) ?? new Map();
      for (const [name, value] of Object.entries(values)) map.set(name, { value, layer: layer.ref });
      extensionValues.set(extension, map);
    }
    for (const item of store.items(layer.target, layer.definition)) {
      const key = switchKey(item.type, item.name);
      const earlier = entries.get(key);
      entries.set(key, {
        item,
        resolved: {
          type: item.type,
          name: item.name,
          on: true,
          origin: layer.ref,
          replaced: earlier ? [...earlier.resolved.replaced, earlier.resolved.origin] : [],
          ...(item.description ? { description: item.description } : {}),
          ...(item.path ? { path: item.path } : {}),
          ...(item.reference ? { reference: item.reference } : {}),
          ...(item.unavailable ? { unavailable: true as const } : {}),
        },
      });
    }
    for (const [list, on] of [
      [layer.definition.on ?? [], true],
      [layer.definition.off ?? [], false],
    ] as const)
      for (const value of list) {
        const parsed = parseSwitch(value)!;
        if (parsed.type === "tool") {
          tools.set(parsed.name, {
            name: parsed.name,
            on,
            builtIn: (BUILTIN_TOOLS as readonly string[]).includes(parsed.name),
            setBy: layer.ref,
          });
          continue;
        }
        // What may run unattended is read by `unattendedOf`.
        if (parsed.type === "routine" || parsed.type === "hold") continue;
        const entry = entries.get(switchKey(parsed.type, parsed.name));
        // Switching an item no earlier layer provides does nothing; it may appear later.
        if (entry) {
          entry.resolved.on = on;
          entry.resolved.switchedBy = layer.ref;
        }
      }
    settings = { ...settings, ...layer.definition.settings };
    for (const [name, value] of Object.entries(layer.definition.env ?? {})) env.set(name, { value, setBy: layer.ref });
  }
  for (const name of BUILTIN_TOOLS) if (!tools.has(name)) tools.set(name, { name, on: false, builtIn: true });
  // Each extension's declared settings, with the value it has here.
  for (const { item, resolved } of entries.values()) {
    if (item.type !== "extensions" || item.unavailable || !item.location) continue;
    const declared = declaredSettings(item.location);
    if (!declared.length) continue;
    const values = extensionValues.get(item.name);
    resolved.settings = declared.map((setting) => {
      const set = values?.get(setting.name);
      if (set && fits(setting, set.value)) return { ...setting, value: set.value, setBy: set.layer };
      return setting.default === undefined ? { ...setting } : { ...setting, value: setting.default };
    });
  }
  return { entries, tools, settings, env };
}

/**
 * Cheap content identity for a skill or extension folder: its main file's text plus every file's
 * name, size and time, so editing a script, a helper or a component counts as a change.
 */
function treeIdentity(dir: string, main: string): string {
  const parts: string[] = [];
  const walk = (folder: string, depth: number) => {
    if (depth > 4 || parts.length > 256) return;
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path, depth + 1);
      else if (entry.isFile()) {
        const stat = statSync(path);
        parts.push(`${relative(dir, path)}:${stat.size}:${stat.mtimeMs}`);
      }
    }
  };
  walk(dir, 0);
  return digest(readFileSync(main) + "\n" + parts.sort().join("\n"));
}
/** An extension folder (`extensions/<name>/index.ts`) is all of its files; a single-file extension is that file. */
export const extensionIdentity = (location: string): string =>
  /^index\.(ts|js|mjs)$/.test(basename(location)) ? treeIdentity(dirname(location), location) : digest(readFileSync(location));

/**
 * What may run unattended, read from the layers alone: the routines it offers (the nearest layer's
 * list), each on only if a layer switched it on, and the extensions allowed to hold its sessions.
 */
function unattended(layers: Layer[]): Pick<Setup, "routines" | "holds"> {
  const switches = { routine: new Map<string, boolean>(), hold: new Map<string, boolean>() };
  for (const layer of layers)
    for (const [list, on] of [
      [layer.definition.on ?? [], true],
      [layer.definition.off ?? [], false],
    ] as const)
      for (const value of list) {
        const parsed = parseSwitch(value);
        if (parsed?.type === "routine" || parsed?.type === "hold") switches[parsed.type].set(parsed.name, on);
      }
  const routines = (layers.findLast((layer) => layer.definition.routines)?.definition.routines ?? []).map((routine) => ({
    ...structuredClone(routine),
    on: switches.routine.get(routine.id) === true,
  }));
  return { routines, holds: [...switches.hold].filter(([, on]) => on).map(([name]) => name) };
}
/** `unattended` for an agent or a session's layer, without reading its files. */
export const unattendedOf = (store: AgentStore, target: AgentTarget) => unattended(resolveLayers(store, target));

export function resolveSetup(store: AgentStore, target: AgentTarget): Setup {
  // A session with no layer of its own simply uses its agent.
  const effective =
    "session" in target && !store.exists(target) ? { agent: store.read(target).definition.base?.[0] ?? DEFAULT_AGENT } : target;
  const layers = resolveLayers(store, effective);
  const { entries, tools, settings, env: envSet } = fold(store, layers);
  const env = Object.fromEntries([...envSet].map(([name, v]) => [name, v.value]));
  const { folder, home } = bound(layers);
  const { routines, holds } = unattended(layers);
  const selected = [...entries.values()].filter((e) => e.resolved.on);
  const active = selected.filter((e) => !e.item.unavailable);
  const of = (type: ItemType) => active.filter((e) => e.item.type === type);
  const instructions = of("instructions").map((e) => ({
    name: e.item.name,
    text: readFileSync(e.item.location!, "utf8"),
  }));
  const prompts = of("prompts").map((e) => {
    const { data, body } = frontmatter(readFileSync(e.item.location!, "utf8"));
    return {
      name: e.item.name,
      description: e.resolved.description ?? "",
      ...(data["argument-hint"] ? { argumentHint: data["argument-hint"] } : {}),
      content: body,
      filePath: e.item.location!,
    };
  });
  const skillDirs = [...of("skills").map((e) => e.item.location!), ...of("extensions").flatMap((e) => e.item.companions ?? [])];
  const extensionPaths = of("extensions").map((e) => e.item.location!);
  const secretSettings = of("extensions").flatMap((e) =>
    (e.resolved.settings ?? [])
      .filter((s) => s.type === "secret")
      .map((s) => ({
        extension: e.item.name,
        flag: s.name,
        label: s.label ?? s.name,
        required: s.required === true,
        ...(typeof s.value === "string" ? { secret: s.value } : {}),
      })),
  );
  const flags = of("extensions").flatMap((e) =>
    (e.resolved.settings ?? [])
      .filter((s) => s.value !== undefined && s.type !== "secret")
      .map((s) => ({ name: s.name, value: flagValue(s.value!), ...(s.type === "secret" ? { secret: true as const } : {}) })),
  );
  const mcpServers = Object.fromEntries(of("mcp").map((e) => [e.item.name, e.item.config!]));
  // Built-in tools in Pi's order, then extension tools by name.
  const order = (name: string) => {
    const index = (BUILTIN_TOOLS as readonly string[]).indexOf(name);
    return index < 0 ? BUILTIN_TOOLS.length : index;
  };
  const toolList = [...tools.values()].sort((a, b) => order(a.name) - order(b.name) || a.name.localeCompare(b.name));
  const toolsOn = toolList.filter((t) => t.on && t.builtIn).map((t) => t.name);
  const toolsOff = toolList.filter((t) => !t.on).map((t) => t.name);
  const fingerprint = digest(
    JSON.stringify({
      instructions: instructions.map((i) => [i.name, digest(i.text)]),
      prompts: prompts.map((p) => [p.name, digest(p.content), p.description]),
      skills: of("skills").map((e) => [e.item.name, treeIdentity(e.item.location!, join(e.item.location!, "SKILL.md"))]),
      extensions: of("extensions").map((e) => [e.item.name, extensionIdentity(e.item.location!)]),
      mcpServers,
      sources: selected.map(({ item, resolved }) => [item.type, item.reference ?? "local:" + item.name, item.location, resolved.origin.id]),
      toolsOn,
      toolsOff,
      settings,
      flags,
      env,
      // A project agent's sessions read their folder's context files (AGENTS.md).
      ...(folder ? { project: true } : {}),
    }),
  );
  return {
    layers: layers.map((l) => l.ref),
    items: [...entries.values()].map((e) => e.resolved),
    tools: toolList,
    settings,
    ...(folder ? { folder } : {}),
    ...(home ? { home } : {}),
    instructions,
    skillDirs,
    prompts,
    extensionPaths,
    flags,
    secretSettings,
    env,
    envSources: [...envSet].map(([name, v]) => ({ name, ...v })),
    mcpServers,
    toolsOn,
    toolsOff,
    fingerprint,
    routines,
    holds,
  };
}

/**
 * Every tool the agent has, in groups: core first (Pi's built-in tools, then PiSpark's own), then
 * each extension's, then switches naming tools nothing provides now. A discovered tool is on
 * unless a layer switched it off, as in a session.
 */
function withDiscovered(switched: ResolvedTool[], discovered: DiscoveredTool[]): ResolvedTool[] {
  const byName = new Map(switched.map((tool) => [tool.name, tool]));
  const tools: ResolvedTool[] = switched.filter((tool) => tool.builtIn).map((tool) => ({ ...tool, source: { kind: "core" } }));
  for (const found of discovered) {
    if (tools.some((tool) => tool.name === found.name)) continue;
    const { name: _name, ...about } = found;
    tools.push({ ...(byName.get(found.name) ?? { name: found.name, on: true, builtIn: false }), ...about });
  }
  const group = (tool: ResolvedTool) => (!tool.source ? 2 : tool.source.kind === "core" ? 0 : 1);
  const unknown = switched.filter((tool) => !tools.some((t) => t.name === tool.name));
  return [...tools, ...unknown]
    .map((tool, index) => ({ tool, index }))
    .sort((a, b) => group(a.tool) - group(b.tool) || sourceName(a.tool).localeCompare(sourceName(b.tool)) || a.index - b.index)
    .map(({ tool }) => tool);
}
const sourceName = (tool: ResolvedTool) => (tool.source && tool.source.kind !== "core" ? tool.source.name : "");

/** The editor's view of one layer: its own definition plus everything it resolves to. */
export function viewAgent(
  store: AgentStore,
  target: AgentTarget,
  discovered?: { tools: DiscoveredTool[]; incomplete: boolean },
): AgentView {
  const { definition, revision } = store.read(target);
  try {
    const setup = resolveSetup(store, target);
    // For the page only, not part of the setup: how far saving a shared item reaches, and a skill's files.
    const used = setup.items.some((item) => item.reference?.startsWith("shared:")) ? store.usage() : undefined;
    const items = setup.items.map((item) => {
      const shared = item.reference?.startsWith("shared:");
      const files = item.type === "skills" && !item.unavailable ? store.skillFiles(item, target) : [];
      return {
        ...item,
        ...(shared && used ? { usedBy: used.get(`${item.type}:${item.name}`) ?? 0 } : {}),
        ...(files.length ? { files } : {}),
      };
    });
    return {
      target,
      definition,
      revision,
      layers: setup.layers,
      items,
      tools: discovered ? withDiscovered(setup.tools, discovered.tools) : setup.tools,
      ...(discovered?.incomplete ? { toolsIncomplete: true as const } : {}),
      settings: setup.settings,
      ...(setup.envSources?.length ? { env: setup.envSources } : {}),
      ...(setup.folder ? { folder: setup.folder } : {}),
      ...(setup.home ? { home: setup.home } : {}),
    };
  } catch (error) {
    if (!(error instanceof AgentError)) throw error;
    return {
      target,
      definition,
      revision,
      layers: [],
      items: [],
      tools: [],
      settings: {},
      error: error.code,
      ...(error.detail ? { detail: error.detail } : {}),
    };
  }
}

/** Throws if saving `definition` to `target` would leave it unresolvable through a cycle. */
export function checkCycles(store: AgentStore, target: AgentTarget, definition: AgentDefinition): void {
  try {
    resolveLayers(store, target, definition);
  } catch (error) {
    // A missing parent is reported in the view, not refused: it may be created next.
    if (error instanceof AgentError && error.code === "missing-parent") return;
    throw error;
  }
}

/**
 * The extensions that declare settings, across every agent, with the values they start from
 * (Settings › Extensions): set there, or the extension's own default.
 */
export function extensionCatalog(store: AgentStore): ExtensionCatalogEntry[] {
  const base = store.extensionValues.all();
  return [...extensionsWithSettings(store).values()].map(({ item, declared }) => {
    const icon = extensionIcon(item);
    return {
      name: item.name,
      ...(item.description ? { description: item.description } : {}),
      ...(icon ? { icon: icon.version } : {}),
      settings: declared.map((setting) => {
        const value = base[item.name]?.[setting.name];
        if (value !== undefined && fits(setting, value)) return { ...setting, value, setBy: SETTINGS_LAYER };
        return setting.default === undefined ? { ...setting } : { ...setting, value: setting.default };
      }),
    };
  });
}

/**
 * The extension whose `setting` is a choice it fills in (`pispark.settings.choices`), by its name:
 * the one in the agent's setup when an agent is given, otherwise the one Settings › Extensions
 * lists. Its entry file, or undefined when no such extension declares that setting.
 */
export function choiceExtension(store: AgentStore, name: string, setting: string, agent?: string): string | undefined {
  let location: string | undefined;
  if (agent) {
    try {
      location = resolveSetup(store, { agent }).extensionPaths.find((path) => extensionName(path) === name);
    } catch {
      return undefined;
    }
  }
  location ??= extensionsWithSettings(store).get(name)?.item.location;
  return location && declaredSettings(location).some((s) => s.name === setting && s.supplied) ? location : undefined;
}

/** An extension's name as an agent lists it: its folder, or its file without the extension. */
export function extensionName(path: string): string {
  const file = basename(path);
  return /^index\.[cm]?[jt]s$/.test(file) ? basename(dirname(path)) : basename(file, extname(file));
}

/** The icon of an extension Settings › Extensions lists, by its name. */
export function catalogIcon(store: AgentStore, name: string): Icon | undefined {
  const found = extensionsWithSettings(store).get(name);
  return found && extensionIcon(found.item);
}

/** A folder extension's own icon, beside its entry file; a single-file extension has none. */
function extensionIcon(item: LayerItem): Icon | undefined {
  return item.location && /^index\.(ts|js|mjs)$/.test(basename(item.location)) ? iconIn(dirname(item.location)) : undefined;
}

/** The extensions that declare settings, by name, the first found of each name: what agents use, then the libraries. */
function extensionsWithSettings(store: AgentStore): Map<string, { item: LayerItem; declared: ExtensionSetting[] }> {
  const found = new Map<string, { item: LayerItem; declared: ExtensionSetting[] }>();
  const add = (item: LayerItem) => {
    if (item.type !== "extensions" || item.unavailable || !item.location || found.has(item.name) || found.size >= 128) return;
    const declared = declaredSettings(item.location);
    if (declared.length) found.set(item.name, { item, declared });
  };
  // What agents use, then what the libraries offer (PiSpark's own extensions among them).
  for (const summary of store.list()) {
    if (!summary.valid || found.size >= 128) continue;
    let layers: Layer[];
    try {
      layers = resolveLayers(store, { agent: summary.id });
    } catch {
      continue;
    }
    for (const layer of layers) for (const item of store.items(layer.target, layer.definition)) add(item);
  }
  for (const item of store.libraryItems("extensions")) add(item);
  return new Map([...found].sort(([a], [b]) => a.localeCompare(b)));
}

/** Sets (or, with null, clears) a value in Settings, checked against the extension's declaration. */
export function setExtensionValue(store: AgentStore, extension: string, name: string, value: ExtensionSettingValue | null): void {
  const setting = extensionCatalog(store)
    .find((e) => e.name === extension)
    ?.settings.find((s) => s.name === name);
  if (!setting) throw new AgentError("not-found", 404);
  if (value !== null && !fits(setting, value)) throw new AgentError("invalid-input");
  store.setExtensionValue(extension, name, value ?? undefined);
}
