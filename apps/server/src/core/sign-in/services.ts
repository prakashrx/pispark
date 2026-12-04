/**
 * What PiSpark knows about particular services' sign-ins, as data. A service missing here signs in
 * the plain way: every question shown as its flow asks it.
 */

/**
 * Questions most people answer the same way: shown as a quiet link, answered with `answer` when the
 * person carries on without opening it. Matched by the service and the words of the question.
 */
const QUIET: { service: string; question: RegExp; link: string; answer: string }[] = [
  // Copilot asks for an Enterprise address first; blank means github.com.
  { service: "github-copilot", question: /enterprise/i, link: "Using GitHub Enterprise?", answer: "" },
];

export function quietAnswer(service: string, question: string): { link: string; answer: string } | undefined {
  const found = QUIET.find((q) => q.service === service && q.question.test(question));
  return found ? { link: found.link, answer: found.answer } : undefined;
}
