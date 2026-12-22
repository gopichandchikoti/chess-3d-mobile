import type { AppStateStatus } from 'react-native';
import { AppState } from 'react-native';
import { createGame } from '../core/chess';
import type { EngineResult } from '../core/contracts';
import { search } from '../core/engine';
import { nativeEngine } from './engine';

jest.mock('../core/engine', () => ({ search: jest.fn() }));
const game = createGame('native-engine', 0, 'robot', 'hard');
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});
it('checks native results and always releases its AppState subscription', async () => {
  const remove = jest.fn();
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove });
  jest.mocked(search).mockResolvedValue({ move: 'e4', nodes: 1, depth: 1 });
  expect(await nativeEngine.think(game, 'easy', new AbortController().signal)).toEqual({
    move: 'e4',
    nodes: 1,
    depth: 1,
  });
  jest.mocked(search).mockResolvedValueOnce({ move: 'e5', nodes: 1, depth: 1 });
  await expect(nativeEngine.think(game, 'medium', new AbortController().signal)).rejects.toThrow('unavailable');
  expect(remove).toHaveBeenCalledTimes(2);
});
it('cancels on caller abort, a stale pre-abort and the watchdog', async () => {
  jest.mocked(search).mockImplementation(async (_game, _difficulty, signal) => {
    if (signal.aborted) throw new Error('cancelled');
    return new Promise<EngineResult>((_resolve, reject) =>
      signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true }),
    );
  });
  const cancelled = new AbortController();
  cancelled.abort();
  await expect(nativeEngine.think(game, 'hard', cancelled.signal)).rejects.toThrow('cancelled');
  const caller = new AbortController();
  const pending = nativeEngine.think(game, 'hard', caller.signal);
  const rejection = expect(pending).rejects.toThrow('cancelled');
  caller.abort();
  await rejection;
  jest.useFakeTimers();
  const timed = nativeEngine.think(game, 'hard', new AbortController().signal);
  const failure = expect(timed).rejects.toThrow('cancelled');
  await jest.advanceTimersByTimeAsync(4500);
  await failure;
});

describe('when the player leaves during the robot turn', () => {
  const listeners = new Set<(state: AppStateStatus) => void>();
  const change = (state: AppStateStatus) => {
    Object.defineProperty(AppState, 'currentState', { configurable: true, value: state });
    for (const listener of [...listeners]) listener(state);
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const failures: (() => void)[] = [];
  beforeEach(() => {
    listeners.clear();
    failures.length = 0;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_name, listener) => {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    });
    // Like the real search, a cancelled one fails only when its next timer runs.
    jest
      .mocked(search)
      .mockReset()
      .mockImplementationOnce(
        (_game, _difficulty, signal) =>
          new Promise<EngineResult>((_resolve, reject) =>
            signal.addEventListener('abort', () => failures.push(() => reject(new Error('cancelled')))),
          ),
      )
      .mockResolvedValue({ move: 'e4', nodes: 1, depth: 1 });
  });
  afterEach(() => change('active'));

  it('answers after they return, even when Android held the cancelled search until then', async () => {
    const pending = nativeEngine.think(game, 'hard', new AbortController().signal);
    change('background');
    change('active');
    failures[0]?.();
    await expect(pending).resolves.toMatchObject({ move: 'e4' });
    expect(listeners.size).toBe(0);
  });
  it('waits while they are away and searches again when they return', async () => {
    const pending = nativeEngine.think(game, 'hard', new AbortController().signal);
    change('background');
    failures[0]?.();
    await settle();
    expect(search).toHaveBeenCalledTimes(1);
    change('active');
    await expect(pending).resolves.toMatchObject({ move: 'e4' });
    expect(listeners.size).toBe(0);
  });
  it('keeps thinking behind Control Center or a call banner on iPhone', async () => {
    void nativeEngine.think(game, 'hard', new AbortController().signal);
    change('inactive');
    await settle();
    expect(failures).toHaveLength(0);
  });
  it('gives up when the game is closed while they are away', async () => {
    const caller = new AbortController();
    const pending = expect(nativeEngine.think(game, 'hard', caller.signal)).rejects.toThrow();
    change('background');
    failures[0]?.();
    await settle();
    jest.mocked(search).mockRejectedValue(new Error('cancelled'));
    caller.abort();
    await pending;
    expect(listeners.size).toBe(0);
  });
});
