<script lang="ts">
  /**
   * Settings (set 6): its sections beside the open one where there's room; on a phone, the list
   * of sections, each opening as its own screen. Each section is one column of groups.
   */
  import { setContext } from "svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import type { IconName } from "../../lib/ui/icons";
  import Screen from "../../shell/Screen.svelte";
  import { layout } from "../../shell/layout.svelte";
  import { href, settingsSections, type SettingsSection } from "../../routes";
  import AppearanceSettings from "./AppearanceSettings.svelte";
  import ProvidersPage from "./providers/ProvidersPage.svelte";
  import SecretsPage from "../secrets/SecretsPage.svelte";
  import ExtensionsPage from "../extensions/ExtensionsPage.svelte";
  import RemoteAccessPage from "../remote/RemoteAccessPage.svelte";
  import NotificationsPage from "../notifications/NotificationsPage.svelte";
  import AboutPage from "../about/AboutPage.svelte";
  import BackgroundSettings from "../background/BackgroundSettings.svelte";
  import { useSessions } from "../workspace/session-client.svelte";

  let { section }: { section?: SettingsSection } = $props();
  const sessions = useSessions();
  const compact = $derived(layout.size === "compact");
  // A group's title is a level below the page's: the section's h2 here, the screen's h1 on a phone.
  setContext("card-heading-level", {
    get level() {
      return compact ? 2 : 3;
    },
  });
  const shown = $derived(section ?? "appearance");
  const sections = Object.entries(settingsSections) as [SettingsSection, (typeof settingsSections)[SettingsSection]][];
  const icons: Record<SettingsSection, IconName> = {
    appearance: "general",
    providers: "providers",
    secrets: "key",
    extensions: "extensions",
    notifications: "bell",
    background: "clock",
    remote: "globe",
    about: "info",
  };
  /** Each section's colour, for its icon tile: the spark's pink and orange for About, a colour of its own for each other. */
  const tints: Record<SettingsSection, string> = {
    appearance: "linear-gradient(135deg, #ec4899, #d946ef)",
    providers: "linear-gradient(135deg, #6366f1, #8b5cf6)",
    secrets: "linear-gradient(135deg, #f59e0b, #f97316)",
    extensions: "linear-gradient(135deg, #10b981, #14b8a6)",
    notifications: "linear-gradient(135deg, #f43f5e, #fb7185)",
    background: "linear-gradient(135deg, #0ea5e9, #38bdf8)",
    remote: "linear-gradient(135deg, #3b82f6, #6366f1)",
    about: "linear-gradient(135deg, #ec4899, #f97316)",
  };
</script>

{#snippet page(which: SettingsSection)}
  {#if which === "providers"}<ProvidersPage />
  {:else if which === "secrets"}<SecretsPage />
  {:else if which === "extensions"}<ExtensionsPage />
  {:else if which === "notifications"}<NotificationsPage />
  {:else if which === "background"}<BackgroundSettings />
  {:else if which === "remote"}<RemoteAccessPage />
  {:else if which === "about"}<AboutPage />
  {:else}<AppearanceSettings />{/if}
{/snippet}

{#if compact && !section}
  <Screen title="Settings">
    <nav aria-label="Settings sections">
      {#each sections as [id, info] (id)}
        <a class="section-row" href={href({ name: "settings", section: id })}>
          <span class="tile mid" style:background={tints[id]}><Icon name={icons[id]} class="h-4 w-4" /></span>
          <span class="min-w-0 flex-1">
            <span class="block font-medium">{info.label}</span>
            <span class="block text-sm text-muted-foreground">{info.hint}</span>
          </span>
          {#if id === "about" && sessions.host.available}<span class="update">Update</span>{/if}
          <Icon name="chevronRight" class="h-4 w-4 text-muted-foreground" />
        </a>
      {/each}
    </nav>
  </Screen>
{:else if compact}
  <Screen title={settingsSections[shown].label} back={{ name: "settings" }}>
    <div class="cards">
      <p class="lead">{settingsSections[shown].hint}</p>
      {@render page(shown)}
    </div>
  </Screen>
{:else}
  <Screen title="Settings" wide>
    <div class="split">
      <nav aria-label="Settings sections" class="sections">
        {#each sections as [id, info] (id)}
          <a class="nav-item" href={href({ name: "settings", section: id })} aria-current={shown === id ? "page" : undefined}>
            <span class="tile" style:background={tints[id]}><Icon name={icons[id]} class="h-3.5 w-3.5" /></span><span class="flex-1">
              {info.label}
            </span>{#if id === "about" && sessions.host.available}<span class="update">Update</span>{/if}
          </a>
        {/each}
      </nav>
      <div class="cards">
        <header class="page-head">
          <span class="tile big" style:background={tints[shown]}><Icon name={icons[shown]} class="h-6 w-6" /></span>
          <div>
            <h2>{settingsSections[shown].label}</h2>
            <p class="lead">{settingsSections[shown].hint}</p>
          </div>
        </header>
        {@render page(shown)}
      </div>
    </div>
  </Screen>
{/if}

<style>
  .split {
    display: grid;
    grid-template-columns: 12.5rem minmax(0, 1fr);
    gap: 1.5rem;
    max-width: 62rem;
    margin: 0 auto;
  }
  /* One column of groups, the same on every page. */
  .cards {
    min-width: 0;
    max-width: 44rem;
    display: flex;
    flex-direction: column;
    gap: 2.25rem;
  }
  .tile {
    display: inline-grid;
    place-items: center;
    flex-shrink: 0;
    width: 1.5rem;
    height: 1.5rem;
    border-radius: 0.4375rem;
    color: #fff;
    box-shadow:
      inset 0 0 0 1px rgb(255 255 255 / 0.12),
      0 1px 2px rgb(0 0 0 / 0.12);
  }
  .tile.mid {
    width: 2rem;
    height: 2rem;
    border-radius: 0.5625rem;
  }
  .tile.big {
    width: 3rem;
    height: 3rem;
    border-radius: 0.875rem;
  }
  .page-head {
    display: flex;
    align-items: center;
    gap: 0.875rem;
  }
  .page-head h2 {
    font-size: var(--text-xl);
    font-weight: 650;
    letter-spacing: -0.015em;
  }
  .lead {
    margin-top: 0.25rem;
    font-size: var(--text-sm);
    color: var(--muted-foreground);
  }
  .cards > .lead {
    margin: 0 0 -1rem;
  }
  .sections {
    position: sticky;
    top: 0;
    align-self: start;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  @media (max-width: 839.98px) {
    .split {
      grid-template-columns: 11rem minmax(0, 1fr);
      gap: 1rem;
    }
  }
  .section-row {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    min-height: 3.5rem;
    padding: 0.5rem 0.25rem;
    border-bottom: 1px solid var(--border);
  }
  .update {
    font-size: var(--text-xs);
    font-weight: 600;
    color: var(--interactive-text);
  }
</style>
