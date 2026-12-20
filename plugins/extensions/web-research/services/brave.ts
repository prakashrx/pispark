import { ask, list, str } from "./http.js";
import type { Service } from "./service.js";

/** Brave's previews mark the words that matched, in HTML. */
const plain = (html: string) =>
  html
    .replace(/<[^>]*>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

/** Brave Search: its own index of the web; searches only. api-dashboard.search.brave.com */
export const brave: Service = {
  id: "brave",
  name: "Brave",
  setting: "brave-api-key",
  async search(query, key, signal) {
    const url = new URL("https://api.search.brave.com/res/v1/web/search");
    url.searchParams.set("q", query);
    url.searchParams.set("count", "5");
    const answer = await ask("Brave", url.href, { headers: { "X-Subscription-Token": key } }, signal);
    return list(answer, "web", "results").map((r) => ({ title: plain(str(r.title)), url: str(r.url), text: plain(str(r.description)) }));
  },
};
