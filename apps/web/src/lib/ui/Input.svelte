<script lang="ts">
  import type { HTMLInputAttributes } from "svelte/elements";
  let {
    value = $bindable(""),
    ref = $bindable(),
    label,
    invalid = false,
    density = "normal",
    appearance = "field",
    monospace = false,
    class: className = "",
    ...attributes
  }: Omit<HTMLInputAttributes, "value"> & {
    value?: string;
    /** The input element, for focusing it. */
    ref?: HTMLInputElement;
    label?: string;
    invalid?: boolean;
    density?: "compact" | "normal";
    /**
     * `field`: a box of its own. `inline`: a value in a line that is a box only when pointed at or
     * typed in. `underline`: a name edited in place, a line under it. `bare`: inside an InputFrame,
     * which draws the line. `composer`: the message box's.
     */
    appearance?: "field" | "inline" | "underline" | "bare" | "composer";
    monospace?: boolean;
  } = $props();
</script>

<input
  {...attributes}
  aria-label={label ?? attributes["aria-label"]}
  aria-invalid={invalid || attributes["aria-invalid"]}
  class={`ui-input ${monospace ? "font-mono" : "font-sans"} ${className}`}
  data-appearance={appearance}
  data-density={density}
  data-monospace={monospace}
  bind:value
  bind:this={ref}
/>
