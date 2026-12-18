import { extension } from "@pispark/extension";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { readReceipt } from "./read.js";
import { CATEGORIES, Store, samples, type Receipt } from "./store.js";

const PHOTO = /^[\w-]{1,64}\.(jpe?g|png|webp|gif)$/;
const TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" };

/**
 * Receipts: snap or drop a receipt, the app's model reads it, and the month shows where the money
 * went. Data is a file in the app's own folder and photos sit beside it in `photos/`, the one folder
 * the page may write to. The page draws everything; this file keeps the data and does the work.
 */
export default extension((pi, pispark) => {
  let store: Store;
  let ctx: ExtensionContext;
  let closed = false;
  const photos = () => join(store.folder, "photos");

  const show = () => {
    if (closed) return;
    pispark.ui.place("session.view", {
      key: "month",
      title: "Month",
      component: new URL("./Month.svelte", import.meta.url),
      props: { receipts: store.data.receipts, categories: CATEGORIES },
      files: photos(),
      writable: true,
      calls: { added, retry, change, remove, ask },
    });
  };
  const commit = () => {
    store.save();
    show();
  };

  /** Reads one receipt in the background: a call answers at once, and the row fills in when this is done. */
  async function read(receipt: Receipt) {
    receipt.status = "reading";
    delete receipt.error;
    commit();
    try {
      const extension = receipt.photo!.split(".").pop()!.toLowerCase();
      const photo = { data: readFileSync(join(photos(), receipt.photo!)), type: TYPES[extension]! };
      Object.assign(receipt, await readReceipt(ctx, photo, pispark.signal), { status: "done" });
      pispark.log("info", `Read a receipt from ${receipt.shop}`);
    } catch (error) {
      if (closed) return;
      receipt.status = "failed";
      receipt.error = (error as Error).message;
      pispark.log("warn", "A receipt could not be read", { error: receipt.error });
    }
    if (!closed) commit();
  }

  /** The page wrote a photo into `photos/`: it becomes a receipt, and the samples go. */
  function added(photo: unknown) {
    if (typeof photo !== "string" || !PHOTO.test(photo)) throw new Error("That file can't be used.");
    store.data.receipts = store.data.receipts.filter((each) => !each.sample);
    const receipt: Receipt = { id: photo.replace(/\.\w+$/, ""), photo, status: "reading" };
    store.data.receipts.unshift(receipt);
    void read(receipt);
    return receipt.id;
  }
  const retry = (id: unknown) => void read(store.find(String(id)));

  function change(input: unknown) {
    const { id, field, value } = input as { id: string; field: string; value: string };
    const receipt = store.find(id);
    if (field === "shop") receipt.shop = String(value).slice(0, 80);
    else if (field === "total") receipt.total = Math.max(0, Number(value) || 0);
    else if (field === "category" && CATEGORIES.includes(value as (typeof CATEGORIES)[number])) receipt.category = value;
    else if (field === "date" && /^\d{4}-\d{2}-\d{2}/.test(value))
      receipt.date = `${value.slice(0, 10)}${receipt.date?.slice(10) ?? "T00:00"}`;
    else throw new Error("That can't be changed.");
    commit();
  }

  function remove(id: unknown) {
    const receipt = store.find(String(id));
    store.data.receipts = store.data.receipts.filter((each) => each !== receipt);
    if (receipt.photo) rmSync(join(photos(), receipt.photo), { force: true });
    commit();
  }

  /** "Ask about my spending": a conversation of the person's own, given the month's receipts. */
  async function ask(month: unknown) {
    const shown = store.data.receipts.filter((each) => each.status === "done" && each.date?.startsWith(String(month)));
    const lines = shown.map((each) => `${each.date?.slice(0, 10)} ${each.shop}, ${each.category}: ${each.total} ${each.currency}`);
    return pispark.sessions.startForPerson({
      title: "My spending",
      brief: `These are my receipts for ${month}:\n${lines.join("\n")}\n\nGive me a short, friendly overview of where my money went, then ask what I'd like to know.`,
    });
  }

  pi.on("session_start", (_event, context) => {
    ctx = context;
    store = new Store(context.cwd);
    mkdirSync(photos(), { recursive: true });
    if (!store.load()) {
      store.data.receipts = samples();
      store.save();
    }
    // A read the app was doing when it last closed starts again.
    for (const receipt of store.data.receipts) if (receipt.status === "reading" && receipt.photo) void read(receipt);
    show();
  });
  pi.on("session_shutdown", () => {
    closed = true;
  });
});
