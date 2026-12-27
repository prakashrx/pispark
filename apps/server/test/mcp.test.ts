import assert from "node:assert/strict";
import { test } from "node:test";
import { join } from "node:path";
import { AgentStore } from "../src/core/agents/store.js";
import { resolveSetup } from "../src/core/agents/resolve.js";
import { McpServers } from "../src/core/runtime/mcp-servers.js";
import { mcpConfig } from "../src/core/runtime/mcp.js";
import { Secrets } from "../src/core/secrets/secrets.js";
import { SignIns } from "../src/core/sign-in/sign-in.js";
import { RuntimeError } from "../src/core/runtime/errors.js";
import { testHome } from "./fixtures/home.js";
import { once } from "node:events";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { McpHttp } from "../src/http/mcp-http.js";
import type { McpRegistry } from "../src/core/runtime/mcp-registry.js";

async function fixture(t: import("node:test").TestContext) {
  const h = await testHome("pispark-mcp-");
  const store = new AgentStore(join(h.home, "agents"), join(h.home, "sessions"), () => "dev");
  const signIns = new SignIns();
  const secrets = new Secrets(join(h.home, "secrets"), {});
  const removed: string[] = [];
  const home = async () => ({
    credentials: { forServer: () => ({}), tokens: () => undefined, remove: (name: string) => (removed.push(name), true) },
    logPath: join(h.home, "mcp.log"),
    fill: (text: string) => secrets.resolve(text).text,
  });
  const servers = new McpServers(store, home, signIns);
  t.after(async () => {
    await signIns.shutdown();
    await store.shutdown();
    await h.remove();
  });
  return { store, servers, secrets, removed };
}

test("a pasted address, another app's mcpServers, VS Code's servers or one server each add servers; anything else says why", () => {
  assert.deepEqual(McpServers.fromPaste(" https://apps.mcp.digitalocean.com/mcp "), [
    { name: "apps", config: { url: "https://apps.mcp.digitalocean.com/mcp" } },
  ]);
  assert.deepEqual(McpServers.fromPaste('{"mcpServers":{"fs":{"command":"npx","args":["-y","fs"]}}}'), [
    { name: "fs", config: { command: "npx", args: ["-y", "fs"] } },
  ]);
  assert.deepEqual(McpServers.fromPaste('{"servers":{"gh":{"url":"https://api.githubcopilot.com/mcp/"}}}')[0]!.name, "gh");
  assert.deepEqual(McpServers.fromPaste('{"url":"https://mcp.context7.com/mcp"}', "docs"), [
    { name: "docs", config: { url: "https://mcp.context7.com/mcp" } },
  ]);
  assert.throws(
    () => McpServers.fromPaste("not a server"),
    (e: unknown) => e instanceof RuntimeError && /address/.test(e.detail ?? ""),
  );
  assert.throws(
    () => McpServers.fromPaste('{"a":1}'),
    (e: unknown) => e instanceof RuntimeError && /no server/.test(e.detail ?? ""),
  );
});

test("a server set up in Settings is used by every agent until switched off; Pi checks its config; removing it signs out", async (t) => {
  const { store, servers, removed } = await fixture(t);
  servers.save("docs", { url: "https://docs.example/mcp", headers: { Authorization: "Bearer ${DOCS_TOKEN}" } });
  assert.deepEqual(
    servers.list().map((s) => [s.name, s.on, s.state.kind]),
    [["docs", true, "unchecked"]],
  );
  // Every agent's setup has it, with the key still a reference until the session fills it in.
  const setup = resolveSetup(store, { agent: "default" });
  assert.deepEqual(Object.keys(setup.mcpServers), ["docs"]);
  assert.equal((setup.mcpServers.docs!.headers as Record<string, string>).Authorization, "Bearer ${DOCS_TOKEN}");
  servers.use("docs", false);
  assert.equal(servers.list()[0]!.on, false);
  assert.deepEqual(Object.keys(resolveSetup(store, { agent: "default" }).mcpServers), []);
  assert.throws(() => servers.save("bad", { type: "sse", url: "https://x.example" }), RuntimeError);
  assert.throws(() => servers.save("bad name", { url: "https://x.example" }), RuntimeError);
  await servers.remove("docs");
  assert.deepEqual(servers.list(), []);
  assert.deepEqual(removed, ["docs"]);
});

test("a server's env, headers and client secret get their secrets filled in, one field of a secret too", async (t) => {
  const { secrets } = await fixture(t);
  secrets.write("TOK", { fields: { value: "s3cret" } });
  secrets.write("JIRA", { fields: { username: "ann", password: "hunter2" } });
  const config = {
    url: "https://jira.example/mcp",
    env: { LOGIN: "${JIRA.username}:${JIRA.password}" },
    headers: { Plain: "Bearer ${TOK}", Named: "${TOK.value}", Unclear: "${JIRA}", Unknown: "${JIRA.pin} ${JIRA.constructor} ${HOME}" },
    oauth: { clientId: "${TOK}", clientSecret: "${JIRA.password}" },
  };
  const filled = mcpConfig({ jira: config }, (text) => secrets.resolve(text).text).servers[0]!;
  assert.deepEqual(filled.config, {
    url: "https://jira.example/mcp",
    env: { LOGIN: "ann:hunter2" },
    headers: { Plain: "Bearer s3cret", Named: "s3cret", Unclear: "${JIRA}", Unknown: "${JIRA.pin} ${JIRA.constructor} ${HOME}" },
    oauth: { clientId: "${TOK}", clientSecret: "hunter2" },
  });
});

test("a check in Settings sends the server its secrets filled in", async (t) => {
  const { servers, secrets } = await fixture(t);
  secrets.write("JIRA", { fields: { username: "ann", password: "hunter2" } });
  const seen: unknown[] = [];
  const server = createServer((request, response) => {
    seen.push(request.headers.authorization);
    response.writeHead(500).end();
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const { port } = server.address() as AddressInfo;
  servers.save("jira", { url: `http://127.0.0.1:${port}/mcp`, headers: { Authorization: "Bearer ${JIRA.password}" } });
  assert.equal((await servers.check("jira")).kind, "failed");
  assert.equal(seen[0], "Bearer hunter2");
});

test("the sign-in callback finishes only a sign-in PiSpark is waiting on", async (t) => {
  const { servers } = await fixture(t);
  assert.equal(servers.callback("http://127.0.0.1:3000/oauth/callback?code=x&state=nobody"), false);
  assert.equal(servers.callback("http://127.0.0.1:3000/oauth/callback?code=x"), false);
});

test("over the remote address, the callback is read at the same https address the sign-in sent the service to", async () => {
  const seen: string[] = [];
  const servers = {
    signIn: async (_name: string, redirect: string) => (seen.push(redirect), { id: "s", token: "t" }),
    callback: (address: string) => (seen.push(address), true),
  } as unknown as McpServers;
  const http = new McpHttp(servers, {} as McpRegistry);
  const response = { writeHead: () => {}, end: () => {}, setHeader: () => {} } as unknown as ServerResponse;
  const remote = { local: false } as const;
  const host = "desk.tail0.ts.net";
  const signIn = Readable.from([Buffer.from(JSON.stringify({ name: "docs" }))]) as unknown as IncomingMessage;
  Object.assign(signIn, { method: "POST", headers: { host, "content-type": "application/json" } });
  await http.handle(signIn, response, "/api/mcp/sign-in", remote);
  await http.callback({ headers: { host }, url: "/oauth/callback?code=x&state=y" } as IncomingMessage, response, remote);
  assert.deepEqual(seen, [`https://${host}/oauth/callback`, `https://${host}/oauth/callback?code=x&state=y`]);
});
