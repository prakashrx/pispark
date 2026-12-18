<script lang="ts">
  /** A `dice-luck` message, drawn among the conversation's items; its data arrives as `details`. */
  let { data }: { data: { details?: { number?: number } } } = $props();
</script>

<p>🍀 Your lucky number is <b>{data.details?.number}</b></p>

<style>
  p {
    margin: 0;
    font-size: var(--text-sm);
    color: var(--muted-foreground);
  }
  b {
    color: var(--foreground);
  }
</style>
