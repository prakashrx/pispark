# Voice

Speak instead of typing. A mic sits beside Send; what you say goes into the reply where your cursor is, so you can talk, fix a word by hand, put the cursor somewhere else and talk again.

## Use

In PiSpark, open an agent's **Extensions** and add **voice** from Bundled. It is off for every agent until you add it.

Choose an OpenRouter key under the agent's Extensions › voice settings, or once for every agent in Settings › Extensions & MCP. The key stays on the server, in your Secrets.

- Tap the mic and talk; it turns red with a timer. Tap it again and the words appear about a second later. Escape while it listens throws the recording away.
- A recording stops on its own after five minutes.
- On a phone, the browser or the PiSpark app asks for the microphone the first time.

## How it works

The page records 16 kHz mono audio and saves it as a WAV in the session's folder (`extensions/voice/`). The extension sends it to OpenRouter's speech-to-text (`/api/v1/audio/transcriptions`), deletes the file, and the page puts the text in the reply with `session.insert`. Nothing is kept, and only the recording and the chosen model go to OpenRouter.

The model is a setting: MAI-Transcribe 2.5 by default (fast and cheap), with AssemblyAI, Cohere and Whisper to choose from. Text arrives once you stop, not word by word.

From `apps/server`, `npx tsx --test test/voice.test.ts` checks the extension without a microphone.
