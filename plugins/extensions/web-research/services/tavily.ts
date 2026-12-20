import { ask, list, str } from "./http.js";
import type { Service } from "./service.js";

const API = "https://api.tavily.com";

/** Tavily: made for agents; searches and reads pages. docs.tavily.com */
export const tavily: Service = {
  id: "tavily",
  name: "Tavily",
  setting: "tavily-api-key",
  async search(query, key, signal) {
    const answer = await ask(
      "Tavily",
      `${API}/search`,
      {
        headers: { Authorization: `Bearer ${key}` },
        body: { query, max_results: 5, search_depth: "basic", include_answer: false, include_raw_content: false, include_images: false },
      },
      signal,
    );
    return list(answer, "results").map((r) => ({ title: str(r.title), url: str(r.url), text: str(r.content) }));
  },
  async read(url, focus, key, signal) {
    const answer = await ask(
      "Tavily",
      `${API}/extract`,
      {
        headers: { Authorization: `Bearer ${key}` },
        body: {
          urls: [url],
          query: focus,
          chunks_per_source: 3,
          extract_depth: "basic",
          format: "text",
          include_images: false,
          timeout: 12,
        },
      },
      signal,
    );
    return str(list(answer, "results")[0]?.raw_content);
  },
};
