import assert from "node:assert/strict";
import test from "node:test";
import type { OpenAnswer, Forwarding } from "../src/core/remote/remote-access.js";
import { SessionRuntime } from "../src/core/runtime/session-runtime.js";
import { testHome } from "./fixtures/home.js";
import { eventually } from "./fixtures/local-provider.js";
import { sessionText } from "./fixtures/session.js";

/** Remote access as the tool sees it, without Tailscale: records what was opened and closed. */
class FakeForwarding implements Forwarding {
  opened = new Map<number, string | undefined>();
  closed: number[] = [];
  refuse?: string;
  async ready(port: number) {
    return this.refuse ? { ok: false as const, text: this.refuse } : port > 0 ? { ok: true as const } : { ok: false as const, text: "no" };
  }
  isOpen(port: number) {
    return this.opened.has(port);
  }
  async open(port: number, session?: string): Promise<OpenAnswer> {
    const already = this.opened.has(port);
    this.opened.set(port, session);
    return {
      ok: true,
      already,
      port: { port, address: `https://desk.tail0.ts.net:${port}`, ...(session ? { session } : {}), since: "now" },
    };
  }
  async close(port: number) {
    this.closed.push(port);
    return this.opened.delete(port);
  }
  sessionsClosed: string[] = [];
  async closeSession(session: string) {
    this.sessionsClosed.push(session);
    for (const [port, owner] of this.opened) if (owner === session) this.opened.delete(port);
  }
}

test("pispark_forward asks the person each time a port isn't open; only a yes opens it, and stop closes it", async () => {
  const h = await testHome();
  h.provider.automatic = true;
  await h.agent("default", { name: "Default" });
  const folder = await h.folder("work", {});
  const runtime = new SessionRuntime(h.configuration);
  const forwarding = new FakeForwarding();
  runtime.forwarding = forwarding;
  try {
    const { id } = await runtime.create({ folder });
    const forward = async (args: object, answer?: boolean) => {
      await runtime.ensure(id);
      const run = runtime.start(id, `tool:pispark_forward:${JSON.stringify(args)}`).completion;
      if (answer !== undefined) {
        await eventually(() => runtime.session(id).extensions.dialogs.length === 1);
        const dialog = runtime.session(id).extensions.dialogs[0]!;
        assert.ok(dialog.kind === "confirm" && /Open port 5173 to your devices\?/.test(dialog.title));
        runtime.answer(id, dialog.id, answer);
      }
      await run;
      return sessionText(runtime, id);
    };
    // No: stays closed, and the agent is told.
    assert.match(await forward({ port: 5173 }, false), /kept port 5173 closed/);
    assert.equal(forwarding.opened.size, 0);
    // Yes: opened for this session, and the agent gets the address to give.
    assert.match(await forward({ port: 5173 }, true), /https:\/\/desk\.tail0\.ts\.net:5173\/ reaches port 5173/);
    assert.equal(forwarding.opened.get(5173), id);
    // Open already: no question again.
    assert.match(await forward({ port: 5173 }), /Already open/);
    // Can't be opened: why, without asking.
    forwarding.refuse = "Nothing answers on port 4000 yet. Start it first, then open it.";
    assert.match(await forward({ port: 4000 }), /Nothing answers on port 4000 yet/);
    forwarding.refuse = undefined;
    // The agent is told when it closes by itself, so it can tell the person.
    assert.match(sessionText(runtime, id), /closes when nothing listens on the port any more/);
    // Stop: closed.
    assert.match(await forward({ port: 5173, stop: true }), /Port 5173 is closed again/);
    assert.deepEqual(forwarding.closed, [5173]);
    // Archived: the session's ports close with it.
    await forward({ port: 5173 }, true);
    await runtime.archive(id);
    await eventually(() => forwarding.sessionsClosed.includes(id));
    assert.equal(forwarding.opened.has(5173), false);
    runtime.restore(id);
    // Without remote access the tool says it isn't available here.
    runtime.forwarding = undefined;
    assert.match(await forward({ port: 5173 }), /not available here/);
  } finally {
    await runtime.shutdown();
  }
});
