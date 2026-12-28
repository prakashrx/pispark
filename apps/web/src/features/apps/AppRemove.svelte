<script lang="ts">
  /**
   * Remove an app: it leaves Home and stops running on its own. An app is an agent with a home
   * view, so removing it takes that view off the agent and switches its routines off, in one save:
   * both happen or neither does, and the same for Undo. Nothing is deleted: the agent, its sessions
   * and everything in its folder are kept, the agent is listed under Agents again, and Undo puts the
   * app back as it was.
   *
   * An example is the exception: it can be added again from Examples, so removing it deletes it,
   * with its sessions and data, and nothing is left behind under Agents.
   */
  import ConfirmDialog from "../../lib/ui/ConfirmDialog.svelte";
  import { go } from "../../routes";
  import { attention } from "../../shell/attention.svelte";
  import { router } from "../../shell/router.svelte";
  import { requestJson } from "../workspace/transport";
  import { useSessions } from "../workspace/session-client.svelte";
  import { switchName, type AgentDefinition, type AgentSummary } from "../../../../server/src/contract/agent-protocol";

  let { app, onclose }: { app: AgentSummary; onclose: () => void } = $props();
  const client = useSessions();
  let busy = $state(false);
  const running = $derived(client.routines.routines.filter((routine) => routine.agent.id === app.id && routine.on));

  async function removeExample() {
    busy = true;
    const { id, name } = app;
    try {
      await requestJson(`/api/apps/${encodeURIComponent(id)}/delete`, { method: "POST" });
      await Promise.all([client.agents.refresh(), client.refresh()]);
      if (router.route.name === "app" && router.route.id === id) go({ name: "apps" });
      attention.say(`Removed ${name}. Examples can add it again.`);
    } catch (error) {
      attention.say(`${name} could not be removed. ${(error as Error).message}`);
    } finally {
      busy = false;
      onclose();
    }
  }

  /** The definition with these switches on, or off, and its others as they were. */
  function switched(definition: AgentDefinition, names: string[], on: boolean): AgentDefinition {
    const { on: wasOn = [], off: wasOff = [], ...rest } = definition;
    const others = (list: string[]) => list.filter((name) => !names.includes(name));
    const nowOn = [...others(wasOn), ...(on ? names : [])];
    const nowOff = [...others(wasOff), ...(on ? [] : names)];
    return { ...rest, ...(nowOn.length ? { on: nowOn } : {}), ...(nowOff.length ? { off: nowOff } : {}) };
  }

  async function remove() {
    busy = true;
    // Read now: once it is no longer an app, whoever asked may have nothing left to pass in.
    const { id, name } = app;
    const home = app.home!;
    const stopped = running.map((routine) => switchName("routine", routine.id));
    try {
      const before = await client.agents.amend(id, (definition) => {
        const { home: own, ...rest } = definition;
        return own ? switched(rest, stopped, false) : definition;
      });
      // It is an app because an agent it builds on is: there is nothing of its own to take off.
      if (!before.home) {
        attention.say(`${name} is an app because an agent it builds on is. Change that under Agents.`);
        return;
      }
      // Removed. A list that can't be read now catches up later.
      await client.refresh().catch(() => {});
      if (router.route.name === "app" && router.route.id === id) go({ name: "apps" });
      attention.say(`Removed ${name} from Apps`, {
        label: "Undo",
        run: () =>
          void client.agents
            .amend(id, (definition) => ({ ...switched(definition, stopped, true), home }))
            .then(
              () => client.refresh().catch(() => {}),
              () => attention.say(`${name} could not be put back. Set its home view under Agents.`),
            ),
      });
    } catch (error) {
      attention.say(`${name} could not be removed. ${(error as Error).message}`);
    } finally {
      busy = false;
      onclose();
    }
  }
</script>

{#if app.example}
  <ConfirmDialog
    title={`Remove ${app.name}?`}
    text={`${app.name} is an example, so it is deleted with everything it saved. You can add it again from Examples.`}
    action="Remove"
    {busy}
    onconfirm={() => void removeExample()}
    oncancel={onclose}
  />
{:else}
  <ConfirmDialog
    title={`Remove ${app.name} from Apps?`}
    text={`${app.name} leaves Apps${running.length ? " and stops running on its own" : ""}. Nothing is deleted: its agent and everything it saved are kept. It is listed under Agents, where you can make it an app again or delete it.`}
    action="Remove from Apps"
    {busy}
    onconfirm={() => void remove()}
    oncancel={onclose}
  />
{/if}
