<script lang="ts">
  let { up, text }: { up: boolean; text: string } = $props();
</script>

<!-- State in words and shape, never colour alone. -->
<span class="chip" class:up title={text}>
  <span class="dot" aria-hidden="true"></span>{up ? "Site up" : "Site down"}<span class="sr-only">: {text}</span>
</span>

<style>
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .dot {
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 2px;
    background: var(--danger-foreground);
  }
  .up .dot {
    border-radius: 50%;
    background: var(--success-foreground, var(--interactive-text));
  }
</style>
