import { extension, type StartedSession } from "@pispark/extension";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { brief, plan, write } from "./model.js";
import { Store, sample, type Question } from "./store.js";

/** What each helper is: an agent made for the job, with the browser to search and read, and nothing that writes. */
const RESEARCHER = {
  name: "Researcher",
  description: "Researches one angle of a question on the web.",
  off: ["tool:bash", "tool:edit", "tool:write"],
  resources: { extensions: ["bundled:browser" as const] },
};

/**
 * Research desk: a question is split into three angles, a helper session researches each, live and
 * side by side, and the app's model writes the report from what they found. The code runs the
 * pipeline; the pages only show it. Helpers answer to this code, never to the app's agent.
 */
export default extension((pi, pispark) => {
  let store: Store;
  let ctx: ExtensionContext;
  let closed = false;

  const show = () => {
    if (closed) return;
    const current = store.data.questions.find((each) => each.id === store.data.current) ?? store.data.questions[0];
    pispark.ui.place("session.view", {
      key: "desk",
      title: "Desk",
      component: new URL("./Desk.svelte", import.meta.url),
      props: { question: current, working: store.data.questions.some((each) => !["done", "failed"].includes(each.status)) },
      calls: { ask: askQuestion, retry },
    });
    pispark.ui.place("session.view", {
      key: "past",
      title: "Past questions",
      component: new URL("./Past.svelte", import.meta.url),
      props: {
        questions: store.data.questions.map(({ id, question, asked, status, sample }) => ({ id, question, asked, status, sample })),
        current: current?.id,
      },
      calls: { choose, remove },
    });
  };
  const commit = (question?: Question) => {
    if (closed) return;
    if (question) store.data.current = question.id;
    store.save();
    show();
  };

  /** The pipeline, from wherever the question stands: plan, research, write. A reload picks it up again. */
  async function run(question: Question, helpers?: StartedSession[]) {
    const signal = pispark.signal;
    try {
      if (question.status === "planning") {
        question.angles = (await plan(ctx, question.question, signal)).map((angle) => ({ ...angle, state: "waiting" as const }));
        question.status = "researching";
        commit();
      }
      if (question.status === "researching") {
        helpers ??= await Promise.all(
          question.angles.map(async (angle) => {
            const helper = await pispark.sessions.start({ brief: brief(question.question, angle), title: angle.title, agent: RESEARCHER });
            angle.helper = helper.id;
            angle.session = helper.session;
            angle.state = "working";
            commit();
            return helper;
          }),
        );
        // Each helper's findings show as soon as it answers; the report waits for all of them.
        await Promise.all(
          helpers.map(async (helper, index) => {
            const angle = question.angles[index]!;
            const text = (await helper.wait({ seconds: 60 * 30, signal }).catch(() => undefined))?.answers[helper.id]?.text?.trim();
            angle.state = text ? "done" : "failed";
            angle.findings = text || "This helper found nothing it could use.";
            commit();
          }),
        );
        if (!question.angles.some((angle) => angle.state === "done")) throw new Error("None of the helpers could finish. Try again.");
        question.status = "writing";
        commit();
      }
      if (question.status === "writing") {
        const found = question.angles
          .filter((angle) => angle.state === "done")
          .map((angle) => ({ title: angle.title, text: angle.findings! }));
        question.report = await write(ctx, question.question, found, signal);
        question.status = "done";
        commit();
        await pispark.note(`Report ready: ${question.question.slice(0, 80)}`);
        pispark.log("info", "Wrote a report", { question: question.question.slice(0, 120) });
      }
    } catch (error) {
      if (closed) return;
      question.status = "failed";
      question.error = (error as Error).message;
      pispark.log("error", "A question could not be answered", { error: question.error });
      commit();
    }
  }

  function askQuestion(text: unknown) {
    const words = String(text ?? "").trim();
    if (words.length < 8) throw new Error("Ask a whole question.");
    if (words.length > 600) throw new Error("Keep the question under 600 characters.");
    const question: Question = {
      id: Date.now().toString(36),
      question: words,
      asked: new Date().toISOString(),
      status: "planning",
      angles: [],
    };
    store.data.questions.unshift(question);
    commit(question);
    void run(question);
  }
  function retry(id: unknown) {
    const question = store.find(String(id));
    question.status = question.angles.some((angle) => angle.state === "done") ? "writing" : "planning";
    delete question.error;
    commit(question);
    void run(question);
  }
  function choose(id: unknown) {
    store.find(String(id));
    store.data.current = String(id);
    commit();
  }
  function remove(id: unknown) {
    store.data.questions = store.data.questions.filter((each) => each.id !== id);
    if (store.data.current === id) delete store.data.current;
    commit();
  }

  pi.on("session_start", (_event, context) => {
    ctx = context;
    store = new Store(context.cwd);
    if (!store.load()) {
      store.data.questions = [sample()];
      store.save();
    }
    show();
    // A question under way when the app last closed goes on: its helpers are found again by their ids.
    for (const question of store.data.questions) {
      if (question.status === "researching" && question.angles.every((angle) => angle.helper))
        void run(
          question,
          question.angles.map((angle) => pispark.sessions.get(angle.helper!)),
        );
      else if (question.status === "planning" || question.status === "writing") void run(question);
    }
  });
  pi.on("session_shutdown", () => {
    closed = true;
  });
});
