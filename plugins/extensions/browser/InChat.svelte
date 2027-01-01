<script lang="ts">
  /**
   * The browser in the conversation. At the browser's tool calls it is a stretch of them together;
   * above the reply box, the same page in one line while that stretch is scrolled away.
   */
  import type { Host, Session } from "@pispark/extension";
  import Away from "./Away.svelte";
  import Stretch, { type Call } from "./Stretch.svelte";

  let { data, host, session }: { data?: { calls: Call[]; live: boolean }; host: Host; session: Session } = $props();
</script>

{#if data}<Stretch calls={data.calls} live={data.live} {host} {session} />{:else}<Away {host} {session} />{/if}
