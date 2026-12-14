import type { Offer } from "../../../../../server/src/contract/provider-protocol";
export type { ProviderInfo } from "../../../../../server/src/contract/provider-protocol";

const OFFER_WORDS: Record<Offer, string> = {
  chat: "Chat",
  image: "Images",
  classifier: "Classifiers",
  "automatic-speech-recognition": "Speech to text",
  "text-to-speech": "Text to speech",
  "feature-extraction": "Embeddings",
  "text-ranking": "Reranking",
};

/** What a provider's models do, in words: "Chat · Speech to text". */
export const offersIn = (offers: Offer[]) => offers.map((offer) => OFFER_WORDS[offer]).join(" · ");
