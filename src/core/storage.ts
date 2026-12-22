import { MAX_PLIES, parseFen, restoreChess } from './chess';
import type { GameRecord, LibraryData, Outcome, Theme } from './contracts';
import { emptyLibrary, isObject, MAX_HISTORY, MAX_STORAGE_LENGTH } from './schema';

export {
  emptyLibrary,
  isObject,
  MAX_HISTORY,
  MAX_STORAGE_LENGTH,
  STORAGE_KEY,
  serialStorage,
  withCurrent,
} from './schema';

function isOutcome(value: unknown): value is Outcome | null {
  if (value === null) return true;
  return (
    isObject(value) &&
    (value.winner === null || value.winner === 'w' || value.winner === 'b') &&
    ['checkmate', 'stalemate', 'material', 'fivefold', 'seventy-five', 'claim', 'agreement', 'resignation'].includes(
      String(value.reason),
    )
  );
}
const isTheme = (value: unknown): value is Theme => value === 'system' || value === 'light' || value === 'dark';
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';
const isLesson = (value: unknown): value is string => typeof value === 'string' && /^lesson-[1-6]$/.test(value);
/** Only validated move histories cross the storage and worker boundaries. Unknown properties are ignored. */
export function readRecord(value: unknown): GameRecord | null {
  if (!isObject(value) || typeof value.id !== 'string' || !/^[a-zA-Z0-9-]{1,80}$/.test(value.id)) return null;
  if (
    typeof value.createdAt !== 'number' ||
    !Number.isFinite(value.createdAt) ||
    value.createdAt < 0 ||
    value.createdAt > 8640000000000000
  )
    return null;
  if (!parseFen(value.initialFen).ok || typeof value.initialFen !== 'string') return null;
  if (
    !Array.isArray(value.moves) ||
    value.moves.length > MAX_PLIES ||
    !value.moves.every((move: unknown) => typeof move === 'string' && move.length <= 16)
  )
    return null;
  if (value.mode !== 'local' && value.mode !== 'robot') return null;
  if (value.difficulty !== 'easy' && value.difficulty !== 'medium' && value.difficulty !== 'hard') return null;
  if (value.human !== 'w' && value.human !== 'b') return null;
  if (!isOutcome(value.outcome)) return null;
  const moves: string[] = value.moves.filter((move: unknown): move is string => typeof move === 'string');
  const record: GameRecord = {
    id: value.id,
    createdAt: value.createdAt,
    initialFen: value.initialFen,
    moves,
    mode: value.mode,
    difficulty: value.difficulty,
    human: value.human,
    outcome: value.outcome,
  };
  try {
    restoreChess(record);
  } catch {
    return null;
  }
  return record;
}
export type StorageIssue = 'corrupt' | 'oversized' | 'unsupported' | 'partial' | null;
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
/** Damage in one stored entry costs only that entry; the 'partial' issue says something was left out. */
export function decodeLibrary(raw: string | null): { data: LibraryData; issue: StorageIssue } {
  const fallback = emptyLibrary();
  if (raw === null) return { data: fallback, issue: null };
  if (raw.length > MAX_STORAGE_LENGTH) return { data: fallback, issue: 'oversized' };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { data: fallback, issue: 'corrupt' };
  }
  if (!isObject(value)) return { data: fallback, issue: 'corrupt' };
  if (value.schemaVersion === 1 && isTheme(value.theme)) {
    return { data: { ...fallback, settings: { ...fallback.settings, theme: value.theme } }, issue: null };
  }
  if (value.schemaVersion !== 2) return { data: fallback, issue: 'unsupported' };
  let dropped = false;
  const keep = <T>(stored: unknown, valid: (stored: unknown) => stored is T, otherwise: T): T => {
    if (valid(stored)) return stored;
    dropped = true;
    return otherwise;
  };
  const settings = isObject(value.settings) ? value.settings : {};
  const current = value.current === null ? null : readRecord(value.current);
  const history = list(value.history)
    .slice(0, MAX_HISTORY)
    .map(readRecord)
    .filter((record): record is GameRecord => record !== null && record.outcome !== null);
  const lessons = list(value.lessons).filter(isLesson);
  const data: LibraryData = {
    schemaVersion: 2,
    settings: {
      theme: keep(settings.theme, isTheme, fallback.settings.theme),
      reducedMotion: keep(settings.reducedMotion, isBoolean, fallback.settings.reducedMotion),
      showLegal: keep(settings.showLegal, isBoolean, fallback.settings.showLegal),
      autoRotate: keep(settings.autoRotate, isBoolean, fallback.settings.autoRotate),
    },
    current,
    history,
    lessons: [...new Set(lessons)],
  };
  const complete =
    Array.isArray(value.history) &&
    history.length === value.history.length &&
    Array.isArray(value.lessons) &&
    lessons.length === value.lessons.length &&
    (current !== null || value.current === null);
  return { data, issue: dropped || !complete ? 'partial' : null };
}
