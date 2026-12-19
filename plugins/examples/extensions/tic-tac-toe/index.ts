import { extension, type Placed } from "@pispark/extension";
import { Type } from "typebox";

type Cell = "X" | "O" | "";
const LINES = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
];
const winner = (board: Cell[]) =>
  LINES.map(([a, b, c]) => board[a!] && board[a!] === board[b!] && board[a!] === board[c!] && board[a!]).find(Boolean) || "";

/**
 * A whole view beside the conversation: you play X by clicking, the agent plays O with a tool. Both
 * go through `play`, one function for the person and the agent. `/tictactoe` starts a game and asks
 * for the view to be shown; the badge says when it is your turn while the view is closed.
 */
export default extension((pi, pispark) => {
  let board: Cell[] = Array(9).fill("");
  let view: Placed | undefined;

  const state = () => {
    const won = winner(board);
    const full = board.every(Boolean);
    const turn = won || full ? "" : board.filter(Boolean).length % 2 ? "O" : "X";
    return { board, won, full, turn };
  };
  const show = () => {
    const now = state();
    view?.update({ props: now, badge: now.turn === "X" ? "Your go" : 0 });
  };
  const play = (cell: number, as: "X" | "O") => {
    const now = state();
    if (now.turn !== as) throw new Error(now.turn ? `It is ${now.turn}'s turn.` : "The game is over. Start a new one.");
    if (!Number.isInteger(cell) || cell < 0 || cell > 8 || board[cell]) throw new Error("That square is taken.");
    board[cell] = as;
    pi.appendEntry("tictactoe", { board });
    show();
    return state();
  };
  const restart = () => {
    board = Array(9).fill("");
    pi.appendEntry("tictactoe", { board });
    show();
  };

  // Tools are registered when the extension loads, so an agent's page lists them without a session.
  pi.registerTool({
    name: "tictactoe_move",
    label: "Play",
    description: "Play O on the tic-tac-toe board. Squares are 0–8, left to right, top to bottom.",
    parameters: Type.Object({ cell: Type.Integer({ minimum: 0, maximum: 8 }) }),
    async execute(_id, { cell }) {
      const now = play(cell, "O");
      const text = now.won ? `${now.won} wins.` : now.full ? "A draw." : `Played ${cell}. Board: ${board.map((c) => c || "·").join("")}`;
      return { content: [{ type: "text", text }], details: now };
    },
  });

  pi.registerCommand("tictactoe", {
    description: "Start a game of tic-tac-toe",
    handler: async () => {
      restart();
      view?.ask(); // shows the view, if the person is looking at the session
    },
  });

  pi.on("session_start", (_event, ctx) => {
    const saved = ctx.sessionManager.getBranch().findLast((entry) => entry.type === "custom" && entry.customType === "tictactoe");
    if (saved?.type === "custom") board = (saved.data as { board: Cell[] }).board;
    view = pispark.ui.place("session.view", {
      key: "tictactoe",
      title: "Tic-tac-toe",
      component: new URL("./Board.svelte", import.meta.url),
      props: state(),
      calls: {
        play: (cell) => {
          const now = play(Number(cell), "X");
          // The agent's turn is a real turn: the session works, and can be stopped, as for a message.
          if (now.turn === "O") pi.sendUserMessage(`I played square ${cell}. Your move: use tictactoe_move.`);
          return now;
        },
        restart,
      },
    });
    show();
  });
});
