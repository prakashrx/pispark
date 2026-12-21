<script lang="ts">
  /**
   * The one way to choose a working folder: a path on the computer running PiSpark, completed
   * folder by folder as it is typed, in that computer's own style. Empty, it offers the folders
   * chosen before, and home. Whether the folder is there is said as it is typed, so a session never
   * fails after Send for a wrong path. New session and the agent page use it.
   */
  import { tick } from "svelte";
  import type { FolderListing } from "../../../../server/src/contract/protocol";
  import AnchoredPanel from "../../lib/ui/AnchoredPanel.svelte";
  import Button from "../../lib/ui/Button.svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import Input from "../../lib/ui/Input.svelte";
  import InputFrame from "../../lib/ui/InputFrame.svelte";
  import { useSessions } from "./session-client.svelte";
  import { folderName } from "./session-presentation";
  import { completions, foldsCase, hostPath, joinPath, splitPath, trimSeparator } from "./path-completion";

  let {
    value = $bindable(""),
    locked,
    none,
    label = "Working folder",
  }: {
    value?: string;
    /** Why the folder is not a choice here: it is shown, with this reason. */
    locked?: string;
    /** What "no folder" is called, where that is a choice (an agent that works where it is started). */
    none?: string;
    label?: string;
  } = $props();
  const sessions = useSessions();
  const id = $props.id();
  const separator = $derived(sessions.catalog.separator || "/");
  let open = $state(false);
  let typed = $state("");
  let active = $state(0);
  let root = $state<HTMLDivElement>();
  let input = $state<HTMLInputElement>();
  /** Listings by folder, kept while the panel is open. */
  let listings = $state<Record<string, FolderListing | "loading" | "failed">>({});

  const browsing = $derived(typed.trim() !== "" && typed !== value);
  const parts = $derived(splitPath(typed, separator));
  const listing = $derived(parts.dir ? listings[parts.dir] : undefined);
  const known = $derived(typeof listing === "object" ? listing : undefined);
  const recent = $derived([...new Set([...sessions.catalog.recentFolders, sessions.catalog.home].filter(Boolean))]);
  const matches = $derived(
    browsing && known?.exists
      ? completions(known.folders, parts.rest, separator).filter((name) => !same(name, parts.rest) || parts.rest === "")
      : [],
  );
  /** The path typed, asked for itself: whether it is a folder, and how the host writes it. */
  const whole = $derived(parts.dir && parts.rest ? hostPath(typed.trim(), separator) : parts.dir);
  const wholeListing = $derived(whole ? listings[whole] : undefined);
  const found = $derived(typeof wholeListing === "object" && wholeListing.exists);
  const full = $derived(typeof wholeListing === "object" && wholeListing.exists ? trimSeparator(wholeListing.path, separator) : "");
  type Row = { path: string; label: string; into: boolean };
  const rows: Row[] = $derived(
    browsing
      ? matches.map((name) => ({ path: joinPath(parts.dir!, name), label: name, into: true }))
      : [...(none ? [{ path: "", label: none, into: false }] : []), ...recent.map((path) => ({ path, label: path, into: false }))],
  );
  const status = $derived(
    !browsing
      ? "Folders on the computer running PiSpark"
      : !parts.dir
        ? separator === "\\"
          ? "A full path, starting with a drive like D:\\, or ~ for home"
          : "A full path, starting with /, or ~ for home"
        : listing === "loading" || listing === undefined
          ? "Looking…"
          : listing === "failed"
            ? "Couldn’t look in that folder"
            : found
              ? "found"
              : wholeListing === undefined || wholeListing === "loading"
                ? "Looking…"
                : known?.exists && matches.length
                  ? "Tab completes · ↑↓ to choose"
                  : "! No folder at this path",
  );
  function same(a: string, b: string) {
    return foldsCase(separator) ? a.toLowerCase() === b.toLowerCase() : a === b;
  }
  $effect(() => {
    for (const path of [parts.dir, whole]) {
      if (!open || !path || listings[path]) continue;
      listings[path] = "loading";
      sessions
        .folder(path)
        .then((answer) => (listings[path] = answer))
        .catch(() => (listings[path] = "failed"));
    }
  });
  /** Enter pressed while the typed path was still being looked up: used once the answer says it is a folder. */
  let entered = $state(false);
  $effect(() => {
    void typed;
    active = 0;
    entered = false;
  });
  $effect(() => {
    if (!entered || typeof wholeListing !== "object") return;
    entered = false;
    if (found) use(full || hostPath(typed, separator));
  });
  // Arrows move the highlight and the list follows it, so the chosen row is always in view.
  $effect(() => {
    if (open && rows.length) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: "nearest" });
  });
  /** Low on the screen, the panel opens upward so it stays on it (not on a phone, where it is a sheet). */
  let up = $state(false);
  async function show() {
    if (locked) return;
    pointer = "";
    up = (root?.getBoundingClientRect().bottom ?? 0) > window.innerHeight - 360;
    typed = value;
    listings = {};
    open = true;
    await tick();
    input?.focus();
    input?.select();
  }
  function close(returnFocus = false) {
    open = false;
    if (returnFocus) root?.querySelector<HTMLElement>("button")?.focus();
  }
  // The pointer takes the highlight only when it really moves: a browser sends a move when the list
  // scrolls under a still pointer, which would pull the highlight away from the arrow keys.
  let pointer = "";
  function hover(event: PointerEvent, index: number) {
    const at = `${event.screenX},${event.screenY}`;
    const moved = pointer !== "" && at !== pointer;
    pointer = at;
    if (moved) active = index;
  }
  function into(path: string) {
    typed = path + separator;
    input?.focus();
  }
  function use(path: string) {
    value = path === "" ? "" : trimSeparator(path, separator);
    close(true);
  }
  function keydown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      close(true);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (rows.length) active = (active + (event.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length;
    } else if (event.key === "Tab" && browsing && rows[active] && !event.shiftKey) {
      event.preventDefault();
      into(rows[active]!.path);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (found) use(full || hostPath(typed, separator));
      else if (browsing && whole && (wholeListing === undefined || wholeListing === "loading")) entered = true;
      else if (rows[active]) (rows[active]!.into ? into : use)(rows[active]!.path);
    }
  }
</script>

<svelte:document
  onpointerdown={(event) => {
    if (open && !root?.contains(event.target as Node)) close();
  }}
/>

{#snippet chip(path: string)}
  <Icon name="folder" class="w-4 h-4 shrink-0" />
  <span class="max-w-36 truncate" title={path || none}>{path ? folderName(path) : none}</span>
  <Icon name={locked ? "lock" : "chevronDown"} class="w-3.5 h-3.5 opacity-60 shrink-0" />
{/snippet}

<div class="relative inline-flex min-w-0" bind:this={root}>
  {#if locked}
    <Button class="folder-locked" unavailable={locked} aria-label={`${label}: ${value}. ${locked}`}>{@render chip(value)}</Button>
  {:else}
    <Button
      class="folder-trigger"
      aria-label={`${label}: ${value || none || "none"}`}
      aria-haspopup="dialog"
      aria-expanded={open}
      onclick={() => (open ? close() : show())}
    >
      {@render chip(value)}
    </Button>
  {/if}
  {#if open}
    <AnchoredPanel data-selector-popup class={up ? "folder-panel up" : "folder-panel"} title={label} onclose={() => close(true)}>
      <InputFrame invalid={status.startsWith("!")}>
        {#snippet leading()}<Icon name="folder" class="w-4 h-4" />{/snippet}
        <Input
          bind:ref={input}
          bind:value={typed}
          appearance="bare"
          monospace
          onkeydown={keydown}
          role="combobox"
          label="Folder path"
          aria-expanded={rows.length > 0}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={rows[active] ? `${id}-${active}` : undefined}
          aria-describedby={`${id}-status`}
          spellcheck="false"
          autocomplete="off"
          autocapitalize="off"
          placeholder={separator === "\\" ? "D:\\projects or ~\\notes" : "/srv/app or ~/notes"}
        />
        {#snippet trailing()}{#if typed}<button
              type="button"
              class="clear"
              aria-label="Clear"
              onclick={() => ((typed = ""), input?.focus())}
            >
              <Icon name="close" class="w-3.5 h-3.5" />
            </button>{/if}{/snippet}
      </InputFrame>
      <p id={`${id}-status`} class="status" role="status">
        {#if status === "found"}<span class="ok" aria-hidden="true">✓</span>
          <span class="truncate">{full}</span> ·
          <button type="button" class="use" onclick={() => use(full)}>Use it</button>
          <span class="hint">or Enter</span>
        {:else}{status}{/if}
      </p>
      {#if !browsing && rows.length}<p class="group">Recent</p>{/if}
      <div id={`${id}-list`} role="listbox" aria-label={browsing ? "Matching folders" : "Recent folders"} class="list">
        {#each rows as row, index (row.path)}
          <button
            type="button"
            role="option"
            id={`${id}-${index}`}
            tabindex="-1"
            aria-selected={index === active}
            class="row"
            class:active={index === active}
            onpointermove={(event) => hover(event, index)}
            onclick={() => (row.into ? into(row.path) : use(row.path))}
          >
            <Icon name="folder" class="w-3.5 h-3.5 shrink-0 opacity-60" />
            <span class="path" title={row.path}>{row.label}</span>
            {#if !row.into && row.path === value}<Icon name="check" class="w-4 h-4" />{:else if row.into}<Icon
                name="chevronRight"
                class="w-3.5 h-3.5 opacity-50"
              />{/if}
          </button>
        {/each}
      </div>
    </AnchoredPanel>
  {/if}
</div>

<style>
  /* A locked folder is a value to read, not an action that is unavailable: the lock says the rest. */
  :global(.ui-button.folder-locked) {
    opacity: 1;
    cursor: default;
  }
  :global(.folder-panel) {
    width: min(26rem, 90vw) !important;
    max-width: none !important;
    padding: 0.5rem !important;
  }
  .clear {
    display: grid;
    place-items: center;
    width: 1.75rem;
    height: 1.75rem;
    border-radius: var(--radius-full);
    color: var(--muted-foreground);
  }
  .clear:hover {
    background: var(--muted);
  }
  .status {
    display: flex;
    align-items: baseline;
    gap: 0.25rem;
    min-width: 0;
    padding: 0.375rem 0.25rem 0.25rem;
    font-size: var(--text-xs);
    color: var(--muted-foreground);
    white-space: nowrap;
  }
  .ok {
    color: var(--success-foreground, #16a34a);
  }
  .use {
    color: var(--interactive-text);
    font-weight: 500;
  }
  .use:hover {
    text-decoration: underline;
  }
  .group {
    padding: 0.375rem 0.5rem 0.125rem;
    font-size: var(--text-xs);
    font-weight: 500;
    color: var(--muted-foreground);
  }
  .list {
    display: flex;
    flex-direction: column;
    max-height: 16rem;
    overflow-y: auto;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    width: 100%;
    min-height: 2.25rem;
    padding: 0 0.5rem;
    border-radius: var(--radius-sm);
    text-align: left;
  }
  .row.active {
    background: var(--row-active);
  }
  .path {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
  }
  @media (min-width: 600px) {
    :global(.folder-panel.up) {
      top: auto !important;
      bottom: 100%;
      margin: 0 0 0.25rem !important;
    }
  }
  @media (max-width: 599.98px) {
    :global(.folder-panel) {
      width: auto !important;
    }
    .row {
      min-height: 2.75rem;
    }
    .list {
      max-height: 50dvh;
    }
  }
</style>
