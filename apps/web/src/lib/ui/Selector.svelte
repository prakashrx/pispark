<script lang="ts">
  import { flushSync, tick, type Snippet } from "svelte";
  import AnchoredPanel from "./AnchoredPanel.svelte";
  import Button from "./Button.svelte";
  import Input from "./Input.svelte";
  import Icon from "./Icon.svelte";
  export interface Option {
    value: string;
    label: string;
    disabled?: boolean;
    /** Options of one group sit together under its name, in the order given. */
    group?: string;
    /** A quiet word at the end of the option ("Default"). */
    detail?: string;
  }
  let {
    label,
    options,
    value = $bindable(""),
    native = false,
    searchable = false,
    class: className = "",
    children,
    footer,
    actions,
    display = "compact",
    disabled = false,
    readonly = false,
    loading = false,
    invalid = false,
    help,
    error,
    placeholder = "Choose an option",
    emptyText = "Nothing to choose yet",
    action = false,
    id: fieldId,
    "aria-describedby": describedby,
  }: {
    label: string;
    options: Option[];
    value?: string;
    native?: boolean;
    searchable?: boolean | "on-demand";
    class?: string;
    children?: Snippet<[string]>;
    /** Extra content under the options. */
    footer?: Snippet;
    /** Actions under the footer, alongside the on-demand search button. */
    actions?: Snippet;
    display?: "field" | "compact";
    disabled?: boolean;
    readonly?: boolean;
    loading?: boolean;
    invalid?: boolean;
    help?: string;
    error?: string;
    placeholder?: string;
    /** Shown in the popup when there are no options at all (not just no matches). */
    emptyText?: string;
    /** An action trigger ("Add …"): its name is the label alone and it never shows a chosen value. */
    action?: boolean;
    id?: string;
    "aria-describedby"?: string;
  } = $props();
  let open = $state(false);
  let searching = $state(false);
  let query = $state("");
  let active = $state(0);
  let root = $state<HTMLDivElement>();
  let list = $state<HTMLDivElement>();
  let search = $state<HTMLInputElement>();
  const canToggleSearch = $derived(searchable === "on-demand" && options.length > 0);
  const showSearch = $derived((searchable === true && options.length > 0) || (canToggleSearch && searching));
  const hasActions = $derived(!!actions || canToggleSearch);
  const hasFooter = $derived(!!footer || hasActions);
  const id = $props.id();
  let typed = "";
  let typedAt = 0;
  const description = $derived(
    [describedby, help ? `${id}-help` : undefined, error ? `${id}-error` : undefined].filter(Boolean).join(" ") || undefined,
  );
  const optionId = (option: Option | undefined) => (option ? `${id}-option-${options.indexOf(option)}` : undefined);
  const filtered = $derived(options.filter((option) => (option.label + " " + option.value).toLowerCase().includes(query.toLowerCase())));
  const selected = $derived(options.find((option) => option.value === value)?.label ?? (value ? `Unavailable: ${value}` : placeholder));
  function close(returnFocus = false) {
    open = false;
    if (returnFocus) root?.querySelector("button")?.focus();
  }
  function resetOptions() {
    query = "";
    typed = "";
    active = Math.max(
      0,
      options.findIndex((option) => option.value === value),
    );
  }
  async function show() {
    if (disabled || readonly || loading) return;
    searching = false;
    resetOptions();
    open = true;
    await tick();
    (search ?? list)?.focus({ preventScroll: true });
  }
  function toggleSearch() {
    if (searching) {
      list?.focus({ preventScroll: true });
      searching = false;
      resetOptions();
      return;
    }
    // Focus in the tap handler so mobile browsers can open the keyboard for this explicit gesture.
    flushSync(() => (searching = true));
    search?.focus({ preventScroll: true });
  }
  function choose(option: Option) {
    if (option.disabled || disabled || readonly || loading) return;
    value = option.value;
    close(true);
  }
  function keydown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      close(true);
    }
    if (event.key === "Tab" && !hasFooter) close();
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const enabled = filtered.map((option, index) => (option.disabled ? -1 : index)).filter((index) => index >= 0);
      const position = enabled.indexOf(active);
      active =
        (event.key === "Home"
          ? enabled[0]
          : event.key === "End"
            ? enabled.at(-1)
            : enabled[Math.max(0, Math.min(enabled.length - 1, position + (event.key === "ArrowDown" ? 1 : -1)))]) ?? 0;
    }
    if (!showSearch && event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      typed = Date.now() - typedAt > 700 ? event.key : typed + event.key;
      typedAt = Date.now();
      const index = filtered.findIndex((option) => !option.disabled && option.label.toLowerCase().startsWith(typed.toLowerCase()));
      if (index >= 0) active = index;
    }
    root
      ?.querySelector<HTMLElement>(`[id="${filtered[active] ? optionId(filtered[active]) : ""}"]`)
      ?.scrollIntoView?.({ block: "nearest" });
    const option = filtered[active];
    if (event.key === "Enter" && option) {
      event.preventDefault();
      choose(option);
    }
  }
</script>

<svelte:window
  onkeydown={(event) => {
    if (open && hasFooter && event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      close(true);
    }
  }}
/>
<svelte:document
  onpointerdown={(event) => {
    if (open && !root?.contains(event.target as Node)) close();
  }}
/>
{#if native}
  <select
    id={fieldId}
    aria-label={label}
    aria-invalid={invalid || !!error || undefined}
    aria-describedby={description}
    disabled={disabled || readonly || loading}
    class={`ui-selector ${className}`}
    data-display={display}
    bind:value
  >
    {#if value && !options.some((option) => option.value === value)}<option {value}>Unavailable: {value}</option>{/if}
    {#if !value}<option value="">{placeholder}</option>{/if}
    {#each options as option}<option value={option.value} disabled={option.disabled}>{option.label}</option>{/each}
  </select>
{:else}
  <div
    class="relative inline-flex min-w-0"
    class:w-full={display === "field"}
    bind:this={root}
    onfocusout={(event) => {
      if (!root?.contains(event.relatedTarget as Node)) close();
    }}
  >
    <Button
      id={fieldId}
      class={`ui-selector ${className}`}
      data-display={display}
      data-action={action || undefined}
      disabled={disabled || loading}
      unavailable={readonly ? "Read-only" : undefined}
      aria-busy={loading || undefined}
      aria-invalid={invalid || !!error || undefined}
      aria-describedby={description}
      aria-label={action ? label : `${label}: ${selected}`}
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-controls={`${id}-list`}
      onclick={() => (open ? close() : show())}
      onkeydown={(event) => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          show();
        }
      }}
    >
      {#if children}{@render children(selected)}{:else}<span class="truncate">{loading ? "Loading…" : selected}</span><Icon
          name="chevronDown"
          class="w-3.5 h-3.5 opacity-60 shrink-0"
        />{/if}
    </Button>
    {#if open}
      <AnchoredPanel data-selector-popup class="min-w-56 text-sm" title={label} onclose={() => close()}>
        {#if showSearch}
          <Input
            id={`${id}-search`}
            label={`Search ${label}`}
            bind:ref={search}
            placeholder="Search…"
            class="mb-1 w-full"
            bind:value={query}
            role="combobox"
            aria-expanded="true"
            aria-controls={`${id}-list`}
            aria-autocomplete="list"
            aria-activedescendant={filtered.length ? optionId(filtered[active]) : undefined}
            oninput={() => {
              active = 0;
            }}
            onkeydown={keydown}
          />
        {/if}
        <div
          bind:this={list}
          id={`${id}-list`}
          role="listbox"
          aria-label={label}
          tabindex={showSearch ? -1 : 0}
          aria-activedescendant={filtered.length ? optionId(filtered[active]) : undefined}
          onkeydown={keydown}
          class="max-h-56 overflow-auto outline-none"
        >
          {#each filtered as option, index}
            {#if option.group && option.group !== filtered[index - 1]?.group}<p class="selector-group" role="presentation">
                {option.group}
              </p>{/if}
            <button
              type="button"
              role="option"
              id={optionId(option)}
              aria-selected={value === option.value}
              tabindex="-1"
              disabled={option.disabled}
              class="block w-full rounded-lg px-2.5 py-2 text-left [overflow-wrap:anywhere] hover:bg-[var(--row-active)] aria-selected:font-medium aria-selected:text-[var(--interactive-text)] disabled:opacity-50"
              class:bg-[var(--row-active)]={index === active}
              onclick={() => choose(option)}
            >
              {#if option.detail}<span class="flex items-baseline gap-2">
                  <span class="flex-1 min-w-0">{option.label}</span><span class="selector-detail">{option.detail}</span>
                </span>{:else}{option.label}{/if}
            </button>
          {:else}<p class="px-2.5 py-2 text-muted-foreground" role="status">
              {loading ? "Loading…" : error ? "Options unavailable" : options.length ? "No matches" : emptyText}
            </p>{/each}
        </div>
        {#if hasFooter}
          <div class="border-t border-[var(--border)] mt-1.5">
            {#if footer}<div class="px-2.5 pt-2.5" class:pb-2.5={!hasActions}>{@render footer()}</div>{/if}
            {#if hasActions}
              <div class="selector-actions">
                {@render actions?.()}
                {#if canToggleSearch}
                  <Button
                    size="icon"
                    class="selector-search"
                    aria-label={searching ? "Hide search" : `Search ${label}`}
                    aria-controls={showSearch ? `${id}-search` : undefined}
                    aria-expanded={showSearch}
                    title={searching ? "Hide search" : "Search"}
                    onclick={toggleSearch}
                  >
                    <Icon name={searching ? "close" : "search"} class="size-4" />
                  </Button>
                {/if}
              </div>
            {/if}
          </div>
        {/if}
      </AnchoredPanel>
    {/if}
  </div>
{/if}

{#if help}<p id={`${id}-help`} class="mt-1 text-xs text-neutral-500">
    {help}
  </p>{/if}
{#if error}<p id={`${id}-error`} role="alert" class="mt-1 text-xs text-[var(--danger-foreground)]">
    {error}
  </p>{/if}

<style>
  .selector-actions {
    display: flex;
    min-height: 2rem;
    padding-left: 0.625rem;
  }
  :global(.ui-button.selector-search) {
    margin-left: auto;
    color: var(--muted-foreground);
  }
  @media (pointer: coarse) {
    .selector-actions {
      min-height: 2.75rem;
    }
    :global(.ui-button.selector-search) {
      width: 2.75rem;
      height: 2.75rem;
    }
  }
  .selector-group {
    padding: 0.5rem 0.625rem 0.125rem;
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--muted-foreground);
  }
  .selector-detail {
    flex: none;
    font-size: var(--text-xs);
    font-weight: 400;
    color: var(--muted-foreground);
  }
  :global(.ui-selector[data-display="field"]) {
    width: 100%;
    justify-content: space-between;
    border: 1px solid var(--input);
    border-radius: var(--radius);
    padding: 0.5rem 0.75rem;
    background: var(--background);
    font-size: 0.875rem;
    color: var(--foreground);
  }
  /* A value in a row (design language: "Model  GPT-5.6 ⌄"): read as a value, not a button, until pointed at. */
  :global(.ui-selector[data-display="compact"]:not([data-action])) {
    border-color: transparent;
    background: transparent;
    box-shadow: none;
    padding-inline: 0.5rem;
    /* A place that shows values more quietly (the composer's choices) sets these. */
    font-weight: var(--selector-weight, 600);
  }
  :global(.ui-selector[data-display="compact"]:not([data-action]):hover:not(:disabled)) {
    background: var(--selector-hover, var(--accent));
  }
  :global(.ui-selector[aria-invalid="true"]) {
    border-color: var(--danger);
  }
</style>
