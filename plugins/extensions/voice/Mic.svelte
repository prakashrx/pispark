<script lang="ts">
  import { onDestroy } from "svelte";
  import type { Host, Session } from "@pispark/extension";

  let { session, host }: { session: Session; host: Host } = $props();

  const RATE = 16000;
  /** Long enough for a long thought; short enough to turn into text within a call. */
  const LIMIT = 5 * 60;
  // Hands the microphone's samples to the page; written here so the extension ships one file.
  const TAP = `registerProcessor("tap", class extends AudioWorkletProcessor {
    process([input]) { if (input[0]) this.port.postMessage(input[0].slice()); return true; }
  });`;

  // idle → listening → writing (turning speech into text) → idle
  let phase = $state<"idle" | "listening" | "writing">("idle");
  let seconds = $state(0);
  let problem = $state("");
  let recording: { finish(): Promise<void>; cancel(): void } | undefined;

  async function start() {
    problem = "";
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    } catch {
      problem = "The microphone isn't allowed here.";
      return;
    }
    const audio = new AudioContext({ sampleRate: RATE });
    const code = URL.createObjectURL(new Blob([TAP], { type: "text/javascript" }));
    await audio.audioWorklet.addModule(code);
    URL.revokeObjectURL(code);
    const source = audio.createMediaStreamSource(stream);
    const tap = new AudioWorkletNode(audio, "tap");
    const chunks: Float32Array[] = [];
    let samples = 0;
    tap.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
      chunks.push(data);
      samples += data.length;
      seconds = Math.floor(samples / RATE);
      if (seconds >= LIMIT) void recording?.finish();
    };
    source.connect(tap);
    const release = async () => {
      recording = undefined;
      tap.port.onmessage = null;
      source.disconnect();
      stream.getTracks().forEach((track) => track.stop());
      await audio.close();
    };
    recording = {
      cancel: () => void release().then(() => (phase = "idle")),
      finish: async () => {
        await release();
        // Under half a second: nothing was said.
        if (samples < RATE / 2) return void (phase = "idle");
        phase = "writing";
        try {
          const file = `${Date.now()}.wav`;
          await host.put(file, wav(chunks, samples));
          const { text } = (await host.call("transcribe", { file })) as { text?: string };
          if (text) session.insert(`${text} `);
        } catch (error) {
          problem = error instanceof Error ? error.message : "Couldn't turn that into text.";
        }
        phase = "idle";
      },
    };
    seconds = 0;
    phase = "listening";
  }

  function toggle() {
    if (phase === "idle") void start();
    else if (phase === "listening") void recording?.finish();
  }

  // 16-bit mono WAV: every speech-to-text model takes it.
  function wav(chunks: Float32Array[], samples: number): Blob {
    const view = new DataView(new ArrayBuffer(44 + samples * 2));
    const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
    text(0, "RIFF");
    view.setUint32(4, 36 + samples * 2, true);
    text(8, "WAVEfmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, RATE, true);
    view.setUint32(28, RATE * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    text(36, "data");
    view.setUint32(40, samples * 2, true);
    let at = 44;
    for (const chunk of chunks)
      for (const v of chunk) {
        view.setInt16(at, Math.max(-1, Math.min(1, v)) * 0x7fff, true);
        at += 2;
      }
    return new Blob([view], { type: "audio/wav" });
  }

  const label = $derived(
    phase === "listening" ? `Stop and write it down (${seconds}s)` : phase === "writing" ? "Writing it down…" : "Speak instead of typing",
  );
  onDestroy(() => recording?.cancel());
</script>

<span class="voice">
  {#if problem}<span class="problem" role="status">{problem}</span>{/if}
  {#if phase === "listening"}<span class="time" aria-hidden="true">
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </span>{/if}
  <button
    type="button"
    class="mic"
    class:listening={phase === "listening"}
    aria-label={label}
    title={label}
    aria-pressed={phase === "listening"}
    disabled={phase === "writing"}
    onclick={toggle}
    onkeydown={(event) => {
      if (event.key === "Escape" && phase === "listening") {
        event.preventDefault();
        recording?.cancel();
      }
    }}
  >
    {#if phase === "writing"}
      <span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>
    {:else}
      <svg
        viewBox="0 0 24 24"
        width="18"
        height="18"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <rect x="9" y="3" width="6" height="11" rx="3" />
        <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
      </svg>
    {/if}
  </button>
</span>

<style>
  .voice {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
  }
  .mic {
    display: inline-grid;
    place-items: center;
    width: 2.25rem;
    height: 2.25rem;
    padding: 0;
    border: none;
    border-radius: 9999px;
    background: transparent;
    color: var(--muted-foreground);
    cursor: pointer;
    transition:
      background 0.12s,
      color 0.12s;
  }
  .mic:hover:not(:disabled),
  .mic:focus-visible {
    background: var(--accent);
    color: var(--foreground);
  }
  .mic.listening {
    color: var(--danger-text, #e5484d);
    background: color-mix(in srgb, var(--danger-text, #e5484d) 12%, transparent);
    animation: pulse 1.6s ease-in-out infinite;
  }
  .mic:disabled {
    cursor: default;
  }
  .time {
    font-size: 0.8125rem;
    color: var(--danger-text, #e5484d);
    font-variant-numeric: tabular-nums;
  }
  .problem {
    font-size: 0.8125rem;
    color: var(--muted-foreground);
    max-width: 16rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .dots {
    display: inline-flex;
    gap: 3px;
  }
  .dots i {
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: currentColor;
    animation: blink 1s infinite;
  }
  .dots i:nth-child(2) {
    animation-delay: 0.15s;
  }
  .dots i:nth-child(3) {
    animation-delay: 0.3s;
  }
  @keyframes pulse {
    50% {
      background: color-mix(in srgb, var(--danger-text, #e5484d) 22%, transparent);
    }
  }
  @keyframes blink {
    50% {
      opacity: 0.3;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .mic.listening,
    .dots i {
      animation: none;
    }
  }
</style>
