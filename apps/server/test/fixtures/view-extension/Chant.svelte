<script lang="ts">
  type Call = { args: { word?: string } };
  let { data }: { data: { calls: Call[]; live: boolean } } = $props();
</script>

<p>{data.live ? "Chanting" : "Chanted"} {data.calls.map((call) => call.args.word).join(", ")}</p>
