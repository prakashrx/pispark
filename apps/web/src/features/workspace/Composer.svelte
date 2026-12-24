<script lang="ts">
  import { sameModel } from "../settings/provider-client.svelte";
  import type { ModelChoice } from "../../../../server/src/contract/provider-protocol";
  import type { ThinkingLevel } from "../../../../server/src/contract/agent-protocol";
  import ModelPicker from "./ModelPicker.svelte";
  import ContributionPoint from "./ContributionPoint.svelte";
  import FolderField from "./FolderField.svelte";
  import type { FolderListing } from "../../../../server/src/contract/protocol";
  import { completions, folderPart, hostPath, isAbsolutePath } from "./path-completion";
  import Button from "../../lib/ui/Button.svelte";
  import RichInput from "../../lib/ui/RichInput.svelte";
  import { Attachments, BLOCKED } from "./attachments.svelte";
  import Selector from "../../lib/ui/Selector.svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import Menu from "../../lib/ui/Menu.svelte";
  import { watchCompact } from "../../lib/ui/AnchoredPanel.svelte";
  import type { Session } from "./session.svelte";
  import { useSession, useSessions } from "./session-client.svelte";
  import { OWN_COMMANDS, ownCommand } from "./own-commands";
  import { attention } from "../../shell/attention.svelte";
  import { APP_BUILDER } from "../apps/app-builder";
  const sessions = useSessions();
  // The reply box belongs to a session; a new session's box has none yet.
  const session: Session | undefined = useSession();
  let { mode = "ask" }: { mode?: "ask" | "reply" } = $props();
  // A new session's draft has no session yet, so its files wait in the browser; a session's
  // draft uploads at once. Both drafts outlive the screen they were typed on.
  const attachments = $derived(mode === "ask" ? sessions.askAttachments : session?.attachments);
  const text = $derived(mode === "ask" ? sessions.askDraft : (session?.draft ?? ""));
  let input: RichInput | undefined = $state();
  let picker: HTMLInputElement | undefined = $state();
  /** Opens the device's picker: any files, only images, or straight to the camera. */
  function openPicker(kind: "files" | "photos" | "camera") {
    if (!picker) return;
    picker.accept = kind === "files" ? "" : "image/*";
    picker.multiple = kind !== "camera";
    if (kind === "camera") picker.setAttribute("capture", "environment");
    else picker.removeAttribute("capture");
    picker.click();
  }
  // On a phone + offers the camera and photos too; elsewhere it opens the file picker.
  let phone = $state(false);
  $effect(() => watchCompact((compact) => (phone = compact)));
  const addItems = [
    { id: "camera", label: "Take photo", icon: "camera" as const, onselect: () => openPicker("camera") },
    { id: "photos", label: "Photos", icon: "image" as const, onselect: () => openPicker("photos") },
    { id: "files", label: "Files", icon: "file" as const, onselect: () => openPicker("files") },
  ];
  // While this box shows the session, what is put into its reply goes in at the cursor.
  $effect(() => {
    if (mode === "reply" && session && input) return session.showIn(input);
  });
  // A project agent works in its own folder; Ask's choice waits for the next other agent.
  const bound = $derived(sessions.agents.items.find((p) => p.id === sessions.agents.selected)?.folder);
  const agentOptions = $derived([
    ...(sessions.agents.selected && !sessions.agents.items.some((p) => p.id === sessions.agents.selected)
      ? [
          {
            value: sessions.agents.selected,
            label: "Unavailable agent",
            disabled: true,
          },
        ]
      : []),
    // An app is opened, not talked to; App Builder builds one from Apps, in the app's own folder.
    ...sessions.agents.items.filter((p) => p.valid && !p.home && p.id !== APP_BUILDER).map((p) => ({ value: p.id, label: p.name })),
  ]);
  // The model a new session runs: picked here, or the agent's own, or the default. One that can't be
  // used is said before Send, never swapped for another.
  const providers = $derived(sessions.providers);
  const agent = $derived(sessions.agents.items.find((p) => p.id === sessions.agents.selected));
  const agentModel = $derived.by(() => {
    const slash = agent?.model?.indexOf("/") ?? -1;
    return agent?.model && slash > 0 ? { provider: agent.model.slice(0, slash), id: agent.model.slice(slash + 1) } : undefined;
  });
  const follow = $derived(
    agentModel
      ? { label: "Agent's model", model: agentModel, broken: !providers.loading && !providers.pickable(agentModel).available }
      : {
          label: "Default",
          model: providers.catalog.defaultModel ?? undefined,
          broken: !providers.loading && !!providers.defaultPick && !providers.defaultPick.available,
        },
  );
  const runs = $derived(sessions.askModel ? (JSON.parse(sessions.askModel) as ModelChoice) : follow.model);
  const levels = $derived(runs ? providers.pickable(runs).levels : []);
  /** The level shown: picked here, the agent's, the one kept with the model, else off. */
  const thinking = $derived.by((): ThinkingLevel => {
    const own = runs ? providers.yours.find((m) => sameModel(m, runs))?.thinking : undefined;
    const level = sessions.askThinking || agent?.thinking || own || "off";
    return levels.includes(level) ? level : levels.includes("off") ? "off" : (levels[0] ?? "off");
  });
  // Another model starts from its own level again.
  let lastModel = sessions.askModel;
  $effect(() => {
    if (sessions.askModel !== lastModel) {
      lastModel = sessions.askModel;
      sessions.askThinking = "";
    }
  });
  $effect(() => {
    if (!sessions.askFolder) sessions.askFolder = sessions.catalog.folder;
  });
  const unavailable = $derived(
    mode === "reply" && session?.doc?.compacting
      ? "Context is being compacted."
      : sessions.busy
        ? "Please wait…"
        : attachments?.blocked && (mode === "reply" || attachments.blocked !== "uploading")
          ? BLOCKED[attachments.blocked]
          : mode === "ask"
            ? !bound && !sessions.askFolder
              ? "Choose a working folder."
              : sessions.agents.selected &&
                  !sessions.agents.items.some((p) => p.id === sessions.agents.selected && p.valid) &&
                  sessions.agents.items.length
                ? "This agent isn’t available. Choose another."
                : !sessions.askModel && !follow.model && !providers.loading
                  ? "Choose your models in Settings › Providers & models."
                  : !sessions.askModel && follow.broken
                    ? `${providers.pickable(follow.model!).name} isn’t available. Choose another model, or sign in again in Settings.`
                    : undefined
            : !["idle", "error"].includes(session?.doc?.status ?? "")
              ? "Open a session that is ready for a message."
              : session.connection !== "Live"
                ? "Waiting for the session to reconnect."
                : undefined,
  );
  // The turn the session is in, when one is: the button stops or cancels it instead of sending.
  const doc = $derived(mode === "reply" ? session?.doc : undefined);
  const turn = $derived(
    doc && ["running", "cancelling"].includes(doc.status) ? "running" : doc?.status === "queued" ? "queued" : undefined,
  );
  // `/` suggestions (R-09): while a reply is only "/" and a name, the session's prompts and commands
  // that match; arrows move, Enter or Tab picks (the name goes in the box), Escape closes.
  const listId = $props.id();
  let active = $state(0);
  let dismissed = $state("");
  const typed = $derived(mode === "reply" && /^\/[\w:.-]*$/.test(text) ? text.slice(1).toLowerCase() : undefined);
  const suggestions = $derived(
    typed === undefined || dismissed === text
      ? []
      : [
          ...OWN_COMMANDS.map((c) => ({ ...c, kind: "own" as const })),
          ...(session?.doc?.prompts ?? []).map((p) => ({ ...p, kind: "prompt" as const })),
          ...(session?.doc?.commands ?? []).map((c) => ({ ...c, kind: "command" as const })),
        ]
          // PiSpark's own win over a prompt or command of the same name.
          .filter(({ name, kind }) => kind === "own" || !OWN_COMMANDS.some((own) => own.name === name))
          .filter(({ name }) => name.toLowerCase().includes(typed))
          .sort((a, b) => Number(!a.name.toLowerCase().startsWith(typed)) - Number(!b.name.toLowerCase().startsWith(typed)))
          .slice(0, 8),
  );
  // `@` (F-03): files and folders in the session's folder, completed as they are typed, in the same
  // list. A folder goes on completing; a file ends with a space. Esc closes the list for that word.
  let word = $state<string>();
  const readWord = () => queueMicrotask(() => (word = input?.wordBeforeCaret()));
  const base = $derived(mode === "ask" ? (bound ?? sessions.askFolder) : session?.doc?.folder);
  // A path relative to the session's folder (`./`, `../` too), or one of its own (a drive, `/`, `~`).
  const separator = $derived(sessions.catalog.separator || "/");
  const atTyped = $derived(word?.startsWith("@") && dismissed !== `@${text}` ? word.slice(1) : undefined);
  const absolute = $derived(atTyped !== undefined && isAbsolutePath(atTyped, separator));
  const atDir = $derived(atTyped === undefined || (!absolute && !base) ? undefined : folderPart(atTyped, separator));
  const listingPath = $derived(
    atDir === undefined
      ? undefined
      : absolute
        ? hostPath(atDir || atTyped!, separator)
        : (base!.endsWith(separator) ? base! : base + separator) + hostPath(atDir, separator),
  );
  /** A folder goes on with the separator the person is typing, else the host's for a path of its own, else `/`. */
  const folderEnd = $derived(atDir?.match(/[\\/]$/)?.[0] ?? (absolute ? separator : "/"));
  let listings = $state<Record<string, FolderListing | "loading" | "failed">>({});
  $effect(() => {
    const path = listingPath;
    if (!path || listings[path]) return;
    listings[path] = "loading";
    sessions
      .folder(path, true)
      .then((answer) => (listings[path] = answer))
      .catch(() => (listings[path] = "failed"));
  });
  /** Never offered unless typed for: what tools keep out of the way. */
  const QUIET = new Set([".git", "node_modules"]);
  const paths = $derived.by(() => {
    const listing = listingPath ? listings[listingPath] : undefined;
    if (atTyped === undefined || atDir === undefined || typeof listing !== "object" || !listing.exists) return [];
    const rest = atTyped.slice(atDir.length);
    const keep = (name: string) => rest.length > 0 || !QUIET.has(name);
    return [
      ...completions(listing.folders, rest, separator)
        .filter(keep)
        .map((name) => ({ name: `${name}${folderEnd}`, folder: true })),
      ...completions(listing.files ?? [], rest, separator).map((name) => ({ name, folder: false })),
    ]
      .slice(0, 50)
      .map((entry) => ({ ...entry, path: atDir + entry.name }));
  });
  function pickPath(path: string, folder: boolean) {
    if (atTyped === undefined) return;
    input?.replaceBeforeCaret(atTyped.length, path + (folder ? "" : " "));
    readWord();
  }
  $effect(() => {
    void typed;
    void atTyped;
    active = 0;
  });
  // Arrows move the highlight and the list follows it, so the chosen row is always in view.
  $effect(() => {
    if (paths.length || suggestions.length) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  });
  function pick(name: string) {
    session?.setDraft(`/${name} `);
    input?.focus();
  }
  function suggest(event: KeyboardEvent): boolean {
    if (paths.length) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        active = (active + (event.key === "ArrowDown" ? 1 : paths.length - 1)) % paths.length;
        return true;
      }
      if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
        pickPath(paths[active]!.path, paths[active]!.folder);
        return true;
      }
      if (event.key === "Escape") {
        dismissed = `@${text}`;
        return true;
      }
    }
    if (!suggestions.length) return false;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      active = (active + (event.key === "ArrowDown" ? 1 : suggestions.length - 1)) % suggestions.length;
      return true;
    }
    if ((event.key === "Enter" && !event.shiftKey) || event.key === "Tab") {
      // A name typed out in full goes as it is with Enter.
      if (event.key === "Enter" && suggestions.some((s) => s.name.toLowerCase() === typed)) return false;
      pick(suggestions[active]!.name);
      return true;
    }
    if (event.key === "Escape") {
      dismissed = text;
      return true;
    }
    return false;
  }
  // Editing one of your messages: the reply box takes it, and Escape puts back what was there.
  const editing = $derived(mode === "reply" ? session?.editing?.entryId : undefined);
  $effect(() => {
    if (editing) input?.focus();
  });
  function key(event: KeyboardEvent): boolean {
    if (suggest(event)) return true;
    if (event.key === "Escape" && editing) {
      session?.cancelEdit();
      return true;
    }
    return false;
  }
  async function send() {
    if (unavailable) return;
    if (mode === "ask")
      await sessions.ask(
        sessions.askDraft,
        bound ? undefined : sessions.askFolder,
        sessions.askModel ? (JSON.parse(sessions.askModel) as ModelChoice) : undefined,
        sessions.agents.selected || undefined,
        sessions.askThinking || undefined,
      );
    else if (session) {
      const own = ownCommand(text);
      if (!own) return void (await session.send());
      // PiSpark's own: it acts on the session, and the draft is done with once it is accepted.
      session.setDraft("");
      if (own.name === "clear") return void (await sessions.clear(session.id));
      // The outcome is said in passing, as Details says it: "nothing to summarize" is not a failure of the session.
      try {
        await session.compact({ focus: own.focus });
        attention.say("Context compacted.");
      } catch (error) {
        attention.say((error as Error).message);
      }
    }
  }
</script>

<div class="composer-wrap">
  <form
    class="composer"
    class:composer-reply={mode === "reply"}
    data-empty={!text.trim() || undefined}
    aria-label={mode === "ask" ? "New session" : "Reply to session"}
    onpointerdown={(event) => {
      // A tap on any button in the row (Send, attach, an extension's) keeps the text focused: the keyboard stays
      // up and the dock stays still, so the tap lands where it was aimed.
      if (event.pointerType === "touch" && event.target instanceof Element && event.target.closest(".composer-row button"))
        event.preventDefault();
    }}
    onsubmit={(event) => {
      event.preventDefault();
      void send();
    }}
  >
    {#if editing}<div class="editing" role="status">
        <Icon name="pencil" class="h-3.5 w-3.5" /><span class="editing-text">
          Editing your message. It goes again from just before it; what followed stays as another version.
        </span>
        <button type="button" class="editing-cancel" onclick={() => session?.cancelEdit()}>Cancel</button>
      </div>{/if}
    {#if attachments}<RichInput
        bind:this={input}
        class="composer-text"
        label={mode === "ask" ? "Ask anything" : "Reply to session"}
        value={attachments.pieces(text)}
        tokens={attachments.tokens}
        onchange={(pieces) => {
          const next = Attachments.draft(pieces);
          if (mode === "ask") sessions.editAskDraft(next);
          else session?.setDraft(next);
          readWord();
        }}
        onfiles={(files) => attachments.add(files, mode === "reply" ? session?.id : undefined)}
        onremove={(id) => attachments.remove(id)}
        onsubmit={() => void send()}
        onkey={key}
        attributes={suggestions.length || paths.length
          ? { "aria-controls": listId, "aria-expanded": true, "aria-activedescendant": `${listId}-${active}`, "aria-autocomplete": "list" }
          : { "aria-expanded": mode === "reply" ? false : undefined }}
        placeholder={mode === "reply" ? "Reply…" : "Ask anything…"}
      />{/if}
    {#if paths.length}<ul class="slash" id={listId} role="listbox" aria-label="Files and folders">
        {#each paths as entry, index (entry.path)}<li
            id={`${listId}-${index}`}
            role="option"
            aria-selected={index === active}
            class:active={index === active}
            class="path-option"
            onpointerdown={(event) => {
              event.preventDefault();
              pickPath(entry.path, entry.folder);
            }}
          >
            <Icon name={entry.folder ? "folder" : "file"} class="h-3.5 w-3.5 shrink-0 opacity-60" />
            <span class="slash-name">{entry.name}</span>
            {#if atDir}<span class="path-dir">{atDir}</span>{/if}
          </li>{/each}
      </ul>{:else if suggestions.length}<ul class="slash" id={listId} role="listbox" aria-label="Prompts and commands">
        {#each suggestions as suggestion, index (suggestion.kind + suggestion.name)}<li
            id={`${listId}-${index}`}
            role="option"
            aria-selected={index === active}
            class:active={index === active}
            onpointerdown={(event) => {
              event.preventDefault();
              pick(suggestion.name);
            }}
          >
            <span class="slash-name">/{suggestion.name}</span>
            {#if suggestion.description}<span class="slash-description">{suggestion.description}</span>{/if}
          </li>{/each}
      </ul>{/if}
    <div class="composer-row">
      <input
        bind:this={picker}
        type="file"
        multiple
        hidden
        onchange={() => {
          input?.insertFiles([...(picker?.files ?? [])]);
          if (picker) picker.value = "";
        }}
      />
      {#if phone}<span class="attach-menu">
          <Menu label="Add to message" items={addItems}>
            {#snippet trigger()}<Icon name="plus" class="w-[18px] h-[18px]" />{/snippet}
          </Menu>
        </span>{:else}<Button
          variant="ghost"
          aria-label="Attach files"
          title="Attach files"
          class="attach-btn"
          onclick={() => openPicker("files")}
        >
          <Icon name="plus" class="w-[18px] h-[18px]" />
        </Button>{/if}
      {#if mode === "reply"}<ContributionPoint point="session.input.actions" />{/if}
      <span class="flex-1"></span>
      <!-- One button: Send, Stop while a reply runs, Cancel while the message waits its turn. -->
      {#if turn}<Button
          aria-label={turn === "running" ? "Stop response" : "Cancel queued message"}
          title={turn === "running" ? "Stop" : "Cancel"}
          unavailable={doc?.status === "cancelling" ? "Stopping…" : undefined}
          class="send-btn stop"
          onclick={() => session?.stop()}
        >
          <Icon name="stop" class="w-[18px] h-[18px]" />
        </Button>{:else}<Button
          aria-label={mode === "reply" ? "Send message" : "Start session"}
          type="submit"
          {unavailable}
          class="send-btn"
        >
          <Icon name="arrowUp" class="w-[18px] h-[18px]" />
        </Button>{/if}
    </div>
  </form>
  {#if mode === "ask"}
    <!-- The choices sit where a session's status line later shows them: editable before the start. -->
    <div class="composer-choices" role="group" aria-label="Session choices">
      {#if bound}<FolderField value={bound} locked="Set by the agent" />{:else}<FolderField bind:value={sessions.askFolder} />{/if}
      <Selector label="Agent" options={agentOptions} bind:value={sessions.agents.selected}>
        {#snippet children(value)}<Icon name="person" class="w-3.5 h-3.5" /><span class="max-w-28 truncate">{value || "Default"}</span><Icon
            name="chevronDown"
            class="w-3 h-3 opacity-60"
          />{/snippet}
        {#snippet footer()}
          <a
            class="text-sm font-medium text-[var(--interactive-text)] hover:underline"
            href="#/agents"
            onclick={() => sessions.agents.collection()}
          >
            Manage agents
          </a>
          {#if sessions.agents.error}<p role="alert" class="text-xs text-[var(--danger-foreground)] mt-2">{sessions.agents.error}</p>{/if}
        {/snippet}
      </Selector>
      <ModelPicker
        bind:value={sessions.askModel}
        {follow}
        {thinking}
        onthinking={(level) => (sessions.askThinking = level)}
        disabled={providers.noModel && !sessions.askModel}
      />
    </div>
  {/if}
</div>

<style>
  /* `/` suggestions: above the box, inside its frame. */
  .slash {
    position: absolute;
    left: 0;
    right: 0;
    bottom: calc(100% + 0.375rem);
    z-index: 20;
    max-height: 16rem;
    overflow-y: auto;
    padding: 0.25rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface-raised, var(--background));
    box-shadow: var(--shadow-popover);
  }
  .slash li {
    display: flex;
    flex-direction: column;
    padding: 0.375rem 0.5rem;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .slash li.active {
    background: var(--row-active);
  }
  .slash-name {
    font-family: var(--font-mono);
    font-size: var(--text-sm);
  }
  .slash li.path-option {
    flex-direction: row;
    align-items: center;
    gap: 0.5rem;
  }
  .path-dir {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-align: right;
    font-family: var(--font-mono);
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  @media (max-width: 599.98px) {
    .slash li.path-option {
      min-height: 2.75rem;
    }
  }
  .slash-description {
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .composer {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    padding: 0.625rem 0.5rem 0.5rem 0.875rem;
    background: var(--surface-raised);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-composer);
  }
  /* The same focus as every text box (lib/ui/fields.css), over the box's own shadow. */
  .composer:focus-within {
    border-color: var(--field-focus);
    box-shadow: var(--field-halo), var(--shadow-composer);
  }
  /* The text grows with its lines, up to a few, then scrolls. */
  .composer :global(.composer-text) {
    max-height: 40dvh;
    overflow-y: auto;
    padding: 0.125rem 0.375rem 0.125rem 0;
    font-size: var(--text-base);
    line-height: 1.5rem;
    color: var(--foreground);
  }
  .composer :global(.ui-input::placeholder) {
    color: var(--subtle-foreground);
    opacity: 1;
  }
  .editing {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin-bottom: 0.375rem;
    font-size: var(--text-xs);
    color: var(--muted-foreground);
  }
  .editing-text {
    flex: 1;
    min-width: 0;
  }
  .editing-cancel {
    padding: 0.125rem 0.5rem;
    border-radius: var(--radius-sm);
    color: var(--interactive-text);
    font-weight: 500;
  }
  .editing-cancel:hover,
  .editing-cancel:focus-visible {
    background: var(--accent);
  }
  .composer-row {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    margin-left: -0.375rem;
  }
  .composer :global(.attach-btn),
  .attach-menu :global(.ui-button) {
    width: 2.25rem;
    height: 2.25rem;
    padding: 0;
    border-radius: var(--radius-full);
    color: var(--muted-foreground);
  }
  .composer :global(.send-btn) {
    width: 2.25rem;
    height: 2.25rem;
    padding: 0;
    border: none;
    border-radius: var(--radius-full);
    background: var(--interactive);
    color: var(--interactive-foreground);
    transition:
      background 0.12s,
      transform 0.12s;
  }
  .composer :global(.send-btn:hover:not([aria-disabled="true"])) {
    background: var(--interactive-hover);
  }
  .composer :global(.send-btn:active:not([aria-disabled="true"])) {
    transform: scale(0.94);
  }
  /* Not ready yet: one quiet look for both composers; the reason is its tooltip and name. */
  .composer :global(.send-btn[aria-disabled="true"]) {
    background: var(--chip);
    color: var(--subtle-foreground);
    opacity: 1;
  }
  /* Nothing typed yet: Send stays quiet until there is something to send. */
  .composer[data-empty] :global(.send-btn:not([aria-disabled="true"])) {
    background: var(--chip);
    color: var(--muted-foreground);
  }
  /* Stop is always ready while a reply runs, whatever is typed. */
  .composer :global(.send-btn.stop:not([aria-disabled="true"])),
  .composer[data-empty] :global(.send-btn.stop:not([aria-disabled="true"])) {
    background: var(--interactive);
    color: var(--interactive-foreground);
  }
  .composer-choices {
    --selector-weight: 500;
    --selector-hover: var(--muted);
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem;
    padding: 0.375rem 0.125rem 0;
  }
  /* Quiet until pointed at: the choices are read more often than changed. Only the triggers, not the buttons inside their popups. */
  .composer-choices > :global(* > .ui-button) {
    gap: 0.3rem;
    height: 2rem;
    max-width: 100%;
    padding: 0 0.5rem;
    border: 0;
    border-radius: var(--radius-full);
    background: transparent;
    color: var(--muted-foreground);
    font-size: var(--text-sm);
    font-weight: 500;
    box-shadow: none;
  }
  .composer-choices > :global(* > .ui-button:hover:not([aria-disabled="true"])),
  .composer-choices > :global(* > .ui-button[aria-expanded="true"]) {
    background: var(--muted);
    color: var(--foreground);
  }
  @media (max-width: 599.98px) {
    .composer-choices > :global(* > .ui-button) {
      height: 2.5rem;
    }
  }
</style>
