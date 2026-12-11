import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import voice, { DEFAULT_MODEL, transcribe } from "../../../plugins/extensions/voice/index.js";

const answer = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;

test("a recording goes to OpenRouter as base64 WAV with the key and model, and comes back as trimmed text", async () => {
  let sent: { url: string; init: RequestInit } | undefined;
  const send = (async (url: string, init: RequestInit) => {
    sent = { url, init };
    return new Response(JSON.stringify({ text: "  Open the PR.  " }), { status: 200 });
  }) as typeof fetch;
  assert.equal(await transcribe(Buffer.from("RIFF"), { key: "k", fetch: send }), "Open the PR.");
  assert.equal(sent!.url, "https://openrouter.ai/api/v1/audio/transcriptions");
  assert.equal((sent!.init.headers as Record<string, string>).Authorization, "Bearer k");
  assert.deepEqual(JSON.parse(sent!.init.body as string), {
    model: DEFAULT_MODEL,
    input_audio: { data: Buffer.from("RIFF").toString("base64"), format: "wav" },
  });
});

test("a refused key, no credit and other failures each say what to do, in plain words", async () => {
  const audio = Buffer.from("RIFF");
  await assert.rejects(transcribe(audio, { key: "k", fetch: answer(401, {}) }), /key was refused/);
  await assert.rejects(transcribe(audio, { key: "k", fetch: answer(402, {}) }), /out of credit/);
  await assert.rejects(transcribe(audio, { key: "k", fetch: answer(500, {}) }), /Couldn't turn that into text/);
  assert.equal(await transcribe(audio, { key: "k", fetch: answer(200, {}) }), "");
});

test("the mic sits beside Send, takes recordings into the session's folder, and lets each go once read", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pispark-voice-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const flags = new Map<string, unknown>();
  let start: ((event: unknown, ctx: unknown) => Promise<void>) | undefined;
  let view:
    | {
        point: string;
        files: string;
        writable: boolean;
        calls: Record<string, (data: unknown, o: { signal: AbortSignal }) => Promise<unknown>>;
      }
    | undefined;
  const pi = {
    registerFlag: (name: string) => flags.set(name, undefined),
    getFlag: (name: string) => flags.get(name),
    on: (event: string, handler: typeof start) => {
      assert.equal(event, "session_start");
      start = handler;
    },
    // PiSpark's side: it hands over `pispark`, whose `ui.place` is what this test reads.
    events: {
      emit: (_name: string, take: (pispark: unknown) => void) =>
        take({ ui: { place: (point: string, placement: object) => void (view = { point, ...placement } as typeof view) } }),
    },
  } as unknown as ExtensionAPI;
  voice(pi);
  assert.deepEqual([...flags.keys()], ["openrouter-key", "model"]);
  await start!({}, { sessionManager: { getSessionDir: () => dir } });
  assert.equal(view!.point, "session.input.actions");
  assert.equal(view!.writable, true);
  const signal = new AbortController().signal;

  // A name that isn't one of its recordings is refused before anything is read.
  await assert.rejects(view!.calls.transcribe!({ file: "../secret.wav" }, { signal }), /Unknown recording/);
  // Without a key it says where to choose one, and the recording is gone either way.
  const file = join(view!.files, "1.wav");
  writeFileSync(file, "RIFF");
  await assert.rejects(view!.calls.transcribe!({ file: "1.wav" }, { signal }), /needs an OpenRouter key/);
  assert.equal(existsSync(file), false);
});
