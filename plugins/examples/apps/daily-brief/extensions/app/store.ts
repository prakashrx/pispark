import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface Source {
  name: string;
  url: string;
}
export interface Weather {
  place: string;
  now: number;
  words: string;
  hours: { time: string; temperature: number }[];
}
export interface Story {
  title: string;
  why?: string;
  source: string;
  link?: string;
}
export interface Brief {
  date: string;
  written: string;
  opening: string;
  weather?: Weather;
  three: Story[];
  also: Story[];
  counts: { stories: number; sources: number };
}
interface Data {
  version: 1;
  city: string;
  sources: Source[];
  briefs: Brief[];
}

/** Feeds anyone can read, to start with; the person changes them on the Sources page. */
const STARTERS: Source[] = [
  { name: "BBC World", url: "https://feeds.bbci.co.uk/news/world/rss.xml" },
  { name: "NPR News", url: "https://feeds.npr.org/1001/rss.xml" },
  { name: "Hacker News", url: "https://hnrss.org/frontpage" },
  { name: "Ars Technica", url: "https://feeds.arstechnica.com/arstechnica/index" },
];

/** Sources, city and the briefs written: one file in the app's own folder, shared by the app and its morning run. */
export class Store {
  data: Data = { version: 1, city: "", sources: STARTERS, briefs: [] };
  constructor(readonly folder: string) {}
  get file() {
    return join(this.folder, "brief.json");
  }
  load(): void {
    if (!existsSync(this.file)) return;
    const read = JSON.parse(readFileSync(this.file, "utf8")) as Partial<Data>;
    this.data = {
      version: 1,
      city: typeof read.city === "string" ? read.city : "",
      sources: Array.isArray(read.sources) ? read.sources : STARTERS,
      briefs: Array.isArray(read.briefs) ? read.briefs : [],
    };
  }
  save(): void {
    mkdirSync(this.folder, { recursive: true });
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.data, null, 2));
    renameSync(`${this.file}.tmp`, this.file);
  }
}
