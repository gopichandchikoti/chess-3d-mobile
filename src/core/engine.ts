import type { Chess, Square } from 'chess.js';
import { restoreChess, viewGame } from './chess';
import type { Difficulty, EngineResult, GameRecord } from './contracts';
export interface SearchRuntime {
  now(): number;
  random(): number;
  yieldControl(): Promise<void>;
}
export const defaultRuntime: SearchRuntime = {
  now: () => performance.now(),
  random: () => Math.random(),
  yieldControl: () => new Promise((resolve) => setTimeout(resolve, 0)),
};
export const SEARCH_LIMITS = {
  easy: { depth: 1, nodes: 128, ms: 150 },
  medium: { depth: 2, nodes: 1800, ms: 700 },
  hard: { depth: 4, nodes: 14000, ms: 1800 },
} as const;
const values = { p: 100, n: 320, b: 335, r: 500, q: 900, k: 0 } as const;
const MATE = 100000;
/** Long enough that a browser's 4 ms minimum timer costs little, short enough to keep a phone screen responsive. */
const SLICE_MS = 12;
interface Context {
  nodes: number;
  started: number;
  resumed: number;
  stopped: boolean;
  signal: AbortSignal;
  difficulty: Difficulty;
  runtime: SearchRuntime;
}
/** Material, activity, pawn advance and king shelter; no claimed playing rating. */
export function evaluate(game: Chess): number {
  let score = 0;
  for (const row of game.board())
    for (const piece of row) {
      if (!piece) continue;
      const file = piece.square.charCodeAt(0) - 97;
      const rank = Number(piece.square[1]) - 1;
      const advance = piece.color === 'w' ? rank : 7 - rank;
      const center = 7 - Math.abs(file - 3.5) - Math.abs(rank - 3.5);
      let position = piece.type === 'p' ? advance * 7 : center * 4;
      if (piece.type === 'k') position = advance < 2 && (file < 3 || file > 4) ? 22 : -advance * 7;
      if (piece.type === 'n' || piece.type === 'b') position += center * 6;
      score += (piece.color === 'w' ? 1 : -1) * (values[piece.type] + position);
    }
  if (game.isCheck()) score += game.turn() === 'w' ? -30 : 30;
  return score * (game.turn() === 'w' ? 1 : -1);
}
/** Reads captures from the notation: chess.js needs about twenty times longer to describe each move in full. */
function orderedMoves(game: Chess): string[] {
  return game
    .moves()
    .map((san) => ({ san, priority: priority(game, san) }))
    .sort((a, b) => b.priority - a.priority || a.san.localeCompare(b.san))
    .map((move) => move.san);
}
const pieceValue = (letter: string): number => values[letter.toLowerCase() as keyof typeof values];
function priority(game: Chess, san: string): number {
  const target = san.match(/x([a-h][1-8])/)?.[1];
  const mover = san.match(/^[KQRBN]/)?.[0] ?? 'p';
  const promotion = san.match(/=([QRBN])/)?.[1];
  // A pawn taken en passant is not on the square its captor moves to.
  const captured = target && (game.get(target as Square)?.type ?? 'p');
  return (
    (captured ? pieceValue(captured) * 10 - pieceValue(mover) : 0) +
    (promotion ? pieceValue(promotion) : 0) +
    (/[+#]$/.test(san) ? 50 : 0)
  );
}
async function negamax(
  game: Chess,
  depth: number,
  alphaStart: number,
  beta: number,
  context: Context,
  ply: number,
): Promise<number> {
  if (context.signal.aborted) throw new Error('Search cancelled.');
  context.nodes += 1;
  const limits = SEARCH_LIMITS[context.difficulty];
  const now = context.runtime.now();
  if (context.nodes >= limits.nodes || now - context.started >= limits.ms) {
    context.stopped = true;
    return evaluate(game);
  }
  if (now - context.resumed >= SLICE_MS) {
    await context.runtime.yieldControl();
    context.resumed = context.runtime.now();
  }
  if (game.isCheckmate()) return -MATE + ply;
  if (game.isStalemate() || game.isInsufficientMaterial() || game.isThreefoldRepetition() || game.isDrawByFiftyMoves())
    return 0;
  if (depth <= 0) return evaluate(game);
  let best = -MATE;
  let alpha = alphaStart;
  for (const san of orderedMoves(game)) {
    game.move(san);
    const score = -(await negamax(game, depth - 1, -beta, -alpha, context, ply + 1));
    game.undo();
    best = Math.max(best, score);
    alpha = Math.max(alpha, score);
    if (alpha >= beta || context.stopped) break;
  }
  return best;
}
/** Original cancellable bounded search, shared unchanged between browser worker and native scheduler. */
export async function search(
  gameRecord: GameRecord,
  difficulty: Difficulty,
  signal: AbortSignal,
  runtime: SearchRuntime = defaultRuntime,
): Promise<EngineResult> {
  if (signal.aborted) throw new Error('Search cancelled.');
  const view = viewGame(gameRecord);
  if (view.outcome || view.legal.length === 0) throw new Error('No legal moves are available.');
  const game = restoreChess(gameRecord);
  const moves = orderedMoves(game);
  const first = moves[0];
  if (!first) throw new Error('No legal moves are available.');
  if (difficulty === 'easy') {
    const weighted = moves.flatMap((move) => Array.from({ length: move.includes('x') ? 3 : 2 }, () => move));
    const random = Math.min(0.999999, Math.max(0, runtime.random()));
    return { move: weighted[Math.floor(random * weighted.length)] ?? first, nodes: moves.length, depth: 1 };
  }
  const started = runtime.now();
  const context: Context = { nodes: 0, started, resumed: started, stopped: false, signal, difficulty, runtime };
  let bestMove = first;
  let completedDepth = 0;
  for (let depth = 1; depth <= SEARCH_LIMITS[difficulty].depth; depth += 1) {
    let bestScore = -Infinity;
    let candidate = bestMove;
    // Trying the previous favorite first gives a high score to beat, so weaker moves are refuted sooner.
    moves.sort((a, b) => Number(b === bestMove) - Number(a === bestMove));
    for (const move of moves) {
      game.move(move);
      const score = -(await negamax(game, depth - 1, -MATE, -bestScore, context, 1));
      game.undo();
      if (score > bestScore) {
        bestScore = score;
        candidate = move;
      }
      if (context.stopped) break;
    }
    if (!context.stopped) {
      bestMove = candidate;
      completedDepth = depth;
    }
    if (bestScore >= MATE - 100 || context.stopped) break;
  }
  if (signal.aborted) throw new Error('Search cancelled.');
  return { move: bestMove, nodes: context.nodes, depth: completedDepth };
}
