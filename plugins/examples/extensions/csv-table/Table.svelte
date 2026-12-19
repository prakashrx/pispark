<script lang="ts">
  let { data }: { data: { language: string; code: string } } = $props();

  /** Splits CSV lines into cells, honouring quotes ("a, b" stays one cell). */
  const rows = $derived(
    data.code
      .trim()
      .split(/\r?\n/)
      .map((line) =>
        [...line.matchAll(/("([^"]|"")*"|[^,]*)(,|$)/g)]
          .slice(0, -1)
          .map((cell) => cell[1]!.replace(/^"|"$/g, "").replace(/""/g, '"').trim()),
      ),
  );
  const numeric = (value: string) => /^-?[\d.,]+%?$/.test(value);
</script>

<div class="wrap">
  <table>
    {#if rows.length}
      <thead>
        <tr>
          {#each rows[0]! as cell, index (index)}<th>{cell}</th>{/each}
        </tr>
      </thead>
      <tbody>
        {#each rows.slice(1) as row, r (r)}
          <tr>
            {#each row as cell, index (index)}<td class:num={numeric(cell)}>{cell}</td>{/each}
          </tr>
        {/each}
      </tbody>
    {/if}
  </table>
</div>

<style>
  .wrap {
    overflow-x: auto;
  }
  table {
    width: auto;
    border-collapse: collapse;
    font-size: var(--text-sm);
  }
  th,
  td {
    padding: 0.375rem 0.75rem;
    border-bottom: 1px solid var(--border);
    text-align: left;
    white-space: nowrap;
  }
  th {
    font-weight: 600;
    color: var(--muted-foreground);
  }
  .num {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
</style>
