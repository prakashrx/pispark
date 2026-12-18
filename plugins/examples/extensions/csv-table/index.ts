import { extension } from "@pispark/extension";

/**
 * Draws every ```csv block in the session's Markdown (replies, reports, thinking) as a table, in
 * place of the code. Nothing runs on the server: the component gets the block's text as `data`.
 */
export default extension((pi, pispark) => {
  pi.on("session_start", () => {
    pispark.ui.place("markdown.fence:csv", { component: new URL("./Table.svelte", import.meta.url) });
  });
});
