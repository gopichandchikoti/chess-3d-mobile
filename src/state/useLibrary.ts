import { useCallback, useEffect, useState } from 'react';
import { copy } from '../core/content';
import type { LibraryData, StringStorage } from '../core/contracts';
import { emptyLibrary } from '../core/schema';
import type { StorageIssue } from '../core/storage';
import { decodeLibrary } from '../core/storage';

const warnings: Record<NonNullable<StorageIssue>, string> = {
  corrupt: copy.corrupt,
  oversized: copy.corrupt,
  partial: copy.partial,
  unsupported: copy.newerData,
};
export function useLibrary(storage: StringStorage) {
  const [data, setData] = useState<LibraryData>(emptyLibrary);
  const [ready, setReady] = useState(false);
  const [dirty, setDirty] = useState(false);
  // Saves that could not be read, or belong to a newer version, must survive this session unchanged.
  const [locked, setLocked] = useState(false);
  const [storageError, setStorageError] = useState('');
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const raw = await storage.get();
        if (!active) return;
        const decoded = raw === null ? { data: emptyLibrary(), issue: null } : decodeLibrary(raw);
        if (!active) return;
        setData(decoded.data);
        setLocked(decoded.issue === 'unsupported');
        setStorageError(decoded.issue ? warnings[decoded.issue] : '');
        setReady(true);
      } catch {
        if (active) {
          setLocked(true);
          setStorageError(copy.storageError);
          setReady(true);
        }
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [storage]);
  useEffect(() => {
    if (!ready || !dirty || locked) return;
    let active = true;
    storage.set(JSON.stringify(data)).then(
      () => {
        if (active) setStorageError('');
      },
      () => {
        if (active) setStorageError(copy.storageError);
      },
    );
    return () => {
      active = false;
    };
  }, [data, dirty, locked, ready, storage]);
  const update = useCallback((change: (current: LibraryData) => LibraryData) => {
    setDirty(true);
    setData(change);
  }, []);
  const reset = useCallback(async () => {
    try {
      await storage.remove();
      setDirty(false);
      setLocked(false);
      setData(emptyLibrary());
      setStorageError('');
    } catch {
      setStorageError(copy.storageError);
    }
  }, [storage]);
  return { data, ready, update, reset, storageError };
}
