/** Agent contract shared by the server and web client. See docs/agents.md. */
/** The agent every PiSpark has, used when none is chosen. */
export const DEFAULT_AGENT = "default";
/** The kinds of thing an agent is composed of. */
export const ITEM_TYPES = ["instructions", "skills", "prompts", "extensions", "mcp"] as const;
export type ItemType = (typeof ITEM_TYPES)[number];
export type ResourceSource = "bundled" | "shared" | "local";
export type ResourceReference = `${ResourceSource}:${string}`;
export type AgentResources = Partial<Record<ItemType, ResourceReference[]>>;
export interface AvailableResource {
  name: string;
  reference: ResourceReference;
  description?: string;
  /** For a shared resource: how many agents select it. */
  usedBy?: number;
  /** For an extension: the settings it declares, each with the value it has here and where that comes from. */
  settings?: ResolvedSetting[];
}

export interface ResolvedSetting extends ExtensionSetting {
  value?: ExtensionSettingValue;
  /** The layer that set the value; absent when it is the declared default or unset. */
  setBy?: LayerRef;
}
/** How hard a model may think, least to most. */
export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

/**
 * Switch prefixes in agent.json: `skill:review`, `instruction:tone`, `tool:bash`… Two say what
 * may run unattended and are off unless switched on: `routine:<id>` (one of its routines) and
 * `hold:<extension>` (that extension may keep its sessions loaded while no one watches).
 */
export type SwitchType = ItemType | "tool" | "routine" | "hold";
export const SWITCH_PREFIX: Record<SwitchType, string> = {
  instructions: "instruction",
  skills: "skill",
  prompts: "prompt",
  extensions: "extension",
  mcp: "mcp",
  tool: "tool",
  routine: "routine",
  hold: "hold",
};
export const switchName = (type: SwitchType, name: string) => `${SWITCH_PREFIX[type]}:${name}`;

/**
 * What an agent (typically an app) offers to run on a schedule: each run is a new session of the
 * agent. Off until the person switches it on with `routine:<id>`.
 */
export interface RoutineDefinition {
  id: string;
  name: string;
  /** Five fields, the server's local time. */
  cron: string;
  prompt: string;
}

/**
 * A setting an extension declares in its `package.json`, under `pispark.settings`, keyed by the name
 * of the Pi flag it registers (`pi.registerFlag`). PiSpark draws it and fills in the flag's value per
 * agent; the extension reads it with `pi.getFlag()`. Optional: an extension without the section
 * still works, and still works in terminal Pi.
 */
export interface ExtensionSetting {
  /** The Pi flag's name. */
  name: string;
  /**
   * `secret` holds a secret's name; PiSpark gives the extension its value. Numbers and choices reach Pi as text.
   * A `list` holds lines the extension adds and the person can remove: it is no Pi flag (`pispark.settings.list`).
   */
  type: "secret" | "text" | "number" | "boolean" | "choice" | "list";
  label?: string;
  help?: string;
  default?: ExtensionSettingValue;
  /** The extension can't do its work without it. */
  required?: true;
  /** For `choice`. */
  options?: string[];
  /** A `choice` the extension fills in when it loads (`pispark.settings.choices`): its options are asked for when shown. */
  supplied?: true;
}
export type ExtensionSettingValue = string | number | boolean | string[];
/** The first required setting that is empty, or names a secret that isn't there: what an extension needs before it can do its work. */
export function missingSetting(settings: ResolvedSetting[] | undefined, hasSecret: (name: string) => boolean): ResolvedSetting | undefined {
  return settings?.find((s) => s.required && (s.value === undefined || (s.type === "secret" && !hasSecret(String(s.value)))));
}
/** An extension with settings, as Settings › Extensions lists it: the values every agent starts from. */
export interface ExtensionCatalogEntry {
  name: string;
  description?: string;
  /** Its icon's version when it has one (`icon.svg` or `icon.png` in its folder): `extensionIcon` makes its address. */
  icon?: string;
  settings: ResolvedSetting[];
}

/** Contents of agent.json. Files in the agent folder add instructions, skills, prompts and extensions. */
export interface AgentDefinition {
  name?: string;
  description?: string;
  /** Parent agent IDs. Default is always the first layer and is never listed. */
  base?: string[];
  /** `type:name` switches. `tool:bash` turns a tool on; `skill:poetry` turns an inherited item back on. */
  on?: string[];
  /** `type:name` switches that turn inherited items or tools off. */
  off?: string[];
  /** Pi `mcp.json` server entries. Resolved, not yet connected. */
  mcpServers?: Record<string, Record<string, unknown>>;
  /** What this layer selects, by type. Nothing is selected without it. */
  resources?: AgentResources;
  settings?: { model?: string; thinking?: ThinkingLevel };
  /**
   * Values for extensions' declared settings, by extension name, then setting name. Inherited per
   * setting: the nearest layer that sets one wins. A secret setting holds the secret's name.
   */
  extensionSettings?: Record<string, Record<string, ExtensionSettingValue>>;
  /**
   * Environment variables for the agent's shell commands, inherited per name: the nearest layer that
   * sets one wins. Plain values only: a secret never reaches a command, so `${NAME}` is refused.
   */
  env?: Record<string, string>;
  /**
   * The folder on the backend host this agent always works in, which makes it a project agent.
   * Inherited like the settings: the nearest layer that names one wins.
   */
  folder?: string;
  /**
   * The key of the `session.view` its sessions open on, which makes it an app agent: opened
   * rather than talked to. Inherited like the folder.
   */
  home?: string;
  /** What it offers to run on a schedule; inherited like the folder (the nearest layer's list). */
  routines?: RoutineDefinition[];
  /** The example it was added from (`plugins/examples/apps/<id>/`): Apps marks it as one. Its own, not inherited. */
  example?: string;
}

/** An agent by ID, or the layer a session owns after an in-session edit. */
export type AgentTarget = { agent: string } | { session: string };
/**
 * Where an item's file lives: an agent or session layer, the Shared library (`<home>/resources/`),
 * or the resources the app ships (`plugins/`, read-only). Each has the same folder layout.
 */
export type ItemTarget = AgentTarget | { library: "shared" | "bundled" };

export interface LayerRef {
  /** Agent ID, or "session" for a session's own layer. */
  id: string;
  name: string;
}

export interface AgentSummary {
  id: string;
  name: string;
  description?: string;
  /** Its icon's version when it has one (`icon.svg` or `icon.png` in its folder): `agentIcon` makes its address. */
  icon?: string;
  base: string[];
  /** The folder it works in, its own or a parent's: Ask uses it instead of asking for one. */
  folder?: string;
  /** The view its sessions open on, its own or a parent's: an app agent has one. */
  home?: string;
  /** The model it runs with (`provider/id`), its own or a parent's, when one names it. */
  model?: string;
  /** The thinking level it runs at, its own or a parent's, when one names it. */
  thinking?: ThinkingLevel;
  builtIn: boolean;
  /** Shipped with the app (`plugins/agents/`): read-only, replaced by an update. Others may build on it. */
  bundled?: true;
  /** The example it is a copy of, when it was added from Examples. */
  example?: string;
  /** False when agent.json can't be read or resolved; `error` says why. */
  valid: boolean;
  error?: string;
}

/** An example PiSpark ships, offered on Apps: adding one makes a copy that is the person's own app. */
export interface ExampleSummary {
  id: string;
  name: string;
  description?: string;
  /** Its icon's version: `exampleIcon` makes its address. */
  icon?: string;
  /** The agent that is its copy, while that copy is an app. */
  added?: string;
}
export const exampleIcon = (example: ExampleSummary): string | undefined =>
  example.icon ? `/api/examples/${encodeURIComponent(example.id)}/icon?v=${encodeURIComponent(example.icon)}` : undefined;

export interface ResolvedItem {
  type: ItemType;
  name: string;
  on: boolean;
  /** The layer whose folder (or mcpServers) provides the item. */
  origin: LayerRef;
  /** Earlier layers whose item of the same name this one replaces. */
  replaced: LayerRef[];
  /** The last layer that switched it on or off, when not simply added. */
  switchedBy?: LayerRef;
  description?: string;
  reference?: ResourceReference;
  unavailable?: true;
  /**
   * File path for instructions, prompts and skills, inside where the file lives: the origin layer
   * for `local:`, the Shared library for `shared:`, the app's `plugins/` for `bundled:`.
   */
  path?: string;
  /** For a skill: its other files, relative to its folder (scripts, references…). */
  files?: string[];
  /** For a shared resource: how many agents select it. */
  usedBy?: number;
  /** For an extension: the settings it declares, each with the value it has here and where that comes from. */
  settings?: ResolvedSetting[];
}

/**
 * Where a tool comes from: PiSpark's core (Pi's built-in tools and PiSpark's own built-in
 * extension), one of the agent's extensions, or an MCP server.
 */
export type ToolSource = { kind: "core" } | { kind: "extension"; name: string } | { kind: "mcp"; name: string };
/** A tool found by loading the agent's extensions (no session, no model). */
export interface DiscoveredTool {
  name: string;
  /** The extension's short name for it. */
  label?: string;
  description?: string;
  source: ToolSource;
}
export interface ResolvedTool {
  name: string;
  on: boolean;
  builtIn: boolean;
  /** The last layer that switched it. */
  setBy?: LayerRef;
  /** Where it comes from; absent when a switch names a tool nothing provides now. */
  source?: ToolSource;
  label?: string;
  description?: string;
}

export interface AgentView {
  target: AgentTarget;
  definition: AgentDefinition;
  /** Hash of agent.json; send it back to save. Empty for a session with no layer yet. */
  revision: string;
  /** Resolution order, Default first, the viewed layer last. */
  layers: LayerRef[];
  items: ResolvedItem[];
  tools: ResolvedTool[];
  settings: { model?: string; thinking?: ThinkingLevel };
  /** The environment its commands get, each variable with the layer that set it. */
  env?: { name: string; value: string; setBy: LayerRef }[];
  /** The folder and the home view it resolves to, its own or a parent's. */
  folder?: string;
  home?: string;
  /** Some extensions could not be loaded to list their tools. */
  toolsIncomplete?: true;
  /** Set when the setup can't be resolved, e.g. a missing parent or a cycle. */
  error?: string;
  detail?: string;
}

export interface ItemFile {
  text: string;
  revision: string;
}

/** What a session reports about its agent. */
export interface SessionAgent {
  id: string;
  name: string;
  /** True once the session has its own layer on top of the agent. */
  layered: boolean;
  /** An app agent's home view: the one this session shows first. */
  home?: string;
  /** Its icon's version, when it has one. */
  icon?: string;
}

/** Where an extension's icon is read, for one that has one, as `agentIcon` does for an agent. */
export const extensionIcon = (extension: { name: string; icon?: string }): string | undefined =>
  extension.icon ? `/api/extensions/${encodeURIComponent(extension.name)}/icon?v=${encodeURIComponent(extension.icon)}` : undefined;

/** Where an agent's icon is read, for one that has one: the version keeps a changed icon from being taken for the old. */
export const agentIcon = (agent: { id: string; icon?: string }): string | undefined =>
  agent.icon ? `/api/agents/${encodeURIComponent(agent.id)}/icon?v=${encodeURIComponent(agent.icon)}` : undefined;
