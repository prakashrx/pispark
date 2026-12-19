<script lang="ts">
  import type { Host } from "@pispark/extension";
  import type { Receipt } from "./store.js";
  import Paper from "./Paper.svelte";

  let { receipts, categories, host }: { receipts: Receipt[]; categories: string[]; host: Host } = $props();

  const COLORS: Record<string, string> = {
    Groceries: "#17784f",
    "Eating out": "#e0a23a",
    Transport: "#5b7cf6",
    Home: "#d9634a",
    Shopping: "#b257c9",
    Health: "#2aa5b8",
    Other: "#b9b4a8",
  };
  // Local dates, as the person reads them ("sv" writes YYYY-MM-DD).
  const monthOf = (date?: string) => (date ?? new Date().toLocaleDateString("sv")).slice(0, 7);
  const shift = (month: string, by: number) => {
    const date = new Date(`${month}-15T12:00`);
    date.setMonth(date.getMonth() + by);
    return date.toLocaleDateString("sv").slice(0, 7);
  };
  const monthName = (month: string, year = false) =>
    new Date(`${month}-15T12:00`).toLocaleDateString(undefined, { month: "long", ...(year ? { year: "numeric" } : {}) });

  let month = $state(monthOf());
  let selected = $state<string>();
  let opened = $state(false);
  let dragging = $state(false);
  let problem = $state("");
  let picker = $state<HTMLInputElement>();

  const done = $derived(receipts.filter((each) => each.status === "done"));
  const inMonth = (which: string) => done.filter((each) => monthOf(each.date) === which);
  const shown = $derived(inMonth(month));
  const currency = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const each of shown) counts.set(each.currency ?? "USD", (counts.get(each.currency ?? "USD") ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "USD";
  });
  const money = (value: number, code = currency) => {
    try {
      return new Intl.NumberFormat(undefined, { style: "currency", currency: code, currencyDisplay: "narrowSymbol" }).format(value);
    } catch {
      return value.toFixed(2);
    }
  };
  const sum = (list: Receipt[]) => list.reduce((total, each) => total + (each.total ?? 0), 0);
  const total = $derived(sum(shown));
  const before = $derived(sum(inMonth(shift(month, -1))));
  const split = $derived(
    categories
      .map((name) => ({ name, value: sum(shown.filter((each) => each.category === name)) }))
      .filter((each) => each.value > 0)
      .sort((a, b) => b.value - a.value),
  );
  // Rows: what is being read or failed (always), then the month's, newest first, by day.
  const pending = $derived(receipts.filter((each) => each.status !== "done"));
  const days = $derived.by(() => {
    const groups = new Map<string, Receipt[]>();
    for (const each of [...shown].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "")))
      groups.set(each.date!.slice(0, 10), [...(groups.get(each.date!.slice(0, 10)) ?? []), each]);
    return [...groups];
  });
  const current = $derived(receipts.find((each) => each.id === selected) ?? pending[0] ?? days[0]?.[1][0]);
  const samples = $derived(receipts.some((each) => each.sample));
  const dayName = (day: string) => {
    const today = new Date().toLocaleDateString("sv");
    if (day === today) return "Today";
    return new Date(`${day}T12:00`).toLocaleDateString(undefined, { weekday: "long", day: "numeric" });
  };
  const whole = (value: number) => money(value).replace(/[.,]\d{2}(?=\D*$)/, "");
  const cents = (value: number) => /[.,]\d{2}(?=\D*$)/.exec(money(value))?.[0] ?? "";

  async function upload(file: File | undefined) {
    problem = "";
    if (!file) return;
    const extension = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" }[file.type];
    if (!extension) return void (problem = "That isn't a photo this app can read: use a JPEG, PNG or WebP.");
    const name = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}.${extension}`;
    try {
      await host.put(name, file);
      selected = String(await host.call("added", name));
      month = monthOf();
    } catch (error) {
      problem = (error as Error).message;
    }
  }
  const act = (name: string, data?: unknown) =>
    host.call(name, data).catch((error: Error) => {
      problem = error.message;
    });
  async function ask() {
    const id = await act("ask", month);
    if (typeof id === "string") await host.openSession(id);
  }
  function pick(receipt: Receipt) {
    selected = receipt.id;
    opened = true;
  }
</script>

<svelte:window onkeydown={(event) => event.key === "Escape" && (opened = false)} />

<div
  class="app"
  class:dragging
  role="region"
  aria-label="Receipts"
  ondragover={(event) => {
    event.preventDefault();
    dragging = true;
  }}
  ondragleave={() => (dragging = false)}
  ondrop={(event) => {
    event.preventDefault();
    dragging = false;
    void upload(event.dataTransfer?.files[0]);
  }}
>
  <input
    bind:this={picker}
    class="picker"
    type="file"
    accept="image/*"
    capture="environment"
    onchange={(event) => upload(event.currentTarget.files?.[0])}
  />
  <div class="page" class:opened>
    <header class="bar">
      <span class="brand"><span class="mark" aria-hidden="true"></span>Receipts</span>
      <nav class="months" aria-label="Month">
        <button type="button" class="chev" aria-label="Previous month" onclick={() => (month = shift(month, -1))}>‹</button>
        <b aria-live="polite">{monthName(month, monthOf() !== month && month.slice(0, 4) !== monthOf().slice(0, 4))}</b>
        <button type="button" class="chev" aria-label="Next month" disabled={month >= monthOf()} onclick={() => (month = shift(month, 1))}>
          ›
        </button>
      </nav>
      <button type="button" class="snap top" onclick={() => picker?.click()}>
        <span class="cam" aria-hidden="true"></span>Add a receipt
      </button>
    </header>

    <div class="grid">
      <section class="main">
        {#if samples}<p class="note">These three are samples. Snap your first receipt and they go.</p>{/if}
        {#if problem}<p class="problem" role="alert">{problem}</p>{/if}
        <p class="label">Spent in {monthName(month)}</p>
        <p class="total">{whole(total)}<small>{cents(total)}</small></p>
        {#if before > 0}
          <p class="delta">
            {#if total <= before}<b>{money(before - total)} less</b> than {monthName(shift(month, -1))}{:else}<b class="more">
                {money(total - before)} more
              </b>
              than {monthName(shift(month, -1))}{/if}
          </p>
        {/if}
        {#if split.length}
          <div class="stack" aria-hidden="true">
            {#each split as part (part.name)}<i style:flex={part.value} style:background={COLORS[part.name]}></i>{/each}
          </div>
          <ul class="legend">
            {#each split as part (part.name)}
              <li><i style:background={COLORS[part.name]}></i>{part.name} <b>{whole(part.value)}</b></li>
            {/each}
          </ul>
        {/if}

        <div class="list">
          {#each pending as receipt (receipt.id)}
            <button type="button" class="row" class:sel={current?.id === receipt.id} onclick={() => pick(receipt)}>
              <span class="thumb">
                {#if receipt.photo}<img src={host.file(receipt.photo)} alt="" />{/if}
              </span>
              <span class="what">
                {#if receipt.status === "reading"}
                  <span class="shop dim">Reading…</span><span class="shim"></span>
                {:else}
                  <span class="shop">Couldn't read this one</span><span class="cat">{receipt.error}</span>
                {/if}
              </span>
              {#if receipt.status === "reading"}<span class="shim short"></span>{:else}<span class="retry">Try again</span>{/if}
            </button>
          {/each}
          {#each days as [day, list] (day)}
            <p class="day">{dayName(day)}</p>
            {#each list as receipt (receipt.id)}
              <button type="button" class="row" class:sel={current?.id === receipt.id} onclick={() => pick(receipt)}>
                <span class="thumb">
                  {#if receipt.photo}<img src={host.file(receipt.photo)} alt="" />{/if}
                </span>
                <span class="what">
                  <span class="shop">{receipt.shop}</span>
                  <span class="cat"><i style:background={COLORS[receipt.category ?? "Other"]}></i>{receipt.category}</span>
                </span>
                <span class="amount">{money(receipt.total ?? 0, receipt.currency)}</span>
              </button>
            {/each}
          {:else}
            {#if !pending.length}<p class="empty">Nothing in {monthName(month)}.</p>{/if}
          {/each}
        </div>
      </section>

      <aside class="detail" aria-label="Receipt">
        {#if current}
          <button type="button" class="back" onclick={() => (opened = false)}>‹ {monthName(month)}</button>
          {#if current.photo}
            <img class="photo" src={host.file(current.photo)} alt={`Receipt from ${current.shop ?? "a shop"}`} />
          {:else}
            <Paper receipt={current} {money} />
          {/if}
          {#if current.status === "done"}
            <dl class="fields">
              <dt><label for="shop">Shop</label></dt>
              <dd>
                <input
                  id="shop"
                  value={current.shop}
                  onchange={(event) => act("change", { id: current.id, field: "shop", value: event.currentTarget.value })}
                />
              </dd>
              <dt><label for="date">Date</label></dt>
              <dd>
                <input
                  id="date"
                  type="date"
                  value={current.date?.slice(0, 10)}
                  onchange={(event) => act("change", { id: current.id, field: "date", value: event.currentTarget.value })}
                />
              </dd>
              <dt><label for="total">Total</label></dt>
              <dd>
                <input
                  id="total"
                  inputmode="decimal"
                  value={current.total?.toFixed(2)}
                  onchange={(event) => act("change", { id: current.id, field: "total", value: event.currentTarget.value })}
                />
              </dd>
              <dt><label for="category">Category</label></dt>
              <dd>
                <select
                  id="category"
                  value={current.category}
                  style:--c={COLORS[current.category ?? "Other"]}
                  onchange={(event) => act("change", { id: current.id, field: "category", value: event.currentTarget.value })}
                >
                  {#each categories as name (name)}<option>{name}</option>{/each}
                </select>
              </dd>
              {#if current.items?.length}
                <dt>Items</dt>
                <dd class="plain">
                  {current.items.length} · {current.items
                    .slice(0, 3)
                    .map((item) => item.name.toLowerCase())
                    .join(", ")}{current.items.length > 3 ? "…" : ""}
                </dd>
              {/if}
            </dl>
          {:else if current.status === "failed"}
            <p class="problem">{current.error}</p>
            <button type="button" class="text" onclick={() => act("retry", current.id)}>Try again</button>
          {/if}
          <div class="actions">
            {#if shown.length}<button type="button" class="text" onclick={ask}>Ask about my spending →</button>{/if}
            {#if !current.sample}<button
                type="button"
                class="text quiet"
                onclick={() => act("remove", current.id).then(() => (opened = false))}
              >
                Remove
              </button>{/if}
          </div>
        {/if}
      </aside>
    </div>
    <div class="dock">
      <button type="button" class="snap" onclick={() => picker?.click()}><span class="cam" aria-hidden="true"></span>Snap a receipt</button>
    </div>
  </div>
</div>

<style>
  .app {
    /* One palette for light and one for dark: it follows PiSpark's theme (and the system's elsewhere),
       so PiSpark's own parts drawn inside the app always match it. */
    color-scheme: inherit;
    --bg: light-dark(#fbfaf7, #121513);
    --ink: light-dark(#17201b, #e9ede9);
    --mute: light-dark(#6b736d, #98a29a);
    --line: light-dark(#ebe8e1, #262b27);
    --accent: light-dark(#17784f, #52c08f);
    --soft: light-dark(#e9f4ee, #17271e);
    --hover: light-dark(#f5f3ee, #1a1e1b);
    --selected: light-dark(#f1efe9, #20251f);
    --card: light-dark(#fff, #1b1f1c);
    --stripe: light-dark(#cfcabd, #3a413b);
    --stripe-soft: light-dark(#e3dfd5, #2c322d);
    --danger: light-dark(#b42318, #f97066);
    --warning: light-dark(#b45309, #f5a524);
    min-height: 100cqh;
    container-type: inline-size;
    background: var(--bg);
    color: var(--ink);
    font:
      15px/1.45 Inter,
      system-ui,
      "Segoe UI",
      sans-serif;
  }
  .app.dragging {
    box-shadow: inset 0 0 0 3px var(--accent);
  }
  .picker {
    display: none;
  }
  button {
    font: inherit;
    color: inherit;
    background: none;
    border: 0;
    cursor: pointer;
  }
  button:focus-visible,
  input:focus-visible,
  select:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .page {
    max-width: 70rem;
    margin: 0 auto;
    padding: 0 2.5rem 3rem;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 1.125rem 0;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    font-weight: 650;
    font-size: 1.0625rem;
  }
  .mark {
    width: 1.75rem;
    height: 1.75rem;
    border-radius: 0.5rem;
    background: linear-gradient(160deg, #2a9a68, #0f5c3b);
    position: relative;
  }
  .mark::after {
    content: "";
    position: absolute;
    inset: 0.375rem 0.5rem;
    background: var(--card);
    clip-path: polygon(0 0, 100% 0, 100% 100%, 83% 90%, 66% 100%, 50% 90%, 33% 100%, 17% 90%, 0 100%);
  }
  .months {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 0.25rem;
    color: var(--mute);
  }
  .months b {
    color: var(--ink);
    font-weight: 550;
    min-width: 6.5rem;
    text-align: center;
  }
  .chev {
    width: 2.25rem;
    height: 2.25rem;
    border-radius: 0.5rem;
    font-size: 1.125rem;
  }
  .chev:hover:not(:disabled) {
    background: var(--hover);
  }
  .chev:disabled {
    opacity: 0.3;
    cursor: default;
  }
  .snap {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    background: var(--ink);
    color: var(--bg);
    border-radius: 999px;
    padding: 0.5rem 1rem;
    font-weight: 550;
    font-size: 0.875rem;
  }
  .snap:hover {
    background: color-mix(in srgb, var(--ink) 85%, var(--bg));
  }
  .cam {
    width: 1rem;
    height: 0.75rem;
    border: 2px solid currentColor;
    border-radius: 3px;
    position: relative;
  }
  .cam::after {
    content: "";
    position: absolute;
    inset: 1px 3px;
    border: 2px solid currentColor;
    border-radius: 50%;
  }
  .grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 22rem;
    gap: 3rem;
  }
  .note {
    margin: 0 0 1.25rem;
    padding: 0.625rem 0.875rem;
    border-radius: 0.625rem;
    background: var(--soft);
    color: var(--accent);
    font-size: 0.875rem;
  }
  .problem {
    margin: 0 0 1rem;
    color: var(--danger);
    font-size: 0.875rem;
  }
  .label {
    margin: 0.5rem 0 0;
    color: var(--mute);
    font-size: 0.8125rem;
    letter-spacing: 0.02em;
    text-transform: uppercase;
  }
  .total {
    margin: 0.375rem 0 0.25rem;
    font-size: 4rem;
    font-weight: 650;
    letter-spacing: -0.035em;
    line-height: 1.05;
    font-variant-numeric: tabular-nums;
  }
  .total small {
    font-size: 1.75rem;
    color: var(--mute);
    font-weight: 500;
  }
  .delta {
    margin: 0;
    color: var(--mute);
    font-size: 0.875rem;
  }
  .delta b {
    color: var(--accent);
    font-weight: 550;
  }
  .delta b.more {
    color: var(--warning);
  }
  .stack {
    display: flex;
    height: 0.625rem;
    gap: 3px;
    border-radius: 999px;
    overflow: hidden;
    margin: 1.75rem 0 0.875rem;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem 1.375rem;
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: 0.84rem;
    color: var(--mute);
  }
  .legend li {
    display: flex;
    align-items: center;
    gap: 0.4375rem;
  }
  .legend i,
  .cat i {
    width: 0.5625rem;
    height: 0.5625rem;
    border-radius: 3px;
    display: block;
  }
  .legend b {
    color: var(--ink);
    font-weight: 550;
  }
  .list {
    margin-top: 2.25rem;
  }
  .day {
    margin: 0;
    padding: 1.125rem 0 0.375rem;
    color: var(--mute);
    font-size: 0.78rem;
    letter-spacing: 0.02em;
    text-transform: uppercase;
  }
  .row {
    display: grid;
    grid-template-columns: 2.5rem 1fr auto;
    gap: 0.875rem;
    align-items: center;
    width: calc(100% + 1.25rem);
    margin: 0 -0.625rem;
    padding: 0.6875rem 0.625rem;
    border-radius: 0.75rem;
    text-align: left;
  }
  .row:hover {
    background: var(--hover);
  }
  .row.sel {
    background: var(--selected);
  }
  .thumb {
    width: 2.5rem;
    height: 3rem;
    border-radius: 0.4375rem;
    background: var(--card);
    border: 1px solid var(--line);
    overflow: hidden;
    position: relative;
  }
  .thumb:empty::before {
    content: "";
    position: absolute;
    left: 7px;
    right: 7px;
    top: 8px;
    height: 3px;
    background: var(--stripe);
    box-shadow:
      0 7px 0 var(--stripe-soft),
      0 14px 0 var(--stripe-soft),
      0 21px 0 var(--stripe-soft),
      0 28px 0 var(--stripe);
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .what {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .shop {
    font-weight: 550;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .dim {
    color: var(--mute);
    font-weight: 500;
  }
  .cat {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    font-size: 0.8125rem;
    color: var(--mute);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .amount {
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .retry {
    color: var(--accent);
    font-size: 0.875rem;
    font-weight: 550;
  }
  .shim {
    display: block;
    height: 0.625rem;
    width: 5.5rem;
    margin-top: 0.375rem;
    border-radius: 5px;
    background: linear-gradient(90deg, var(--stripe-soft), var(--hover), var(--stripe-soft));
    background-size: 200% 100%;
    animation: shim 1.2s linear infinite;
  }
  .shim.short {
    width: 3.5rem;
    margin: 0;
  }
  @keyframes shim {
    to {
      background-position: -200% 0;
    }
  }
  .empty {
    color: var(--mute);
    padding: 1rem 0;
  }
  .detail {
    position: sticky;
    top: 0.75rem;
    align-self: start;
    padding-top: 0.5rem;
  }
  .back {
    display: none;
  }
  .photo {
    display: block;
    width: 100%;
    max-height: 26rem;
    object-fit: contain;
    border-radius: 0.5rem;
    margin-bottom: 1.5rem;
    background: var(--card);
    box-shadow: 0 18px 40px -22px rgb(30 40 30 / 0.45);
  }
  .fields {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.25rem 1.125rem;
    align-items: center;
    margin: 0;
    font-size: 0.875rem;
  }
  dt {
    color: var(--mute);
  }
  dd {
    margin: 0;
  }
  dd.plain {
    padding: 0.375rem 0.5rem;
  }
  dd input,
  dd select {
    width: 100%;
    font: inherit;
    font-weight: 550;
    color: var(--ink);
    padding: 0.375rem 0.5rem;
    border: 1px solid transparent;
    border-radius: 0.5rem;
    background: transparent;
  }
  dd input:hover,
  dd select:hover {
    border-color: var(--line);
  }
  dd select {
    color: var(--c);
    appearance: none;
    background: color-mix(in srgb, var(--c) 12%, transparent);
    border-radius: 999px;
    width: auto;
    padding: 0.125rem 0.75rem;
  }
  .actions {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.5rem;
    margin-top: 1.5rem;
  }
  .text {
    color: var(--accent);
    font-weight: 550;
    font-size: 0.875rem;
    padding: 0;
  }
  .text.quiet {
    color: var(--mute);
    font-weight: 500;
  }
  .dock {
    display: none;
  }
  @container (max-width: 44rem) {
    /* The page fills the screen, so the snap button rests at its foot even when the month is short. */
    .page {
      display: flex;
      flex-direction: column;
      min-height: 100cqh;
      padding: 0 1.25rem 0;
    }
    .bar {
      padding: 1rem 0 0.25rem 2.75rem;
    }
    .top {
      display: none;
    }
    /* Targets a thumb can hit. */
    .chev,
    .text {
      min-width: 2.75rem;
      min-height: 2.75rem;
    }
    .months b {
      min-width: 0;
    }
    .grid {
      display: block;
    }
    .total {
      font-size: 3.25rem;
    }
    .detail {
      display: none;
    }
    .opened .main,
    .opened .dock {
      display: none;
    }
    .opened .detail {
      display: block;
      position: static;
    }
    .back {
      display: block;
      color: var(--accent);
      font-weight: 550;
      padding: 0 0 1rem;
    }
    .dock {
      display: block;
      position: sticky;
      bottom: 0;
      margin-top: auto;
      padding: 1.5rem 0 1.25rem;
    }
    .dock .snap {
      width: 100%;
      justify-content: center;
      padding: 0.9375rem;
      font-size: 1rem;
      box-shadow: 0 10px 30px -10px rgb(0 0 0 / 0.45);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .shim {
      animation: none;
    }
  }
</style>
