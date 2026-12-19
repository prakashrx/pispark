import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const CATEGORIES = ["Groceries", "Eating out", "Transport", "Home", "Shopping", "Health", "Other"] as const;

export interface Item {
  name: string;
  price: number;
}
export interface Receipt {
  id: string;
  /** The photo, in the app's folder; samples have none. */
  photo?: string;
  status: "reading" | "done" | "failed";
  shop?: string;
  /** ISO date and time, as printed on the receipt. */
  date?: string;
  total?: number;
  currency?: string;
  category?: string;
  items?: Item[];
  error?: string;
  sample?: true;
}
export interface Data {
  version: 1;
  receipts: Receipt[];
}

/** The app's data: one file in its own folder, written whole, so a crash never leaves half of it. */
export class Store {
  data: Data = { version: 1, receipts: [] };
  constructor(readonly folder: string) {}
  private get file() {
    return join(this.folder, "receipts.json");
  }
  load(): boolean {
    if (!existsSync(this.file)) return false;
    const read = JSON.parse(readFileSync(this.file, "utf8")) as Partial<Data>;
    this.data = { version: 1, receipts: Array.isArray(read.receipts) ? read.receipts : [] };
    return true;
  }
  save(): void {
    mkdirSync(this.folder, { recursive: true });
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.data, null, 2));
    renameSync(`${this.file}.tmp`, this.file);
  }
  find(id: string): Receipt {
    const receipt = this.data.receipts.find((each) => each.id === id);
    if (!receipt) throw new Error("That receipt is gone.");
    return receipt;
  }
}

const day = (offset: number, time: string) => {
  const date = new Date();
  date.setDate(date.getDate() - offset);
  return `${date.toLocaleDateString("sv")}T${time}`;
};

/** What a new app shows until the first real receipt: three, marked as samples. */
export const samples = (): Receipt[] => [
  {
    id: "sample-1",
    status: "done",
    sample: true,
    shop: "Harvest Market",
    date: day(0, "09:41"),
    total: 86.4,
    currency: "USD",
    category: "Groceries",
    items: [
      { name: "Sourdough loaf", price: 6.5 },
      { name: "Free-range eggs 12", price: 8.9 },
      { name: "Olive oil 1L", price: 17 },
      { name: "Apples 1.2kg", price: 7.2 },
      { name: "Coffee beans", price: 21 },
      { name: "Six more items", price: 25.8 },
    ],
  },
  {
    id: "sample-2",
    status: "done",
    sample: true,
    shop: "Little Lane Café",
    date: day(1, "12:15"),
    total: 23.5,
    currency: "USD",
    category: "Eating out",
    items: [
      { name: "Flat white", price: 5 },
      { name: "Avocado toast", price: 15.5 },
      { name: "Orange juice", price: 3 },
    ],
  },
  {
    id: "sample-3",
    status: "done",
    sample: true,
    shop: "City Rail",
    date: day(2, "08:02"),
    total: 50,
    currency: "USD",
    category: "Transport",
    items: [{ name: "Card top-up", price: 50 }],
  },
];
