<script lang="ts">
  let {
    label,
    checked = false,
    disabled = false,
    help,
    onchange,
  }: {
    label: string;
    checked?: boolean;
    disabled?: boolean;
    help?: string;
    /** Returns the save's promise: the switch shows the tap until that settles, then `checked`, whatever came of it. */
    onchange?: (event: Event) => unknown;
  } = $props();
  const id = $props.id();
  /** The newest tap: an earlier save that settles after it leaves the switch alone. */
  let latest = 0;
  async function change(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const mine = ++latest;
    try {
      await onchange?.(event);
    } finally {
      if (mine === latest) input.checked = checked;
    }
  }
</script>

<label class="relative inline-flex items-center cursor-pointer" class:opacity-50={disabled}>
  <input
    type="checkbox"
    role="switch"
    {disabled}
    aria-describedby={help ? `${id}-help` : undefined}
    class="toggle-input absolute inset-0 z-10 m-0 h-full w-full cursor-pointer opacity-0"
    aria-label={label}
    {checked}
    onchange={change}
  />
  <span class="toggle-track" aria-hidden="true"></span>
  {#if help}<span id={`${id}-help`} class="ml-2 text-xs text-neutral-500">{help}</span>{/if}
</label>

<style>
  /* Off: a quiet track with a raised knob. On: the switch tokens (the text colour, so the
     accent stays for actions). Focus uses the shared ring. */
  .toggle-track {
    position: relative;
    display: inline-block;
    width: 2rem;
    height: 1rem;
    border-radius: 9999px;
    background: var(--input);
    transition: background 0.15s;
  }
  .toggle-track::after {
    content: "";
    position: absolute;
    top: 2px;
    left: 2px;
    width: 0.75rem;
    height: 0.75rem;
    border-radius: 9999px;
    background: var(--background);
    box-shadow: var(--shadow-sm);
    transition: transform 0.15s;
  }
  .toggle-input:checked + .toggle-track {
    background: var(--toggle-on);
  }
  .toggle-input:checked + .toggle-track::after {
    transform: translateX(1rem);
    background: var(--toggle-knob);
  }
  .toggle-input:focus-visible + .toggle-track {
    outline: 2px solid var(--ring);
    outline-offset: 2px;
  }
</style>
