import { ask, list, str } from "./http.js";
import type { Service } from "./service.js";

const API = "https://api.parallel.ai/v1";

const excerpts = (r: Record<string, unknown> | undefined) =>
  Array.isArray(r?.excerpts) ? r.excerpts.filter((e) => typeof e === "string").join("\n\n") : "";

/** Parallel: its own index, made for agents; searches and reads pages. docs.parallel.ai */
export const parallel: Service = {
  id: "parallel",
  name: "Parallel",
  setting: "parallel-api-key",
  async search(query, key, signal) {
    const answer = await ask(
      "Parallel",
      `${API}/search`,
      {
        headers: { "x-api-key": key },
        body: { objective: query, search_queries: [query], mode: "fast", advanced_settings: { max_results: 5 } },
      },
      signal,
    );
    return list(answer, "results").map((r) => ({ title: str(r.title), url: str(r.url), text: excerpts(r) }));
  },
  async read(url, focus, key, signal) {
    const answer = await ask(
      "Parallel",
      `${API}/extract`,
      { headers: { "x-api-key": key }, body: { urls: [url], objective: focus } },
      signal,
    );
    return excerpts(list(answer, "results")[0]);
  },
};
