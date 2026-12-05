<script lang="ts">
  /**
   * A text box with things beside it: an icon before, a clear or reveal button after. The frame
   * draws the line and the focus, the same as Input's own; the box inside is an Input with
   * `appearance="bare"`. One look for every text box, plain or framed.
   */
  import type { Snippet } from "svelte";
  let {
    leading,
    trailing,
    children,
    invalid = false,
    density = "normal",
    variant = "line",
    class: className = "",
  }: {
    leading?: Snippet;
    trailing?: Snippet;
    children: Snippet;
    invalid?: boolean;
    density?: "compact" | "normal";
    /** `line`: a thin line around it; `filled`: a quiet filled shape (a search in a sidebar). */
    variant?: "line" | "filled";
    class?: string;
  } = $props();
</script>

<div class={`ui-input-frame ${className}`} data-invalid={invalid || undefined} data-density={density} data-variant={variant}>
  {#if leading}<span class="ui-input-frame-side inline-flex items-center flex-none text-muted-foreground">{@render leading()}</span>{/if}
  {@render children()}
  {#if trailing}<span class="ui-input-frame-side inline-flex items-center flex-none text-muted-foreground">{@render trailing()}</span>{/if}
</div>
