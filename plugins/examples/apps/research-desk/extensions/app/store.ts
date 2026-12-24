import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface Angle {
  title: string;
  focus: string;
  /** The helper researching it: its handle (`session-1`), to find it again after a reload. */
  helper?: string;
  /** The helper's real id, for the page to show it. */
  session?: string;
  state: "waiting" | "working" | "done" | "failed";
  findings?: string;
}
export interface Question {
  id: string;
  question: string;
  asked: string;
  status: "planning" | "researching" | "writing" | "done" | "failed";
  angles: Angle[];
  report?: string;
  error?: string;
  sample?: true;
}
interface Data {
  version: 1;
  current?: string;
  questions: Question[];
}

/** The desk's questions and reports: one file in the app's own folder, written whole. */
export class Store {
  data: Data = { version: 1, questions: [] };
  constructor(readonly folder: string) {}
  private get file() {
    return join(this.folder, "desk.json");
  }
  load(): boolean {
    if (!existsSync(this.file)) return false;
    const read = JSON.parse(readFileSync(this.file, "utf8")) as Partial<Data>;
    this.data = { version: 1, current: read.current, questions: Array.isArray(read.questions) ? read.questions : [] };
    return true;
  }
  save(): void {
    mkdirSync(this.folder, { recursive: true });
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.data, null, 2));
    renameSync(`${this.file}.tmp`, this.file);
  }
  find(id: string): Question {
    const question = this.data.questions.find((each) => each.id === id);
    if (!question) throw new Error("That question is gone.");
    return question;
  }
}

/** A finished question, so a new desk has something to read before the first real one. */
export const sample = (): Question => ({
  id: "sample",
  sample: true,
  question: "Is a heat pump worth it for a small house in a mild climate?",
  asked: new Date().toISOString(),
  status: "done",
  angles: [
    {
      title: "Running costs",
      focus: "What it costs to run compared with gas or electric heaters",
      state: "done",
      findings:
        "- Heat pumps deliver about three to four units of heat per unit of electricity in mild winters [1].\n- Against gas, running costs are typically 30–45% lower at recent prices [2].",
    },
    {
      title: "Upfront and payback",
      focus: "Installed price, rebates and how long it takes to pay back",
      state: "done",
      findings:
        "- Installation is the largest cost in the decision [3].\n- With a rebate, payback is often five to eight years; without one, nine to twelve [3].",
    },
    {
      title: "Comfort and catches",
      focus: "Noise, sizing, insulation and what owners report",
      state: "done",
      findings:
        "- Owners mention outdoor-unit noise and the need for decent insulation first [4].\n- Oversizing is the most common mistake [4].",
    },
  ],
  report: `## Probably yes, if the house is insulated and a rebate applies

In a mild climate a heat pump does its best work: it runs efficiently most of the year and costs less to run than gas [1][2]. The catch is the upfront price, which a rebate roughly halves [3].

### Running costs
Expect running costs about 30–45% below gas at recent prices, with three to four units of heat for each unit of electricity [1][2].

### Upfront and payback
The installed price is the biggest number. With a rebate, payback lands at five to eight years; without one, nine to twelve [3].

### Comfort and catches
Insulate first, size it properly (oversizing is common), and place the outdoor unit away from bedrooms [4].

### Sources
1. Heat pump systems: an energy agency's guide
2. A utility regulator's tariff comparison
3. An installer price guide
4. A building guide on sizing heat pumps

*This is a sample. Ask your own question above.*`,
});
