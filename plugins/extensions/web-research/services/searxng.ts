import { ask, list, str } from "./http.js";
import { ServiceError, type Service } from "./service.js";

/** SearXNG: a search server of the person's own, its JSON answers turned on; searches only. docs.searxng.org */
export const searxng: Service = {
  id: "searxng",
  name: "SearXNG",
  setting: "searxng-address",
  async search(query, address, signal) {
    let url: URL;
    try {
      url = new URL("search", address.endsWith("/") ? address : `${address}/`);
    } catch {
      throw new ServiceError("The SearXNG address isn't a web address.", "refused");
    }
    if (url.protocol !== "http:" && url.protocol !== "https:")
      throw new ServiceError("The SearXNG address isn't a web address.", "refused");
    url.searchParams.set("q", query);
    url.searchParams.set("format", "json");
    const answer = await ask("SearXNG", url.href, {}, signal);
    return list(answer, "results").map((r) => ({ title: str(r.title), url: str(r.url), text: str(r.content) }));
  },
};
