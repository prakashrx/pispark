<script lang="ts">
  import type { Session } from "@pispark/extension";

  // Props the extension sent, plus `session`: the live session, redrawn as it changes.
  let { folder, model, session }: { folder: string; model: string; session: Session } = $props();
</script>

<dl>
  <dt>Working in</dt>
  <dd>{folder}</dd>
  <dt>Model</dt>
  <dd>{model}</dd>
  <dt>Messages</dt>
  <dd>{session.items.filter((item) => item.role === "user").length} from you</dd>
</dl>

<style>
  /* PiSpark's own colour tokens, so it looks at home in every theme. */
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.25rem 0.75rem;
    margin: 0;
    font-size: var(--text-sm);
  }
  dt {
    color: var(--muted-foreground);
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
</style>
