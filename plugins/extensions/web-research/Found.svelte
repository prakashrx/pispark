<script lang="ts">
  /**
   * A search or a page read, opened in the activity line: the pages it found (a title and its site,
   * each a link), or the page it read, and a line when a service failed and another answered.
   * Just enough to see where the answer came from; what the agent read stays with the agent.
   */
  let { data }: { data: unknown } = $props();

  type Call = {
    name?: string;
    args?: { url?: unknown };
    status?: string;
    result?: { details?: Details; parts?: { type: string; text?: string }[] };
  };
  type Details = { service?: string; skipped?: { service: string; why: string }[]; sources?: { title: string; url: string }[] };

  const call = $derived((data ?? {}) as Call);
  const details = $derived(call.result?.details ?? {});
  const site = (url: string) => {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return url;
    }
  };
  const pages = $derived(
    call.name === "web_read" && typeof call.args?.url === "string"
      ? [{ title: site(call.args.url), url: call.args.url }]
      : (details.sources ?? []),
  );
  const said = $derived(
    call.status === "error" || (call.status === "done" && !pages.length)
      ? (call.result?.parts ?? [])
          .map((part) => part.text ?? "")
          .join(" ")
          .trim()
      : "",
  );
  const fellBack = $derived(
    details.skipped?.length && details.service ? `${details.skipped.map((s) => s.why).join(" ")} ${details.service} answered.` : "",
  );
</script>

<div class="found">
  {#each pages as page (page.url)}
    <a class="page" href={page.url} target="_blank" rel="noopener noreferrer">
      <span class="title">{page.title}</span>
      {#if call.name !== "web_read"}<span class="site">{site(page.url)}</span>{/if}
    </a>
  {/each}
  {#if said}<p class="note">{said}</p>{/if}
  {#if fellBack}<p class="note">{fellBack}</p>{/if}
</div>

<style>
  .found {
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
    margin: 0.125rem 0 0.5rem 0.875rem;
    min-width: 0;
  }
  .page {
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
    min-width: 0;
    padding: 0.0625rem 0;
    font-size: 0.8125rem;
    color: var(--foreground);
    text-decoration: none;
  }
  .page:hover .title {
    text-decoration: underline;
  }
  .title {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .site {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.75rem;
    color: var(--subtle-foreground);
  }
  .note {
    margin: 0.125rem 0 0;
    font-size: 0.75rem;
    color: var(--muted-foreground);
  }
</style>
