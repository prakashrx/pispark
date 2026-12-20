import { readFile } from "node:fs/promises";
import Module from "node:module";
import { delimiter } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createCodemodeExtension,
  createToolSearchExtension,
  type EventBus,
  type Extension,
  type ExtensionFactory,
  type LoadExtensionsResult,
} from "@earendil-works/pi-coding-agent";
import { RuntimeError } from "./errors.js";

type ExplicitLoader = (paths: string[], cwd: string, bus: EventBus) => Promise<LoadExtensionsResult>;
type FactoryLoader = (
  factory: ExtensionFactory,
  cwd: string,
  bus: EventBus,
  runtime: LoadExtensionsResult["runtime"],
  path: string,
) => Promise<Extension>;

/** The one Pi version PiSpark reaches inside of (its explicit extension loader); any other is refused. */
export const PINNED_PI = "1.10.0";

export function assertPiBoundary(version: unknown, loader: unknown): asserts loader is ExplicitLoader {
  if (version !== PINNED_PI || typeof loader !== "function") throw new RuntimeError("sdk-version");
}

// The internal entry point is checked against the pinned SDK before use.
const packageEntry = import.meta.resolve("@earendil-works/pi-coding-agent");
let metadata: Promise<{ version?: unknown }> | undefined;
async function pinnedVersion() {
  metadata ??= readFile(new URL("../package.json", packageEntry), "utf8").then(JSON.parse);
  return (await metadata).version;
}

/**
 * Pi's built-in extensions that every session loads, as the CLI does. Their tools register
 * inactive and are switched on like any extension tool; an agent can switch them off. An extension
 * that registers the same tool replaces the built-in one, as in Pi. MCP comes with its own work.
 */
const PI_BUILT_INS: { name: string; factory: ExtensionFactory }[] = [
  { name: "codemode", factory: createCodemodeExtension() },
  { name: "tool-search", factory: createToolSearchExtension() },
];

/** The name extensions import PiSpark by: `import { extension } from "@pispark/extension"`. */
export const EXTENSION_IMPORT = "@pispark/extension";
let importFound = false;
/**
 * Lets every extension Pi loads in this process import `@pispark/extension`: the package in
 * `apps/server/modules/` goes on Node's search path, as `NODE_PATH` would put it there. Pi resolves
 * only its own packages for extensions and hands the rest to Node's `require.resolve`, which an
 * import hook doesn't reach on Node 22 (the Node releases ship), so the path is the one way that
 * works on every Node PiSpark supports. The environment is left as it was, so nothing PiSpark
 * starts inherits it. Always this PiSpark's own copy, so an extension never runs against another
 * version's.
 */
function findExtensionImport(): void {
  if (importFound) return;
  importFound = true;
  const modules = fileURLToPath(new URL("../../../modules", import.meta.url));
  const before = process.env.NODE_PATH;
  process.env.NODE_PATH = [modules, before].filter(Boolean).join(delimiter);
  try {
    (Module as unknown as { _initPaths(): void })._initPaths();
  } finally {
    if (before === undefined) delete process.env.NODE_PATH;
    else process.env.NODE_PATH = before;
  }
}

/** Where PiSpark's own extension is said to come from. */
export const OWN = "builtin:pispark";

/**
 * Compatibility debt: Pi exports discovery (which would also load a project's own `.pi/extensions`) and its
 * whole resource loader (settings, packages, project trust), but not the explicit loader both use. No
 * discovery fallback.
 */
export async function loadExplicitExtensions(
  /** PiSpark's own extension, first: its tools are reserved, and no other extension may name one of them. */
  own: ExtensionFactory,
  paths: string[],
  cwd: string,
  bus: EventBus,
  /** More of Pi's own extensions for this session (its MCP servers), loaded like the built-ins. */
  more: { name: string; factory: ExtensionFactory }[] = [],
): Promise<LoadExtensionsResult> {
  findExtensionImport();
  let loader: ExplicitLoader;
  let fromFactory: FactoryLoader;
  try {
    const module: { loadExtensions?: unknown; loadExtensionFromFactory?: unknown } = await import(
      new URL("./core/extensions/loader.js", packageEntry).href
    );
    assertPiBoundary(await pinnedVersion(), module.loadExtensions);
    if (typeof module.loadExtensionFromFactory !== "function") throw new RuntimeError("sdk-version");
    loader = module.loadExtensions;
    fromFactory = module.loadExtensionFromFactory as FactoryLoader;
  } catch {
    throw new RuntimeError("sdk-version");
  }
  let result: LoadExtensionsResult;
  try {
    result = await loader(paths, cwd, bus);
  } catch {
    throw new RuntimeError("resources");
  }
  try {
    result.extensions.unshift(await fromFactory(own, cwd, bus, result.runtime, OWN));
  } catch (error) {
    result.errors.unshift({ path: OWN, error: error instanceof Error ? error.message : "failed to load extension" });
  }
  for (const { name, factory } of [...PI_BUILT_INS, ...more]) {
    const path = `builtin:${name}`;
    try {
      const extension = await fromFactory(factory, cwd, bus, result.runtime, path);
      extension.hidden = true;
      extension.replaceable = true;
      result.extensions.push(extension);
    } catch (error) {
      result.errors.push({ path, error: error instanceof Error ? error.message : "failed to load extension" });
    }
  }
  const taken = new Set(result.extensions.filter((e) => !e.replaceable).flatMap((e) => [...e.tools.keys()]));
  result.extensions = result.extensions.filter((e) => !e.replaceable || ![...e.tools.keys()].some((tool) => taken.has(tool)));
  return result;
}

/** The store of MCP sign-ins Pi's MCP extension reads, kept in one file PiSpark chooses. */
export interface McpCredentials {
  forServer(name: string, serverUrl: string): unknown;
  tokens(name: string, serverUrl: string): unknown;
  remove(name: string, serverUrl: string): boolean;
}
/**
 * Compatibility debt: Pi's MCP extension takes a credential store, but Pi exports neither the store
 * nor the file backend it is built on. Both are reached inside the pinned SDK, as the loader is.
 */
export async function mcpCredentials(file: string, lockDir: string): Promise<McpCredentials> {
  try {
    const [{ McpOAuthCredentialStore }, { FileAuthStorageBackend }] = (await Promise.all([
      import(new URL("./extensions/mcp/oauth.js", packageEntry).href),
      import(new URL("./core/auth-storage.js", packageEntry).href),
    ])) as [{ McpOAuthCredentialStore?: unknown }, { FileAuthStorageBackend?: unknown }];
    if (
      (await pinnedVersion()) !== PINNED_PI ||
      typeof McpOAuthCredentialStore !== "function" ||
      typeof FileAuthStorageBackend !== "function"
    )
      throw new RuntimeError("sdk-version");
    const Store = McpOAuthCredentialStore as new (backend: unknown, lockDir: string) => McpCredentials;
    const Backend = FileAuthStorageBackend as new (path: string) => unknown;
    return new Store(new Backend(file), lockDir);
  } catch {
    throw new RuntimeError("sdk-version");
  }
}
