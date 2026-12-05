<script lang="ts">
  import type { HTMLTextareaAttributes } from "svelte/elements";
  let {
    value = $bindable(""),
    label,
    invalid = false,
    density = "normal",
    monospace = false,
    class: className = "",
    ...attributes
  }: Omit<HTMLTextareaAttributes, "value"> & {
    value?: string;
    label?: string;
    invalid?: boolean;
    density?: "compact" | "normal";
    monospace?: boolean;
  } = $props();
</script>

<textarea
  {...attributes}
  aria-label={label ?? attributes["aria-label"]}
  aria-invalid={invalid || attributes["aria-invalid"]}
  class={`ui-input ${monospace ? "font-mono" : "font-sans"} ${className}`}
  data-density={density}
  data-monospace={monospace}
  bind:value></textarea>
