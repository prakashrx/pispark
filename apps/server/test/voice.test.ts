import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { Audio, Choice, PiSpark } from "../src/contract/extension.js";
import voice, { modelOf } from "../../../plugins/extensions/voice/index.js";

test("the model setting keeps provider/model; the model's own id may hold slashes", () => {
  assert.deepEqual(modelOf("openrouter/microsoft/mai-transcribe-2.5"), { provider: "openrouter", id: "microsoft/mai-transcribe-2.5" });
  assert.deepEqual(modelOf("groq/whisper-large-v3"), { provider: "groq", id: "whisper-large-v3" });
  for (const bad of ["", "openrouter", "openrouter/", "/x", 3, undefined]) assert.equal(modelOf(bad), undefined);
});

test("the mic sits beside Send; recordings go to pispark.models with the chosen model and are let go once read", async (t) => {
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
  let choices: ((o: { signal: AbortSignal }) => Promise<Choice[]> | Choice[]) | undefined;
  let available = [
    { provider: "groq", providerName: "Groq", id: "whisper-large-v3", name: "Whisper Large v3" },
    { provider: "openrouter", providerName: "OpenRouter", id: "microsoft/mai-transcribe-2.5", name: "MAI-Transcribe 2.5" },
  ];
  const sent: { model: { provider: string; id: string }; audio: Audio }[] = [];
  // PiSpark's side: what this test reads of `pispark`.
  const pispark = {
    ui: { place: (point: string, placement: object) => void (view = { point, ...placement } as typeof view) },
    settings: { choices: (setting: string, list: typeof choices) => (assert.equal(setting, "model"), (choices = list)) },
    models: {
      getAvailableOfType: async () => available,
      transcribe: async (model: { provider: string; id: string }, audio: Audio) => (sent.push({ model, audio }), { text: "Open the PR." }),
    },
  } as unknown as PiSpark;
  const pi = {
    registerFlag: (name: string) => flags.set(name, undefined),
    getFlag: (name: string) => flags.get(name),
    on: (event: string, handler: typeof start) => {
      assert.equal(event, "session_start");
      start = handler;
    },
    events: { emit: (_name: string, take: (given: unknown) => void) => take(pispark) },
  } as unknown as ExtensionAPI;
  voice(pi);
  assert.deepEqual([...flags.keys()], ["model"]);
  const signal = new AbortController().signal;
  // The setting offers the speech-to-text models of the providers the person is connected to, by provider.
  assert.deepEqual(await choices!({ signal }), [
    { value: "groq/whisper-large-v3", label: "Whisper Large v3", group: "Groq" },
    { value: "openrouter/microsoft/mai-transcribe-2.5", label: "MAI-Transcribe 2.5", group: "OpenRouter" },
  ]);

  await start!({}, { sessionManager: { getSessionDir: () => dir } });
  assert.equal(view!.point, "session.input.actions");
  assert.equal(view!.writable, true);
  const file = join(view!.files, "1.wav");
  const say = async () => {
    writeFileSync(file, "RIFF");
    try {
      return await view!.calls.transcribe!({ file: "1.wav" }, { signal });
    } finally {
      // The recording is gone either way.
      assert.equal(existsSync(file), false);
    }
  };

  // A name that isn't one of its recordings is refused before anything is read.
  await assert.rejects(view!.calls.transcribe!({ file: "../secret.wav" }, { signal }), /Unknown recording/);
  // Nothing chosen, or a choice no provider has (one saved before, say): MAI-Transcribe if it's there.
  assert.deepEqual(await say(), { text: "Open the PR." });
  flags.set("model", "microsoft/mai-transcribe-2.5");
  await say();
  assert.deepEqual(
    sent.map((s) => s.model.provider + "/" + s.model.id),
    ["openrouter/microsoft/mai-transcribe-2.5", "openrouter/microsoft/mai-transcribe-2.5"],
  );
  // The chosen one, when there; the recording goes as WAV.
  flags.set("model", "groq/whisper-large-v3");
  await say();
  assert.deepEqual(sent[2]!.model, { provider: "groq", id: "whisper-large-v3" });
  assert.equal(sent[2]!.audio.type, "audio/wav");
  assert.equal(Buffer.from(sent[2]!.audio.data).toString(), "RIFF");
  // Without MAI, the first there is; with none, it says where to connect one.
  flags.set("model", undefined);
  available = available.slice(0, 1);
  await say();
  assert.equal(sent[3]!.model.provider, "groq");
  available = [];
  await assert.rejects(say(), /connect OpenRouter, OpenAI or Groq/);
});
