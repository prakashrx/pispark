import { readFile } from "node:fs/promises";
import type { ModelsStore, ModelsStoreEntry, ModelsStoreOperationOptions } from "@earendil-works/pi-ai";
import { writeAtomic } from "../files.js";

/**
 * The model catalogs Pi caches for this data folder, in one JSON file keyed by provider (the format
 * Pi's own file store writes, so an existing file keeps working). Pi's public `ModelsStore`, so no
 * reaching into Pi: its own file store only comes with loading a models.json, which PiSpark keeps
 * a separate choice. One process owns a data folder (its lock), so there is one copy per file in
 * memory and changes are written whole, one at a time. A file that can't be read is an empty cache:
 * Pi fills it again from the network.
 */
export function catalogStore(path: string): ModelsStore {
  let store = stores.get(path);
  if (!store) stores.set(path, (store = new JsonModelsStore(path)));
  return store;
}
const stores = new Map<string, JsonModelsStore>();

type Catalogs = Record<string, ModelsStoreEntry>;

class JsonModelsStore implements ModelsStore {
  private catalogs?: Promise<Catalogs>;
  private writing: Promise<unknown> = Promise.resolve();
  constructor(private readonly path: string) {}

  async read(providerId: string, options?: ModelsStoreOperationOptions): Promise<ModelsStoreEntry | undefined> {
    options?.signal?.throwIfAborted();
    const catalogs = await this.load();
    const entry = Object.hasOwn(catalogs, providerId) ? catalogs[providerId] : undefined;
    return entry ? structuredClone(entry) : undefined;
  }
  write(providerId: string, entry: ModelsStoreEntry, options?: ModelsStoreOperationOptions): Promise<void> {
    return this.change((catalogs) => void (catalogs[providerId] = structuredClone(entry)), options);
  }
  delete(providerId: string, options?: ModelsStoreOperationOptions): Promise<void> {
    return this.change((catalogs) => void delete catalogs[providerId], options);
  }

  private load(): Promise<Catalogs> {
    return (this.catalogs ??= readFile(this.path, "utf8")
      .then(
        (text) => {
          const value: unknown = JSON.parse(text.replace(/^\uFEFF/, ""));
          return value && typeof value === "object" && !Array.isArray(value) ? (value as Catalogs) : {};
        },
        () => ({}),
      )
      .catch(() => ({})));
  }
  private change(edit: (catalogs: Catalogs) => void, options?: ModelsStoreOperationOptions): Promise<void> {
    options?.signal?.throwIfAborted();
    const done = this.writing.then(async () => {
      const catalogs = await this.load();
      edit(catalogs);
      writeAtomic(this.path, JSON.stringify(catalogs, null, 2) + "\n");
    });
    this.writing = done.catch(() => {});
    return done;
  }
}
