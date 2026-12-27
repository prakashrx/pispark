/** One question on a card: options to choose from, or none for an answer in words. */
export interface Question {
  question: string;
  options?: { label: string; detail?: string; image?: string }[];
  many?: boolean;
  /** The labels of the options the agent recommends. */
  pick?: string[];
}
/** What the person said to one question: the options they chose, a comment, or both. */
export interface Answer {
  chosen: string[];
  comment: string;
}

export const said = (answer?: Answer): boolean => !!answer && (answer.chosen.length > 0 || !!answer.comment.trim());

/** A question with options is settled by choosing; a comment alone asks something back and leaves it open. */
export const settles = (question: Question, answer?: Answer): boolean =>
  question.options?.length ? !!answer?.chosen.length : said(answer);

export const inWords = (answer: Answer): string => [answer.chosen.join(", "), answer.comment.trim()].filter(Boolean).join(". ");

/** The person's message: each answer under its question's number, as they would type it. */
export const asMessage = (answers: Answer[]): string =>
  answers.flatMap((answer, index) => (said(answer) ? [`${index + 1}. ${inWords(answer)}`] : [])).join("\n");

/** The questions in words, for a session that answers instead of a person. */
export const asText = (questions: Question[]): string =>
  questions
    .map(({ question, options = [], many, pick = [] }, index) =>
      [
        `${index + 1}. ${question}${many ? " (one or more)" : ""}`,
        ...options.map(({ label, detail }) => `   - ${label}${pick.includes(label) ? " (recommended)" : ""}${detail ? `: ${detail}` : ""}`),
      ].join("\n"),
    )
    .join("\n");

/** What is wrong with the questions as the agent wrote them, so it can put them right. */
export function problem(questions: Question[]): string | undefined {
  for (const { question, options = [], many, pick = [] } of questions) {
    const labels = options.map((option) => option.label);
    const unknown = pick.find((label) => !labels.includes(label));
    if (labels.length === 1) return `"${question}" has one option; give at least two, or none for an answer in words.`;
    if (new Set(labels).size < labels.length) return `Two options of "${question}" have the same label.`;
    if (unknown !== undefined) return `pick "${unknown}" is not an option of "${question}".`;
    if (pick.length > 1 && !many) return `"${question}" takes one option; pick one, or set many.`;
  }
  return undefined;
}

/** The replies a ```replies block offers: one per line, at most four. */
export const repliesIn = (code: string): string[] =>
  code
    .split("\n")
    .map((line) => line.replace(/^\s*[-*]\s+/, "").trim())
    .filter(Boolean)
    .slice(0, 4);
