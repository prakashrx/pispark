<script lang="ts">
  import { iconFrame, icons, type IconName } from "./icons";
  let { name, class: className = "" }: { name: IconName; class?: string } = $props();
</script>

<svg class={className} {...iconFrame}>
  {#each icons[name] as shape}<svelte:element this={shape.tag} {...shape.attrs} />{/each}
</svg>
