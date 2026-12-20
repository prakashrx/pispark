import { ask, list, str } from "./http.js";
import type { Service } from "./service.js";

/** Serper: Google's results; searches only. serper.dev */
export const serper: Service = {
  id: "serper",
  name: "Serper",
  setting: "serper-api-key",
  async search(query, key, signal) {
    const answer = await ask(
      "Serper",
      "https://google.serper.dev/search",
      { headers: { "X-API-KEY": key }, body: { q: query, num: 5 } },
      signal,
    );
    return list(answer, "organic").map((r) => ({ title: str(r.title), url: str(r.link), text: str(r.snippet) }));
  },
};
