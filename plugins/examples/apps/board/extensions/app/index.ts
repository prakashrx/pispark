import { extension } from "@pispark/extension";
import { Type } from "typebox";
import { COLUMNS, Store, column, newId, type Card } from "./store.js";

/**
 * Board: a task board the person and the app's agent share. One set of functions changes the
 * board; the agent's tools and the person's moves both call them, so what either does shows at
 * once. The board page places PiSpark's own conversation under the board for talking to the agent.
 */
export default extension((pi, pispark) => {
  let store: Store | undefined;
  let closed = false;
  /** What the agent last did, for the line over the conversation, and the card it touched. */
  let last: { text: string; card?: string } | undefined;

  const show = () => {
    if (closed || !store) return;
    pispark.ui.place("session.view", {
      key: "board",
      title: "Board",
      component: new URL("./Board.svelte", import.meta.url),
      props: {
        board: store.board,
        boards: store.data.boards.map(({ id, name }) => ({ id, name })),
        columns: COLUMNS,
        last,
      },
      calls: {
        add: (input) => change((s) => add(s, input as Partial<Card>)),
        move: (input) => change((s) => move(s, input as { card: string; column: string })),
        remove: (id) => change((s) => remove(s, String(id))),
        choose: (id) =>
          change((s) => {
            if (!s.data.boards.some((each) => each.id === id)) throw new Error("That board is gone.");
            s.data.current = String(id);
            last = undefined;
            return "";
          }),
        create: (name) => change((s) => start(s, String(name))),
      },
    });
  };
  const opened = (cwd: string) => {
    if (!store || store.folder !== cwd) {
      store = new Store(cwd);
      store.load();
    }
    return store;
  };
  /** Every change, the person's and the agent's: done, saved, shown. */
  const change = (what: (store: Store) => string, cwd = store?.folder) => {
    const s = opened(cwd!);
    const said = what(s);
    s.save();
    show();
    return said;
  };

  const add = (s: Store, input: Partial<Card>) => {
    const title = String(input.title ?? "").trim();
    if (!title) throw new Error("A card needs a title.");
    const card: Card = {
      id: newId(),
      title: title.slice(0, 120),
      column: input.column ? column(input.column) : "To do",
      ...(input.tag ? { tag: String(input.tag).slice(0, 20) } : {}),
      ...(input.note ? { note: String(input.note).slice(0, 2000) } : {}),
    };
    s.board.cards.push(card);
    return `Added "${card.title}" to ${card.column}`;
  };
  const move = (s: Store, input: { card: string; column: string }) => {
    const card = s.card(input.card);
    card.column = column(input.column);
    // A moved card goes to the end of its column.
    s.board.cards = [...s.board.cards.filter((each) => each !== card), card];
    return `Moved "${card.title}" to ${card.column}`;
  };
  const start = (s: Store, name: string) => {
    const board = { id: newId(), name: name.trim().slice(0, 60) || "New board", cards: [] };
    s.data.boards.push(board);
    s.data.current = board.id;
    last = undefined;
    return `Started the board "${board.name}"`;
  };
  const remove = (s: Store, id: string) => {
    const card = s.card(id);
    s.board.cards = s.board.cards.filter((each) => each !== card);
    return `Removed "${card.title}"`;
  };

  /** The agent's side: the same changes as tools, each answering with what it did. */
  const tool = (
    name: string,
    label: string,
    description: string,
    parameters: ReturnType<typeof Type.Object>,
    run: (s: Store, input: never) => string,
  ) =>
    pi.registerTool({
      name,
      label,
      description,
      parameters,
      async execute(_id, input, _signal, _update, ctx) {
        let card: string | undefined;
        const said = change((s) => {
          const text = run(s, input as never);
          card = (input as { card?: string }).card ?? s.board.cards.at(-1)?.id;
          return text;
        }, ctx.cwd);
        last = { text: said, ...(card ? { card } : {}) };
        show();
        return { content: [{ type: "text", text: said }], details: { said } };
      },
    });

  pi.registerTool({
    name: "board_read",
    label: "Read the board",
    description: "Read the board: every card with its id, column, tag and note.",
    parameters: Type.Object({}),
    async execute(_id, _input, _signal, _update, ctx) {
      const s = opened(ctx.cwd);
      const lines = COLUMNS.flatMap((name) => [
        `## ${name}`,
        ...s.board.cards
          .filter((card) => card.column === name)
          .map((card) => `- ${card.id}: ${card.title}${card.tag ? ` [${card.tag}]` : ""}${card.note ? ` (${card.note})` : ""}`),
      ]);
      return { content: [{ type: "text", text: `Board "${s.board.name}"\n${lines.join("\n")}` }], details: {} };
    },
  });
  tool(
    "board_add",
    "Add a card",
    "Add a card to the board.",
    Type.Object({
      title: Type.String({ maxLength: 120 }),
      column: Type.Optional(Type.String({ description: `One of ${COLUMNS.join(", ")}; To do when left out.` })),
      tag: Type.Optional(Type.String({ maxLength: 20 })),
      note: Type.Optional(Type.String({ maxLength: 2000 })),
    }),
    (s, input: Partial<Card>) => add(s, input),
  );
  tool(
    "board_move",
    "Move a card",
    "Move a card to another column.",
    Type.Object({ card: Type.String({ description: "The card's id" }), column: Type.String({ description: COLUMNS.join(", ") }) }),
    (s, input: { card: string; column: string }) => move(s, input),
  );
  tool(
    "board_update",
    "Change a card",
    "Change a card's title, tag or note.",
    Type.Object({
      card: Type.String({ description: "The card's id" }),
      title: Type.Optional(Type.String({ maxLength: 120 })),
      tag: Type.Optional(Type.String({ maxLength: 20 })),
      note: Type.Optional(Type.String({ maxLength: 2000 })),
    }),
    (s, input: { card: string; title?: string; tag?: string; note?: string }) => {
      const card = s.card(input.card);
      if (input.title?.trim()) card.title = input.title.trim();
      if (input.tag !== undefined) card.tag = input.tag;
      if (input.note !== undefined) card.note = input.note;
      return `Updated "${card.title}"`;
    },
  );
  tool(
    "board_new",
    "Start a board",
    "Start a new, empty board and make it the one shown; the other tools then work on it.",
    Type.Object({ name: Type.String({ maxLength: 60 }) }),
    (s, input: { name: string }) => start(s, input.name),
  );
  tool(
    "board_remove",
    "Remove a card",
    "Remove a card from the board.",
    Type.Object({ card: Type.String() }),
    (s, input: { card: string }) => remove(s, input.card),
  );

  pi.on("session_start", (_event, ctx) => {
    opened(ctx.cwd);
    show();
  });
  pi.on("session_shutdown", () => {
    closed = true;
  });
});
