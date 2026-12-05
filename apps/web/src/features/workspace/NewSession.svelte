<script lang="ts">
  /**
   * New session (set 2). Where there's room the greeting and the composer sit together in the
   * middle of the screen; on a phone the composer stays at the bottom, under the thumb. The
   * folder, agent and model sit under the composer. This is Home where there is room: the apps
   * sit above the greeting. On a phone Home is the list screen, and they are there.
   */
  import Screen from "../../shell/Screen.svelte";
  import { layout } from "../../shell/layout.svelte";
  import Composer from "./Composer.svelte";
  import AppIcons from "../apps/AppIcons.svelte";
  import { useSessions } from "./session-client.svelte";

  const sessions = useSessions();
  // Truthful first run: without a model to use, say so and point at where one is set up.
  const noProvider = $derived(sessions.providers.noProvider);
  const noModel = $derived(sessions.providers.noModel);
</script>

{#snippet greeting()}
  {#if noProvider}
    <h2 class="greeting">Connect a provider to start</h2>
    <p class="hint">PiSpark needs an account with a model provider, such as OpenAI or Anthropic. It takes a minute.</p>
    <a class="ui-button" data-variant="primary" href="#/settings/providers">Set up a provider</a>
  {:else if noModel}
    <h2 class="greeting">Choose a model to start</h2>
    <p class="hint">Pick the few models you’ll use from your providers. The first one becomes the default.</p>
    <a class="ui-button" data-variant="primary" href="#/settings/providers">Choose models</a>
  {:else}
    <h2 class="greeting">What should we work on?</h2>
  {/if}
{/snippet}

{#if layout.size === "compact"}
  <Screen title="New session">
    <div class="alone">{@render greeting()}</div>
    {#snippet dock()}<Composer />{/snippet}
  </Screen>
{:else}
  <Screen title="New session">
    <div class="together">
      <div class="box apps"><AppIcons home /></div>
      {@render greeting()}
      <div class="box"><Composer /></div>
    </div>
  </Screen>
{/if}

<style>
  .alone,
  .together {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.75rem;
    text-align: center;
  }
  .alone {
    min-height: calc(100dvh - 16rem);
  }
  .together {
    min-height: calc(100dvh - 10rem);
    gap: 1.25rem;
  }
  .box {
    width: 100%;
    max-width: 44rem;
    text-align: left;
  }
  /* With apps above it, the greeting keeps the same distance from them as from the message box. */
  .apps:empty {
    display: none;
  }
  .greeting {
    font-size: var(--text-2xl);
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  .hint {
    max-width: 30rem;
    font-size: var(--text-md);
    color: var(--muted-foreground);
  }
</style>
