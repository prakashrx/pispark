import type { Source, Weather } from "./store.js";

export interface Item {
  title: string;
  link: string;
  summary: string;
  source: string;
  published?: number;
}

const text = (value: string | undefined) =>
  (value ?? "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(
      /&(amp|lt|gt|quot|#39|apos|nbsp);/g,
      (_all, name: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " })[name]!,
    )
    .replace(/\s+/g, " ")
    .trim();
const tag = (block: string, name: string) => new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`, "i").exec(block)?.[1];

/** One feed's newest items, RSS or Atom, in plain code: no model needed to read a feed. */
export async function readFeed(source: Source, signal: AbortSignal): Promise<Item[]> {
  const response = await fetch(source.url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    headers: { "User-Agent": "PiSpark Daily brief" },
  });
  if (!response.ok) throw new Error(`${source.name} answered ${response.status}`);
  const xml = await response.text();
  const blocks = xml.match(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi) ?? [];
  return blocks.slice(0, 15).map((block) => {
    const date = tag(block, "pubDate") ?? tag(block, "updated") ?? tag(block, "published");
    return {
      title: text(tag(block, "title")),
      link: text(tag(block, "link")) || (/<link[^>]*href="([^"]+)"/i.exec(block)?.[1] ?? ""),
      summary: text(tag(block, "description") ?? tag(block, "summary") ?? tag(block, "content")).slice(0, 280),
      source: source.name,
      ...(date && !Number.isNaN(Date.parse(text(date))) ? { published: Date.parse(text(date)) } : {}),
    };
  });
}

const WORDS: [number, string][] = [
  [0, "clear"],
  [2, "partly cloudy"],
  [3, "overcast"],
  [48, "foggy"],
  [57, "drizzle"],
  [67, "rain"],
  [77, "snow"],
  [82, "showers"],
  [86, "snow showers"],
  [99, "thunderstorms"],
];
const words = (code: number) => WORDS.find(([upTo]) => code <= upTo)?.[1] ?? "mixed";

/** Today's weather for a city, from Open-Meteo: free, and no key to set up. */
export async function readWeather(city: string, signal: AbortSignal): Promise<Weather> {
  const timeout = () => AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
  const found = (await (
    await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&name=${encodeURIComponent(city)}`, { signal: timeout() })
  ).json()) as {
    results?: { name: string; latitude: number; longitude: number }[];
  };
  const place = found.results?.[0];
  if (!place) throw new Error(`No place called ${city} was found.`);
  const forecast = (await (
    await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,weather_code&hourly=temperature_2m&forecast_days=1&timezone=auto`,
      { signal: timeout() },
    )
  ).json()) as { current: { temperature_2m: number; weather_code: number }; hourly: { time: string[]; temperature_2m: number[] } };
  const hours = forecast.hourly.time
    .map((time, index) => ({ time: time.slice(11, 16), temperature: Math.round(forecast.hourly.temperature_2m[index]!) }))
    .filter((hour) => ["09:00", "12:00", "15:00", "18:00"].includes(hour.time));
  return { place: place.name, now: Math.round(forecast.current.temperature_2m), words: words(forecast.current.weather_code), hours };
}
