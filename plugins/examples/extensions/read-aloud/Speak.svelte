<script lang="ts">
  import type { Host } from "@pispark/extension";

  let { host }: { host: Host } = $props();
  let phase = $state<"idle" | "making" | "playing">("idle");
  let problem = $state("");
  let audio: HTMLAudioElement | undefined;

  async function speak() {
    if (phase === "playing") {
      audio?.pause();
      phase = "idle";
      return;
    }
    phase = "making";
    problem = "";
    try {
      const name = String(await host.call("speak"));
      audio = new Audio(host.file(name));
      audio.onended = () => (phase = "idle");
      await audio.play();
      phase = "playing";
    } catch (error) {
      problem = (error as Error).message;
      phase = "idle";
    }
  }
</script>

<button
  type="button"
  class="ui-button"
  data-variant="ghost"
  data-size="compact"
  aria-busy={phase === "making"}
  title={problem || undefined}
  onclick={speak}
>
  {phase === "playing" ? "Stop" : phase === "making" ? "Reading…" : "Read aloud"}
</button>
{#if problem}<span class="sr-only" role="alert">{problem}</span>{/if}
