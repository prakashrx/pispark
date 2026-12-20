import type { AssistantImages, ImageContent, ImagesFunction, ProviderImages } from "@earendil-works/pi-ai";

/**
 * Image generation in the OpenAI format (`POST <address>/images/generations`), as the person's own
 * servers serve it (llama-swap with stable-diffusion.cpp, LocalAI, vLLM-Omni). Given to Pi as the
 * `openai-images` API, so its image models run where Pi runs every image model: `generateImages`,
 * from codemode scripts and extensions alike.
 */
export const OPENAI_IMAGES = "openai-images";

/** A PNG unless the answer says or shows otherwise. */
function mimeOf(item: Record<string, unknown>, data: string): string {
  if (typeof item.media_type === "string" && item.media_type.startsWith("image/")) return item.media_type;
  if (data.startsWith("/9j/")) return "image/jpeg";
  if (data.startsWith("UklGR")) return "image/webp";
  return "image/png";
}

const generateImages: ImagesFunction = async (model, context, options) => {
  const result: AssistantImages = {
    api: model.api,
    provider: model.provider,
    model: model.id,
    output: [],
    stopReason: "stop",
    timestamp: Date.now(),
  };
  const fail = (message: string): AssistantImages => ({
    ...result,
    stopReason: options?.signal?.aborted ? "aborted" : "error",
    errorMessage: message,
  });
  const prompt = context.input
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n\n")
    .trim();
  if (!prompt) return fail("Give a prompt to make an image from.");
  try {
    const response = await (options?.fetch ?? globalThis.fetch)(`${model.baseUrl.replace(/\/+$/, "")}/images/generations`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(options?.apiKey ? { authorization: `Bearer ${options.apiKey}` } : {}),
        ...model.headers,
        ...options?.headers,
      },
      body: JSON.stringify({
        model: model.id,
        prompt,
        n: 1,
        response_format: "b64_json",
        ...(/^\d+x\d+$/.test(options?.size ?? "") ? { size: options!.size } : {}),
      }),
      ...(options?.signal ? { signal: options.signal } : {}),
    });
    if (!response.ok) return fail(`${model.provider} answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
    const body = (await response.json()) as { data?: unknown };
    const images: ImageContent[] = (Array.isArray(body?.data) ? body.data : []).flatMap((item: Record<string, unknown>) =>
      typeof item?.b64_json === "string" && item.b64_json
        ? [{ type: "image" as const, data: item.b64_json, mimeType: mimeOf(item, item.b64_json) }]
        : [],
    );
    return images.length ? { ...result, output: images } : fail(`${model.provider} returned no image.`);
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
};

export const openAiImagesApi = (): ProviderImages => ({ generateImages });
