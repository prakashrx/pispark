<script lang="ts">
  import type { Receipt } from "./store.js";

  /** A receipt without a photo (a sample) drawn as the paper it would be: shop, items, total. */
  let { receipt, money }: { receipt: Receipt; money: (value: number, code?: string) => string } = $props();
  const when = $derived(receipt.date ? new Date(receipt.date).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" }) : "");
</script>

<div class="paper" aria-label={`Receipt from ${receipt.shop}`}>
  <p class="c strong">{receipt.shop?.toUpperCase()}</p>
  <p class="c">{when}</p>
  <hr />
  {#each receipt.items ?? [] as item, index (index)}
    <p class="l"><span>{item.name}</span><span>{item.price.toFixed(2)}</span></p>
  {/each}
  <hr />
  <p class="l strong"><span>TOTAL</span><span>{money(receipt.total ?? 0, receipt.currency)}</span></p>
</div>

<style>
  .paper {
    margin: 0 1.125rem 1.75rem;
    padding: 1.375rem 1.375rem 1.875rem;
    background: #fff;
    border-radius: 6px;
    color: #3a3a3a;
    font:
      12.5px/1.6 "Cascadia Mono",
      ui-monospace,
      monospace;
    transform: rotate(-1.2deg);
    box-shadow:
      0 1px 2px rgb(0 0 0 / 0.06),
      0 18px 40px -18px rgb(30 40 30 / 0.35);
    clip-path: polygon(
      0 0,
      100% 0,
      100% 97%,
      94% 100%,
      88% 97%,
      82% 100%,
      76% 97%,
      70% 100%,
      64% 97%,
      58% 100%,
      52% 97%,
      46% 100%,
      40% 97%,
      34% 100%,
      28% 97%,
      22% 100%,
      16% 97%,
      10% 100%,
      4% 97%,
      0 100%
    );
  }
  p {
    margin: 0;
  }
  .c {
    text-align: center;
  }
  .strong {
    font-weight: 700;
    letter-spacing: 0.06em;
  }
  .l {
    display: flex;
    justify-content: space-between;
    gap: 1rem;
  }
  hr {
    border: 0;
    border-top: 1px dashed #bbb;
    margin: 0.5rem 0;
  }
  @media (prefers-reduced-motion: reduce) {
    .paper {
      transform: none;
    }
  }
</style>
