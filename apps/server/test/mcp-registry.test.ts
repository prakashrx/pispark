import assert from "node:assert/strict";
import { test } from "node:test";
import type { McpServerInfo } from "../src/contract/mcp-protocol.js";
import {
  additionOf,
  McpRegistry,
  offerOf,
  publisherOf,
  settingsName,
  sitesOf,
  titleOf,
  type RawServer,
} from "../src/core/runtime/mcp-registry.js";
import { isPrivateAddress } from "../src/core/runtime/public-fetch.js";
import { iconLinks } from "../src/core/runtime/site-icons.js";
import { RuntimeError } from "../src/core/runtime/errors.js";

const both = { npx: true, uvx: true };
const linear: RawServer = {
  name: "app.linear/linear",
  title: "Linear",
  description: "Issues and projects.",
  version: "1.2.0",
  websiteUrl: "https://linear.app",
  remotes: [{ type: "streamable-http", url: "https://mcp.linear.app/mcp" }],
};
const supabase: RawServer = {
  name: "com.supabase/mcp",
  version: "0.21.0",
  packages: [
    {
      registryType: "npm",
      identifier: "@supabase/mcp-server-supabase",
      version: "0.21.0",
      transport: { type: "stdio" },
      runtimeArguments: [{ name: "--read-only", type: "named" }],
      environmentVariables: [{ name: "SUPABASE_ACCESS_TOKEN", isRequired: true, isSecret: true, description: "Your token" }],
    },
  ],
};
const server = (fields: Partial<McpServerInfo>): McpServerInfo => ({ name: "x", on: true, state: { kind: "unchecked" }, ...fields });

test("the publisher is the domain the registry checked, or a GitHub account it did not", () => {
  assert.deepEqual(publisherOf("app.linear/linear"), { publisher: "linear.app", verified: true });
  assert.deepEqual(publisherOf("com.figma.mcp/mcp"), { publisher: "mcp.figma.com", verified: true });
  assert.deepEqual(publisherOf("io.github.alice/weather"), { publisher: "github.com/alice", verified: false });
});

test("a server's name in Settings is its own part of the registry name, or its publisher's when that says nothing", () => {
  assert.equal(settingsName("app.linear/linear"), "linear");
  assert.equal(settingsName("com.notion/mcp"), "notion");
  assert.equal(settingsName("com.figma.mcp/mcp"), "figma");
  assert.equal(settingsName("io.github.github/github-mcp-server"), "github");
  assert.equal(settingsName("io.github.upstash/mcp-server"), "upstash");
});

test("what an entry is called leaves out MCP and server, falling back to its publisher", () => {
  assert.equal(titleOf({ name: "com.figma.mcp/mcp", title: "Figma MCP Server" }), "Figma");
  assert.equal(titleOf({ name: "io.github.microsoft/playwright-mcp" }), "Playwright");
  assert.equal(titleOf({ name: "com.notion/mcp" }), "Notion");
  assert.equal(titleOf({ name: "com.cloudflare.mcp/mcp", title: "mcp" }), "Cloudflare");
  assert.equal(titleOf({ name: "io.github.github/github-mcp-server", title: "GitHub" }), "GitHub");
});

test("a hosted server is added by its address; a secret header becomes a key from Secrets, optional unless required", () => {
  assert.deepEqual(additionOf(linear, both, new Set()), {
    name: "linear",
    needs: [],
    config: { url: "https://mcp.linear.app/mcp", description: "Issues and projects." },
  });
  const github: RawServer = {
    name: "io.github.github/github-mcp-server",
    remotes: [
      {
        type: "streamable-http",
        url: "https://api.githubcopilot.com/mcp/",
        headers: [{ name: "Authorization", isSecret: true, description: "A token" }],
      },
    ],
  };
  const without = additionOf(github, both, new Set());
  assert.ok("config" in without);
  assert.equal(without.config.headers, undefined);
  assert.deepEqual(without.needs, [{ name: "GITHUB_TOKEN", description: "A token", optional: true }]);
  const added = additionOf(github, both, new Set(["github"]), new Set(["GITHUB_TOKEN"]));
  assert.ok("config" in added);
  assert.equal(added.name, "github-2");
  assert.deepEqual(added.config.headers, { Authorization: "Bearer ${GITHUB_TOKEN}" });
  github.remotes![0]!.headers![0]!.isRequired = true;
  const required = additionOf(github, both, new Set());
  assert.ok("config" in required);
  assert.deepEqual(required.config.headers, { Authorization: "Bearer ${GITHUB_TOKEN}" });
});

test("a package runs with npx or uvx at its version, with its required keys from Secrets; what can't be described isn't offered", () => {
  assert.deepEqual(additionOf(supabase, both, new Set()), {
    name: "supabase",
    needs: [{ name: "SUPABASE_ACCESS_TOKEN", description: "Your token" }],
    config: {
      command: "npx",
      args: ["-y", "@supabase/mcp-server-supabase@0.21.0"],
      env: { SUPABASE_ACCESS_TOKEN: "${SUPABASE_ACCESS_TOKEN}" },
    },
  });
  const python: RawServer = {
    name: "io.github.a/b",
    packages: [{ registryType: "pypi", identifier: "b-mcp", version: "1", transport: { type: "stdio" } }],
  };
  assert.deepEqual((additionOf(python, both, new Set()) as { config: object }).config, { command: "uvx", args: ["b-mcp==1"] });
  assert.match((additionOf(python, { npx: true, uvx: false }, new Set()) as { unavailable: string }).unavailable, /uvx/);
  assert.match(
    (
      additionOf(
        { name: "a.b/c", packages: [{ registryType: "oci", identifier: "x", transport: { type: "stdio" } }] },
        both,
        new Set(),
      ) as { unavailable: string }
    ).unavailable,
    /Docker/,
  );
  assert.match(
    (additionOf({ name: "a.b/c", remotes: [{ type: "sse", url: "https://x" }] }, both, new Set()) as { unavailable: string }).unavailable,
    /SSE/,
  );
  assert.ok(
    "unavailable" in
      additionOf({ name: "a.b/c", remotes: [{ type: "streamable-http", url: "https://{tenant}.x.com/mcp" }] }, both, new Set()),
  );
  const required: RawServer = {
    name: "a.b/c",
    packages: [
      {
        registryType: "npm",
        identifier: "c",
        transport: { type: "stdio" },
        packageArguments: [{ type: "named", name: "--project", isRequired: true }],
      },
    ],
  };
  assert.ok("unavailable" in additionOf(required, both, new Set()));
});

test("an offer says how it runs and whether it is already in Settings, by its address or its package", () => {
  const offer = offerOf(linear, both, [server({ name: "lin", url: "https://mcp.linear.app/mcp/" })]);
  assert.equal(offer.runs, "hosted");
  assert.equal(offer.where, "https://mcp.linear.app/mcp");
  assert.equal(offer.added, "lin");
  assert.equal(offer.verified, true);
  const pkg = offerOf(supabase, both, [server({ name: "supa", command: "npx -y @supabase/mcp-server-supabase@0.20.0" })]);
  assert.equal(pkg.runs, "npm");
  assert.equal(pkg.added, "supa");
  assert.deepEqual(pkg.needs, [{ name: "SUPABASE_ACCESS_TOKEN", description: "Your token" }]);
  assert.equal(offerOf(supabase, both, []).added, undefined);
});

test("search reads the registry once a while, keeps active latest entries once each, picks and checked publishers first", async () => {
  const asked: string[] = [];
  const page = {
    servers: [
      { server: { name: "io.github.x/linear-copy", remotes: [{ type: "streamable-http", url: "https://copy.example/mcp" }] } },
      { server: linear, _meta: { "io.modelcontextprotocol.registry/official": { status: "active" } } },
      { server: linear },
      { server: { name: "a.b/gone" }, _meta: { "io.modelcontextprotocol.registry/official": { status: "deleted" } } },
    ],
    metadata: { nextCursor: "next-1" },
  };
  const registry = new McpRegistry(
    () => [],
    () => false,
    async (url) => {
      asked.push(url);
      return { type: "application/json", body: Buffer.from(JSON.stringify(page)), url };
    },
    () => both,
  );
  const found = await registry.search("linear");
  assert.deepEqual(
    found.servers.map((s) => s.name),
    ["app.linear/linear", "io.github.x/linear-copy"],
  );
  assert.equal(found.next, "next-1");
  assert.match(asked[0]!, /\/v0\.1\/servers\?version=latest&limit=30&search=linear$/);
  await registry.search("linear");
  assert.equal(asked.length, 1);
  // Adding uses what search found, without asking again.
  assert.equal((await registry.addition("app.linear/linear")).name, "linear");
  assert.equal(asked.length, 1);
});

test("an unreachable registry says so in words; a server already added isn't added twice", async () => {
  const down = new McpRegistry(
    () => [],
    () => false,
    async () => undefined,
    () => both,
  );
  await assert.rejects(down.search(""), (error: unknown) => error instanceof RuntimeError && error.code === "unavailable");
  await assert.rejects(down.picks(), (error: unknown) => error instanceof RuntimeError && error.code === "unavailable");
  const added = new McpRegistry(
    () => [server({ name: "linear", url: "https://mcp.linear.app/mcp" })],
    () => false,
    async (url) => ({ type: "application/json", body: Buffer.from(JSON.stringify({ server: linear })), url }),
    () => both,
  );
  await assert.rejects(added.addition("app.linear/linear"), /Session runtime: invalid-input/);
});

test("only public addresses are read; icons are looked for on a service's own site", () => {
  for (const address of [
    "127.0.0.1",
    "10.1.2.3",
    "192.168.0.4",
    "172.20.0.1",
    "169.254.169.254",
    "100.100.1.1",
    "::1",
    "fd00::1",
    "::ffff:10.0.0.1",
    "0.0.0.0",
  ])
    assert.equal(isPrivateAddress(address), true, address);
  for (const address of ["8.8.8.8", "172.32.0.1", "2606:4700::1111"]) assert.equal(isPrivateAddress(address), false, address);
  assert.deepEqual(sitesOf(["https://mcp.linear.app/mcp", "http://plain.example", "nonsense"]), [
    "https://linear.app/",
    "https://mcp.linear.app/",
  ]);
  assert.deepEqual(sitesOf(["https://supabase.com/mcp"]), ["https://supabase.com/mcp", "https://supabase.com/"]);
  assert.deepEqual(
    iconLinks(
      '<link rel="icon" href="/a.ico"><link rel="apple-touch-icon" sizes="180x180" href="https://cdn.x/t.png"><link rel="stylesheet" href="s.css">',
      "https://x.com/p",
    ),
    ["https://cdn.x/t.png", "https://x.com/a.ico"],
  );
});
