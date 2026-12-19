import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const COLUMNS = ["To do", "Doing", "Done"] as const;
export type Column = (typeof COLUMNS)[number];
export interface Card {
  id: string;
  title: string;
  column: Column;
  tag?: string;
  note?: string;
}
export interface Board {
  id: string;
  name: string;
  cards: Card[];
}
interface Data {
  version: 1;
  current: string;
  boards: Board[];
}

let next = Date.now();
export const newId = () => (next++).toString(36);

/** The boards: one file in the app's own folder. The person's moves and the agent's tools both change it here. */
export class Store {
  data: Data = { version: 1, current: "japan", boards: [sample()] };
  constructor(readonly folder: string) {}
  private get file() {
    return join(this.folder, "board.json");
  }
  load(): void {
    if (!existsSync(this.file)) return this.save();
    const read = JSON.parse(readFileSync(this.file, "utf8")) as Partial<Data>;
    const boards = Array.isArray(read.boards) && read.boards.length ? read.boards : [sample()];
    this.data = { version: 1, current: boards.some((each) => each.id === read.current) ? read.current! : boards[0]!.id, boards };
  }
  save(): void {
    mkdirSync(this.folder, { recursive: true });
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.data, null, 2));
    renameSync(`${this.file}.tmp`, this.file);
  }
  get board(): Board {
    return this.data.boards.find((each) => each.id === this.data.current)!;
  }
  card(id: string): Card {
    const card = this.board.cards.find((each) => each.id === id);
    if (!card) throw new Error(`There is no card ${id} on this board. Read the board again.`);
    return card;
  }
}

export const column = (value: unknown): Column => {
  const found = COLUMNS.find((each) => each.toLowerCase() === String(value).trim().toLowerCase());
  if (!found) throw new Error(`The columns are ${COLUMNS.join(", ")}.`);
  return found;
};

/** A board half done, so a new app shows what a board is for. */
function sample(): Board {
  const card = (title: string, column: Column, tag?: string, note?: string): Card => ({
    id: newId(),
    title,
    column,
    ...(tag ? { tag } : {}),
    ...(note ? { note } : {}),
  });
  return {
    id: "japan",
    name: "Japan in April",
    cards: [
      card("Book the ryokan in Hakone", "To do", "Stay", "Two nights, with an onsen."),
      card("Get a rail pass, or not?", "To do", "Travel"),
      card("Cherry blossom forecast for Kyoto", "To do", "Plan"),
      card("Pocket wifi or eSIM", "To do", "Travel"),
      card("Flights to Tokyo", "Doing", "Travel", "Three options saved."),
      card("Restaurants near Shibuya", "Doing", "Food"),
      card("Renew passport", "Done"),
      card("Pick the dates", "Done"),
      card("Ask for leave", "Done"),
    ],
  };
}
