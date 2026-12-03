import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { Secrets } from "../src/core/secrets/secrets.js";
import { SessionRuntime } from "../src/core/runtime/session-runtime.js";
import { SessionHttp } from "../src/http/session-http.js";
import { createAppServer } from "../src/http/server.js";

async function folder(t: { after: (fn: () => unknown) => void }) {
  const root = await mkdtemp(join(tmpdir(), "pispark-secrets-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test("Secrets: values are encrypted at rest and read back on the server only", async (t) => {
  const dir = join(await folder(t), "secrets");
  const secrets = new Secrets(dir, {});
  secrets.write("GITHUB_TOKEN", { fields: { value: "ghp_supersecretvalue123" }, service: "GitHub" });
  secrets.write("SHOP_DB", { fields: { username: "shop", password: "hunter2" } });

  const vault = await readFile(join(dir, "vault.json"), "utf8");
  assert.ok(!vault.includes("ghp_supersecretvalue123") && !vault.includes("hunter2"), "no value in the file");
  if (process.platform !== "win32") assert.equal((await stat(join(dir, "vault.key"))).mode & 0o777, 0o600);

  assert.deepEqual(
    secrets.list().map(({ name, fields, service, provider }) => ({ name, fields, service, provider })),
    [
      { name: "GITHUB_TOKEN", fields: ["value"], service: "GitHub", provider: "pispark" },
      { name: "SHOP_DB", fields: ["username", "password"], service: undefined, provider: "pispark" },
    ],
  );
  // A new instance reads what the last one wrote.
  const again = new Secrets(dir, {});
  assert.equal(again.field("GITHUB_TOKEN"), "ghp_supersecretvalue123");
  assert.equal(again.field("SHOP_DB", "password"), "hunter2");
  assert.equal(again.field("SHOP_DB"), undefined, "a secret with several fields needs one named");
  assert.deepEqual(again.resolve("postgres://${SHOP_DB.username}:${SHOP_DB.password}@db/${NOPE}"), {
    text: "postgres://shop:hunter2@db/${NOPE}",
    missing: ["NOPE"],
  });

  again.remove("GITHUB_TOKEN");
  assert.deepEqual(
    again.list().map((s) => s.name),
    ["SHOP_DB"],
  );
  assert.throws(() => again.remove("GITHUB_TOKEN"), /not-found/);
});

test("Secrets: the server's environment is read-only, lists only secret-like names, and PiSpark's own wins", async (t) => {
  const dir = join(await folder(t), "secrets");
  const secrets = new Secrets(dir, { PATH: "/usr/bin", TAVILY_API_KEY: "tvly-env", GITHUB_TOKEN: "env-token", lower_key: "x" });
  assert.deepEqual(
    secrets.list().map((s) => `${s.provider}:${s.name}`),
    ["env:GITHUB_TOKEN", "env:TAVILY_API_KEY"],
  );
  assert.equal(secrets.field("TAVILY_API_KEY"), "tvly-env");
  assert.equal(secrets.field("PATH"), undefined, "PATH is not a secret");
  secrets.write("GITHUB_TOKEN", { fields: { value: "own-token" } });
  assert.equal(secrets.field("GITHUB_TOKEN"), "own-token");
  assert.deepEqual(
    secrets.list().map((s) => `${s.provider}:${s.name}`),
    ["pispark:GITHUB_TOKEN", "env:TAVILY_API_KEY"],
  );
  assert.throws(() => secrets.remove("TAVILY_API_KEY"), /not-found/, "an environment secret cannot be removed here");
});

test("Secrets: names, fields and sizes are checked", async (t) => {
  const secrets = new Secrets(join(await folder(t), "secrets"), {});
  for (const [name, fields] of [
    ["lower", { value: "x" }],
    ["OK", {}],
    ["OK", { value: "" }],
    ["OK", { "Bad-Field": "x" }],
    ["OK", { value: "x".repeat(16 * 1024 + 1) }],
  ] as const)
    assert.throws(() => secrets.write(name, { fields }), /invalid-input/);
});

test("/api/secrets: lists names, writes and removes, and never answers with a value", async (t) => {
  const root = await folder(t);
  const runtime = new SessionRuntime({ home: join(root, "pispark") });
  const handlers = new SessionHttp(runtime);
  const server = createAppServer({ sessions: handlers });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  t.after(async () => {
    await handlers.shutdown();
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
  });
  const call = (method: string, path: string, value?: unknown, headers: Record<string, string> = {}) =>
    fetch(origin + path, {
      method,
      headers: { "Content-Type": "application/json", Origin: origin, ...headers },
      ...(value === undefined ? {} : { body: JSON.stringify(value) }),
    });

  assert.equal((await call("PUT", "/api/secrets/TAVILY_API_KEY", { fields: { value: "tvly-abc123" }, service: "Tavily" })).status, 200);
  const listed = await (await call("GET", "/api/secrets")).text();
  assert.ok(listed.includes("TAVILY_API_KEY") && !listed.includes("tvly-abc123"));
  assert.equal(runtime.secrets.field("TAVILY_API_KEY"), "tvly-abc123");

  // Refused: a bad name, an unknown key in the body, a cross-site browser write, a write without Origin.
  assert.equal((await call("PUT", "/api/secrets/bad-name", { fields: { value: "x" } })).status, 404);
  assert.equal((await call("PUT", "/api/secrets/OK", { fields: { value: "x" }, extra: 1 })).status, 400);
  assert.equal((await call("PUT", "/api/secrets/OK", { fields: { value: "x" } }, { "Sec-Fetch-Site": "cross-site" })).status, 403);
  assert.equal(
    (await call("DELETE", "/api/secrets/TAVILY_API_KEY", undefined, { Origin: "", "Sec-Fetch-Site": "same-origin" })).status,
    403,
  );

  assert.equal((await call("DELETE", "/api/secrets/TAVILY_API_KEY")).status, 200);
  assert.equal((await call("DELETE", "/api/secrets/TAVILY_API_KEY")).status, 404);
  assert.deepEqual(
    ((await (await call("GET", "/api/secrets")).json()) as { secrets: unknown[] }).secrets.filter(
      (s) => (s as { provider: string }).provider === "pispark",
    ),
    [],
  );
});
