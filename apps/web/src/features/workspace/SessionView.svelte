<script lang="ts">
  import type { ExtensionContribution } from "../../../../server/src/contract/protocol";
  import ContributionPoint from "./ContributionPoint.svelte";

  /**
   * One view an extension offers of the session (`session.view`), in the area it is given: the side
   * panel beside the conversation, or a screen of its own on compact. The view has that whole
   * area, lays itself out for its width (and may fill its height: `100cqh`), and scrolls when it is taller. `bar` is that panel's or
   * screen's bar, where the view may put its own controls.
   */
  let { view, bar }: { view: ExtensionContribution; bar?: HTMLElement } = $props();
</script>

<div class="session-view" role="region" aria-label={view.title}>
  <ContributionPoint point="session.view" only={view.key} bar={() => bar} />
</div>

<style>
  .session-view {
    flex: 1;
    min-height: 0;
    min-width: 0;
    width: 100%;
    /* A size container: a view lays itself out for its width (`@container`), and fills the area's height with `100cqh`. */
    container-type: size;
    overflow: auto;
    display: flex;
    flex-direction: column;
  }
</style>
