import { ask, list, str } from "./http.js";
import type { Service } from "./service.js";

const API = "https://api.exa.ai";

/** Exa: its own index, strong on technical and research pages; searches and reads pages. exa.ai/docs */
export const exa: Service = {
  id: "exa",
  name: "Exa",
  setting: "exa-api-key",
  async search(query, key, signal) {
    const answer = await ask(
      "Exa",
      `${API}/search`,
      { headers: { "x-api-key": key }, body: { query, numResults: 5, type: "auto", contents: { text: { maxCharacters: 600 } } } },
      signal,
    );
    return list(answer, "results").map((r) => ({ title: str(r.title), url: str(r.url), text: str(r.text) }));
  },
  async read(url, focus, key, signal) {
    const answer = await ask(
      "Exa",
      `${API}/contents`,
      { headers: { "x-api-key": key }, body: { urls: [url], text: { maxCharacters: 8000 }, highlights: { query: focus } } },
      signal,
    );
    const page = list(answer, "results")[0];
    const highlights = Array.isArray(page?.highlights) ? page.highlights.filter((h) => typeof h === "string") : [];
    return highlights.length ? highlights.join("\n\n") : str(page?.text);
  },
};
