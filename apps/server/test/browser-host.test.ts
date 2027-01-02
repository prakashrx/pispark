import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

async function listen(port: number) {
  const server = createServer().listen(port, "127.0.0.1");
  await once(server, "listening");
  const taken = (server.address() as { port: number }).port;
  server.close();
  await once(server, "close");
  return taken;
}

test("the browser tests' server stops, frees its port and removes its folder when its test run is gone", async () => {
  const port = await listen(0);
  const child = spawn(process.execPath, ["--import", "tsx", fileURLToPath(new URL("./fixtures/browser-host.ts", import.meta.url))], {
    env: { ...process.env, PORT: String(port) },
    stdio: ["pipe", "pipe", "inherit"],
  });
  // Limited, so a server that stays is killed below instead of outliving this test.
  const exited = once(child, "exit", { signal: AbortSignal.timeout(60_000) });
  try {
    let output = "";
    child.stdout.on("data", (data) => (output += String(data)));
    const healthy = () =>
      fetch(`http://127.0.0.1:${port}/api/health`).then(
        (response) => response.ok,
        () => false,
      );
    while (!(await healthy())) {
      assert.equal(child.exitCode, null, "the test server ended before it was ready");
      await delay(50);
    }
    const workspace = /PISPARK_TEST_WORKSPACE=(.+)/.exec(output)![1]!.trim();
    assert.ok(existsSync(workspace));

    child.stdin.end();

    assert.deepEqual(await exited, [0, null]);
    assert.equal(await listen(port), port);
    assert.ok(!existsSync(workspace));
  } finally {
    child.kill("SIGKILL");
  }
});
