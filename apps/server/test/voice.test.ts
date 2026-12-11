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
  let choices: (() => Promise<Choice[]> | Choice[]) | undefined;
  const sent: { model: { provider: string; id: string }; audio: Audio }[] = [];
  // PiSpark's side: what this test reads of `pispark`.
  const pispark = {
    ui: { place: (point: string, placement: object) => void (view = { point, ...placement } as typeof view) },
    settings: { choices: (setting: string, list: typeof choices) => (assert.equal(setting, "model"), (choices = list)) },
    models: {
      getAvailableOfType: async () => [
        { provider: "openrouter", providerName: "OpenRouter", id: "microsoft/mai-transcribe-2.5", name: "MAI-Transcribe 2.5" },
      ],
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
  // The setting offers the speech-to-text models of the providers the person is connected to, by provider.
  assert.deepEqual(await choices!(), [
    { value: "openrouter/microsoft/mai-transcribe-2.5", label: "MAI-Transcribe 2.5", group: "OpenRouter" },
  ]);

  await start!({}, { sessionManager: { getSessionDir: () => dir } });
  assert.equal(view!.point, "session.input.actions");
  assert.equal(view!.writable, true);
  const signal = new AbortController().signal;

  // A name that isn't one of its recordings is refused before anything is read.
  await assert.rejects(view!.calls.transcribe!({ file: "../secret.wav" }, { signal }), /Unknown recording/);
  // Without a model it says where to choose one, and the recording is gone either way.
  const file = join(view!.files, "1.wav");
  writeFileSync(file, "RIFF");
  await assert.rejects(view!.calls.transcribe!({ file: "1.wav" }, { signal }), /needs a speech-to-text model/);
  assert.equal(existsSync(file), false);
  // With one, the recording goes as WAV to that model, and its text comes back.
  flags.set("model", "openrouter/microsoft/mai-transcribe-2.5");
  writeFileSync(file, "RIFF");
  assert.deepEqual(await view!.calls.transcribe!({ file: "1.wav" }, { signal }), { text: "Open the PR." });
  assert.deepEqual(sent[0]!.model, { provider: "openrouter", id: "microsoft/mai-transcribe-2.5" });
  assert.equal(sent[0]!.audio.type, "audio/wav");
  assert.equal(Buffer.from(sent[0]!.audio.data).toString(), "RIFF");
  assert.equal(existsSync(file), false);
});
