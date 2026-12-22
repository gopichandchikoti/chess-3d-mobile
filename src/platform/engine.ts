import { AppState } from 'react-native';
import type { Difficulty, EnginePort, EngineResult, GameRecord } from '../core/contracts';
import { search } from '../core/engine';
import { readEngineResult } from '../core/protocol';

export const nativeEngine: EnginePort = {
  think: async (game, difficulty, signal) => {
    for (;;) {
      const leaving = { away: false };
      try {
        return await searchOnce(game, difficulty, signal, () => {
          leaving.away = true;
        });
      } catch (error) {
        if (!leaving.away || signal.aborted) throw error;
        // Timers pause in the background, so this often runs only after the player is already back.
        await returned(signal);
      }
    }
  },
};

async function searchOnce(
  game: GameRecord,
  difficulty: Difficulty,
  signal: AbortSignal,
  onLeave: () => void,
): Promise<EngineResult> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal.aborted) controller.abort();
  signal.addEventListener('abort', cancel, { once: true });
  const subscription = AppState.addEventListener('change', (state) => {
    if (state !== 'background') return;
    onLeave();
    cancel();
  });
  const timeout = setTimeout(cancel, 4500);
  try {
    const result = await search(game, difficulty, controller.signal);
    const validated = readEngineResult(result, game);
    if (!validated) throw new Error('Engine unavailable.');
    return validated;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', cancel);
    subscription.remove();
  }
}

/** Resolves once the app is on screen, or when the search is no longer wanted. */
function returned(signal: AbortSignal): Promise<void> {
  if (signal.aborted || AppState.currentState !== 'background') return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      subscription.remove();
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'background') finish();
    });
    signal.addEventListener('abort', finish, { once: true });
  });
}
