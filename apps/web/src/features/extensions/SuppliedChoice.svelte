<script lang="ts">
  /**
   * A choice whose options the extension gives (`pispark.settings.choices`): asked for when shown,
   * then searchable and grouped as the extension groups them. Until they arrive, the value reads as
   * it is kept.
   */
  import Selector from "../../lib/ui/Selector.svelte";
  import { requestJson } from "../workspace/transport";
  import type { Choice } from "../../../../server/src/contract/extension";

  let {
    extension,
    setting,
    label,
    value,
    disabled = false,
    onchoose,
  }: {
    extension: string;
    setting: string;
    label: string;
    value: string;
    disabled?: boolean;
    onchoose: (value: string) => void;
  } = $props();

  let choices = $state<Choice[]>();
  let failed = $state(false);
  $effect(() => {
    const path = `/api/extensions/${encodeURIComponent(extension)}/choices/${encodeURIComponent(setting)}`;
    choices = undefined;
    failed = false;
    requestJson<{ choices: Choice[] }>(path, {}, { timeout: 20_000 })
      .then((answer) => (choices = answer.choices))
      .catch(() => (failed = true));
  });
  const options = $derived([
    ...(choices ?? []).map((c) => ({ value: c.value, label: c.label, ...(c.group ? { group: c.group } : {}) })),
    // The kept value stays shown even when the list no longer has it (a provider signed out).
    ...(value && choices && !choices.some((c) => c.value === value) ? [{ value, label: value, detail: "not available" }] : []),
  ]);
</script>

<Selector
  {label}
  options={choices ? options : value ? [{ value, label: value }] : []}
  bind:value={() => value, (next) => next && next !== value && onchoose(next)}
  searchable={(choices?.length ?? 0) > 8}
  loading={!choices && !failed}
  placeholder={failed ? "Couldn't load the choices" : "Choose"}
  emptyText="Nothing to choose from yet"
  {disabled}
/>
