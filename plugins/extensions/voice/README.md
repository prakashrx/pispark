# Voice

Speak instead of typing. A mic sits beside Send; what you say goes into the reply where your cursor is, so you can talk, fix a word by hand, put the cursor somewhere else and talk again.

## Use

In PiSpark, open an agent's **Extensions** and add **voice** from Bundled. It is off for every agent until you add it.

It uses a speech-to-text model of a provider you're connected to in Settings › Providers & models: OpenRouter, OpenAI or Groq, connected with an API key. Choose the model under the agent's Extensions › voice settings, or once for every agent in Settings › Extensions & MCP; the list holds every speech-to-text model those providers have. Until you choose, or when the chosen one isn't there (its provider signed out), Voice uses MAI-Transcribe 2.5 on OpenRouter, or else the first model there is.

- Tap the mic and talk; it turns red with a timer. Tap it again and the words appear about a second later. Escape while it listens throws the recording away.
- A recording stops on its own after five minutes.
- On a phone, the browser or the PiSpark app asks for the microphone the first time.

## How it works

The page records 16 kHz mono audio and saves it as a WAV in the session's folder (`extensions/voice/`). The extension hands it to `pispark.models.transcribe` with the chosen model, deletes the file, and the page puts the text in the reply with `session.insert`. PiSpark sends it to the provider with the sign-in you already have; nothing is kept. Text arrives once you stop, not word by word.

The model list comes from `pispark.models.getAvailableOfType("automatic-speech-recognition")`, given to the setting with `pispark.settings.choices`.

From `apps/server`, `npx tsx --test test/voice.test.ts` checks the extension without a microphone.
