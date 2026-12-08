import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import type { McpServerInfo, RegistryGroup, RegistryNeed, RegistryServer } from "../../contract/mcp-protocol.js";
import { RuntimeError } from "./errors.js";
import { fetchPublic } from "./public-fetch.js";
import { SiteIcons, type SiteIcon } from "./site-icons.js";

/** The official MCP Registry (registry.modelcontextprotocol.io), read through its public API. */
export const REGISTRY = "https://registry.modelcontextprotocol.io";

/**
 * PiSpark's picks: well-known servers published by the company behind them, by kind. The registry
 * has no ranking of its own (it leaves that to others), so these are chosen, and their details
 * come from the registry.
 */
export const PICKS: { title: string; names: string[] }[] = [
  { title: "Code", names: ["io.github.github/github-mcp-server", "app.linear/linear", "io.github.getsentry/sentry-mcp"] },
  { title: "Docs & notes", names: ["io.github.upstash/context7", "com.notion/mcp", "com.atlassian/atlassian-mcp-server"] },
  { title: "Data & cloud", names: ["com.supabase/mcp", "com.neon/mcp", "com.cloudflare.mcp/mcp", "com.stripe/mcp"] },
  { title: "Design & web", names: ["com.figma.mcp/mcp", "io.github.microsoft/playwright-mcp", "co.huggingface/hf-mcp-server"] },
];

const PAGE = 30;
const LIMIT = 2 * 1024 * 1024;
const SEARCH_MS = 5 * 60 * 1000;
const ENTRY_MS = 60 * 60 * 1000;
const KEEP = 200;
const SERVER_NAME = /^[A-Za-z0-9_-]{1,64}$/;
const BRACES = /\{[^}]*\}/;

/** The parts of a registry entry (`server.json`) PiSpark reads. */
interface RawInput {
  name?: string;
  value?: string;
  default?: string;
  description?: string;
  isRequired?: boolean;
  isSecret?: boolean;
  type?: string;
}
interface RawPackage {
  registryType?: string;
  identifier?: string;
  version?: string;
  transport?: { type?: string };
  packageArguments?: RawInput[];
  runtimeArguments?: RawInput[];
  environmentVariables?: RawInput[];
}
interface RawRemote {
  type?: string;
  url?: string;
  headers?: RawInput[];
}
export interface RawServer {
  name: string;
  title?: string;
  description?: string;
  version?: string;
  websiteUrl?: string;
  repository?: { url?: string };
  icons?: { src?: string }[];
  remotes?: RawRemote[];
  packages?: RawPackage[];
}
interface RawEntry {
  server?: RawServer;
  _meta?: Record<string, { status?: string; isLatest?: boolean } | undefined>;
}

/** What an entry becomes in Settings: a server's name there, its config, and the keys it needs. */
export interface RegistryAddition {
  name: string;
  config: Record<string, unknown>;
  needs: RegistryNeed[];
}

/** The programs PiSpark can start a package with on this computer. */
export interface Runners {
  npx: boolean;
  uvx: boolean;
}

/** Whether a program is on the PATH of the computer PiSpark runs on. */
export function onPath(program: string): boolean {
  const extensions = process.platform === "win32" ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";") : [""];
  return (process.env.PATH ?? "")
    .split(delimiter)
    .some((folder) => folder && extensions.some((ext) => existsSync(join(folder, program + ext))));
}

/** Who published an entry, from its name: a reverse domain the registry checked (`app.linear` → `linear.app`), or a GitHub account. */
export function publisherOf(name: string): { publisher: string; verified: boolean } {
  const namespace = name.split("/")[0] ?? "";
  const github = /^io\.github\.(.+)$/.exec(namespace);
  if (github) return { publisher: `github.com/${github[1]}`, verified: false };
  return { publisher: namespace.split(".").reverse().join("."), verified: true };
}

/** A short name for a server in Settings: its own part of the registry name, or its publisher's when that part says nothing. */
export function settingsName(name: string, title?: string): string {
  const slug = (text: string) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48);
  const own = slug(name.split("/")[1] ?? "")
    .replace(/(^|-)(mcp|server)(?=-|$)/g, "")
    .replace(/^-+|-+$/g, "");
  if (own) return own;
  const { publisher, verified } = publisherOf(name);
  const label = verified ? publisher.split(".").at(-2) : publisher.split("/")[1];
  return slug(label ?? "") || slug(title ?? "") || "server";
}

/**
 * What to call an entry: its title or name without "MCP" and "server", which say nothing here
 * ("Figma MCP Server" → Figma, `playwright-mcp` → Playwright), else its publisher's name.
 */
export function titleOf(raw: Pick<RawServer, "name" | "title">): string {
  const clean = (text: string) =>
    text
      .trim()
      .replace(/[\s_-]*\b(mcp([\s_-]+server)?|server)$/i, "")
      .replace(/^mcp[\s_-]+/i, "")
      .trim();
  let title = clean(raw.title ?? "") || clean(raw.name.split("/")[1] ?? "");
  if (!title) {
    const { publisher, verified } = publisherOf(raw.name);
    title = (verified ? publisher.split(".").at(-2) : publisher.split("/")[1]) ?? raw.name;
  }
  if (title === title.toLowerCase()) title = title.replace(/[-_]+/g, " ").replace(/^./, (first) => first.toUpperCase());
  return title.slice(0, 80);
}

/** A Secrets name: upper case letters, digits and _. */
const secretName = (text: string) =>
  text
    .toUpperCase()
    .replace(/[^A-Z0-9_]+/g, "_")
    .replace(/^[^A-Z]+/, "")
    .slice(0, 64);

/**
 * How PiSpark would add an entry: hosted at its streamable HTTP address first, else as an npm
 * package started with `npx`, else a PyPI one started with `uvx`. Keys it needs are `${NAME}`
 * references filled from Secrets; an optional key (a token a hosted server can do without) is used
 * only when it is `given`. Something the entry can't describe fully (an address or a required
 * argument with parts to fill in) means it isn't offered, with why.
 */
export function additionOf(
  raw: RawServer,
  runners: Runners,
  taken: Set<string>,
  given: Set<string> = new Set(),
): RegistryAddition | { unavailable: string } {
  const base = settingsName(raw.name, raw.title);
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base.slice(0, 60)}-${n}`;
  const description = (raw.description ?? "").slice(0, 300);
  const needs: RegistryNeed[] = [];
  const need = (key: string, about?: string, optional = false) => {
    if (!needs.some((n) => n.name === key))
      needs.push({ name: key, ...(about ? { description: about.slice(0, 200) } : {}), ...(optional ? { optional } : {}) });
    return `\${${key}}`;
  };

  const remote = raw.remotes?.find((r) => r.type === "streamable-http" && typeof r.url === "string");
  if (remote) {
    if (BRACES.test(remote.url!)) return { unavailable: "Its address has parts to fill in that PiSpark can't ask for yet." };
    const headers: Record<string, string> = {};
    for (const header of remote.headers ?? []) {
      if (!header.name || !(header.isRequired || header.isSecret)) continue;
      if (header.value && !BRACES.test(header.value)) headers[header.name] = header.value;
      else if (header.value) return { unavailable: "It needs a header PiSpark can't fill in yet." };
      else {
        const authorization = header.name.toLowerCase() === "authorization";
        const key = secretName(`${base}_${authorization ? "token" : header.name}`);
        const optional = !header.isRequired;
        const reference = need(key, header.description, optional);
        if (optional && !given.has(key)) continue;
        headers[header.name] = authorization ? `Bearer ${reference}` : reference;
      }
    }
    return {
      name,
      needs,
      config: { url: remote.url, ...(Object.keys(headers).length ? { headers } : {}), ...(description ? { description } : {}) },
    };
  }

  const usable = (p: RawPackage) =>
    p.transport?.type === "stdio" &&
    !!p.identifier &&
    ((p.registryType === "npm" && runners.npx) || (p.registryType === "pypi" && runners.uvx));
  const pkg = raw.packages?.find((p) => p.registryType === "npm" && usable(p)) ?? raw.packages?.find(usable);
  if (!pkg) {
    if (raw.remotes?.some((r) => r.type === "sse"))
      return { unavailable: "It only offers an old kind of connection (SSE) that PiSpark doesn't support." };
    if (raw.packages?.some((p) => p.registryType === "pypi"))
      return { unavailable: "It runs with uvx, which isn't installed on the computer PiSpark runs on." };
    if (raw.packages?.some((p) => p.registryType === "oci")) return { unavailable: "It runs in Docker, which PiSpark doesn't start." };
    return { unavailable: "It doesn't say how to connect in a way PiSpark supports." };
  }
  const args: string[] = [];
  for (const arg of [...(pkg.runtimeArguments ?? []), ...(pkg.packageArguments ?? [])]) {
    if (!arg.isRequired) continue;
    const value = arg.value ?? arg.default;
    if (value === undefined || BRACES.test(value)) return { unavailable: "It needs settings PiSpark can't ask for yet." };
    if (arg.type === "named" && arg.name) args.push(arg.name);
    args.push(value);
  }
  const env: Record<string, string> = {};
  for (const variable of pkg.environmentVariables ?? []) {
    if (!variable.name || !variable.isRequired) continue;
    env[variable.name] =
      variable.value && !BRACES.test(variable.value) && !variable.isSecret
        ? variable.value
        : need(secretName(variable.name), variable.description);
  }
  const versioned = pkg.version
    ? pkg.registryType === "npm"
      ? `${pkg.identifier}@${pkg.version}`
      : `${pkg.identifier}==${pkg.version}`
    : pkg.identifier!;
  const command =
    pkg.registryType === "npm" ? { command: "npx", args: ["-y", versioned, ...args] } : { command: "uvx", args: [versioned, ...args] };
  return { name, needs, config: { ...command, ...(Object.keys(env).length ? { env } : {}), ...(description ? { description } : {}) } };
}

const sameAddress = (a: string, b: string) => a.replace(/\/+$/, "").toLowerCase() === b.replace(/\/+$/, "").toLowerCase();

/** An entry as PiSpark offers it, with whether it is already one of the servers in Settings. */
export function offerOf(raw: RawServer, runners: Runners, settings: McpServerInfo[]): RegistryServer {
  const addition = additionOf(raw, runners, new Set());
  const { publisher, verified } = publisherOf(raw.name);
  const remote = raw.remotes?.find((r) => r.type === "streamable-http" && r.url);
  const config = "config" in addition ? addition.config : undefined;
  const pkg = raw.packages?.find((p) => p.identifier);
  const runs: RegistryServer["runs"] =
    typeof config?.url === "string" || (!config && remote)
      ? "hosted"
      : (config?.command ?? (pkg?.registryType === "pypi" ? "uvx" : "npx")) === "uvx"
        ? "python"
        : "npm";
  const where = runs === "hosted" ? (remote?.url ?? "") : (pkg?.identifier ?? "");
  const added = settings.find((s) =>
    remote?.url && s.url
      ? sameAddress(s.url, remote.url)
      : !!pkg?.identifier && !!s.command && s.command.split(" ").some((part) => part.replace(/(@|==)[^@=]*$/, "") === pkg.identifier),
  );
  const https = (text?: string) => (text && /^https:\/\//i.test(text) ? text : undefined);
  return {
    name: raw.name,
    title: titleOf(raw),
    description: (raw.description ?? "").slice(0, 300),
    version: (raw.version ?? "").slice(0, 40),
    publisher,
    verified,
    runs,
    where,
    ...(https(raw.websiteUrl) ? { website: raw.websiteUrl } : {}),
    ...(https(raw.repository?.url) ? { source: raw.repository!.url } : {}),
    needs: "needs" in addition ? addition.needs : [],
    ...("unavailable" in addition ? { unavailable: addition.unavailable } : {}),
    ...(added ? { added: added.name } : {}),
  };
}

const active = (entry: RawEntry) =>
  !!entry.server?.name && (entry._meta?.["io.modelcontextprotocol.registry/official"]?.status ?? "active") === "active";

/**
 * The official MCP Registry as Settings offers it: search, PiSpark's picks, one entry, what adding
 * one makes, and its icon. Read by this server only, so every client (a browser, the PWA, the phone
 * app) gets the same answers and none of them reaches a third party. Answers are kept a few minutes.
 */
export class McpRegistry {
  private readonly searches = new Map<string, { at: number; value: { servers: RawServer[]; next?: string } }>();
  private readonly entries = new Map<string, { at: number; value: RawServer | undefined }>();
  private readonly icons: SiteIcons;
  private runnersFound?: Runners;

  constructor(
    private readonly settings: () => McpServerInfo[],
    /** Whether Secrets holds a key by this name. */
    private readonly hasSecret: (name: string) => boolean,
    /** Reads an address of the web; the public web by default. */
    private readonly fetch: typeof fetchPublic = fetchPublic,
    private readonly runnersOf: () => Runners = () => ({ npx: onPath("npx"), uvx: onPath("uvx") }),
  ) {
    this.icons = new SiteIcons(fetch);
  }

  private get runners(): Runners {
    return (this.runnersFound ??= this.runnersOf());
  }

  private async read(path: string): Promise<unknown> {
    const got = await this.fetch(`${REGISTRY}${path}`, LIMIT);
    if (!got || got.type !== "application/json") throw new RuntimeError("unavailable", "The MCP Registry can't be reached right now.");
    try {
      return JSON.parse(got.body.toString("utf8"));
    } catch {
      throw new RuntimeError("unavailable", "The MCP Registry answered with something PiSpark can't read.");
    }
  }

  /** Servers whose name matches `query`, latest versions only, the likeliest first. */
  async search(query: string, cursor?: string): Promise<{ servers: RegistryServer[]; next?: string }> {
    const key = `${query}\n${cursor ?? ""}`;
    let found = this.searches.get(key);
    if (!found || Date.now() - found.at > SEARCH_MS) {
      const params = new URLSearchParams({
        version: "latest",
        limit: String(PAGE),
        ...(query ? { search: query } : {}),
        ...(cursor ? { cursor } : {}),
      });
      const page = (await this.read(`/v0.1/servers?${params}`)) as { servers?: RawEntry[]; metadata?: { nextCursor?: string } };
      const seen = new Set<string>();
      const servers = (page.servers ?? [])
        .filter(active)
        .map((entry) => entry.server!)
        .filter((s) => !seen.has(s.name) && !!seen.add(s.name));
      const next = page.metadata?.nextCursor;
      found = { at: Date.now(), value: { servers, ...(next && servers.length ? { next } : {}) } };
      if (this.searches.size >= KEEP) this.searches.delete(this.searches.keys().next().value!);
      this.searches.set(key, found);
      for (const server of servers) this.entries.set(server.name, { at: found.at, value: server });
    }
    const settings = this.settings();
    const offers = found.value.servers.map((server) => offerOf(server, this.runners, settings));
    // PiSpark's picks first, then what is called exactly what was asked for, then checked publishers.
    const picked = new Set(PICKS.flatMap((group) => group.names));
    const words = query.toLowerCase();
    const rank = (offer: RegistryServer) =>
      (picked.has(offer.name) ? 4 : 0) + (offer.title.toLowerCase() === words ? 2 : 0) + (offer.verified ? 1 : 0);
    offers.sort((a, b) => rank(b) - rank(a));
    return { servers: offers, ...(found.value.next ? { next: found.value.next } : {}) };
  }

  private async raw(name: string): Promise<RawServer | undefined> {
    const kept = this.entries.get(name);
    if (kept && Date.now() - kept.at < ENTRY_MS) return kept.value;
    const entry = (await this.read(`/v0.1/servers/${encodeURIComponent(name)}/versions/latest`).catch((error) => {
      if (error instanceof RuntimeError && error.code === "unavailable" && kept) return { server: kept.value };
      throw error;
    })) as RawEntry;
    const value = active(entry) ? entry.server : undefined;
    if (this.entries.size >= KEEP * 2) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(name, { at: Date.now(), value });
    return value;
  }

  /** PiSpark's picks, each with the registry's details; a pick the registry no longer has is left out. */
  async picks(): Promise<RegistryGroup[]> {
    const settings = this.settings();
    const groups = await Promise.all(
      PICKS.map(async (group) => {
        const found = await Promise.all(group.names.map((name) => this.raw(name).catch(() => undefined)));
        return { title: group.title, servers: found.filter((s): s is RawServer => !!s).map((s) => offerOf(s, this.runners, settings)) };
      }),
    );
    if (!groups.some((g) => g.servers.length)) throw new RuntimeError("unavailable", "The MCP Registry can't be reached right now.");
    return groups.filter((g) => g.servers.length);
  }

  /** What adding the entry `name` makes in Settings. */
  async addition(name: string): Promise<RegistryAddition> {
    const raw = await this.raw(name);
    if (!raw) throw new RuntimeError("not-found", "The MCP Registry doesn't have that server any more.");
    const settings = this.settings();
    const already = offerOf(raw, this.runners, settings).added;
    if (already) throw new RuntimeError("invalid-input", `It's already set up, as ${already}.`);
    const keys = offerOf(raw, this.runners, settings).needs.filter((need) => this.hasSecret(need.name));
    const addition = additionOf(raw, this.runners, new Set(settings.map((s) => s.name)), new Set(keys.map((need) => need.name)));
    if ("unavailable" in addition) throw new RuntimeError("invalid-input", addition.unavailable);
    if (!SERVER_NAME.test(addition.name)) throw new RuntimeError("invalid-input");
    return addition;
  }

  /** The icon of the entry `name`: one the registry gives, else its website's or its address's. */
  async icon(name: string): Promise<SiteIcon | undefined> {
    const raw = await this.raw(name).catch(() => undefined);
    if (!raw) return undefined;
    const pictures = (raw.icons ?? [])
      .map((i) => i.src)
      .filter((src): src is string => !!src && /^https:\/\//i.test(src))
      .reverse();
    return this.icons.icon(`registry:${name}`, pictures, sitesOf([raw.websiteUrl, ...(raw.remotes ?? []).map((r) => r.url)]));
  }

  /** The icon for a server in Settings: its address's site's. */
  async serverIcon(server: McpServerInfo): Promise<SiteIcon | undefined> {
    return server.url ? this.icons.icon(`server:${server.url}`, [], sitesOf([server.url])) : undefined;
  }
}

/** The sites to look for an icon on: each address's home page, a service's `mcp.`/`api.` host without that part first. */
export function sitesOf(addresses: (string | undefined)[]): string[] {
  const sites = new Set<string>();
  for (const address of addresses) {
    try {
      const url = new URL(address!);
      if (url.protocol !== "https:") continue;
      const host = url.hostname.replace(/^(mcp|api|server)\./, "");
      if (url.pathname.length > 1 && host === url.hostname) sites.add(`${url.origin}${url.pathname}`);
      sites.add(`https://${host}/`);
      // The service's own host may have a page where its site turns robots away.
      if (host !== url.hostname) sites.add(`${url.origin}/`);
    } catch {
      /* not an address */
    }
  }
  return [...sites].slice(0, 3);
}
