import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";

type BrowserStorageKind = "local" | "session";

interface PersistentEntry<T> {
  identity: string;
  value: T;
}

function getStorage(kind: BrowserStorageKind): Storage | null {
  if (typeof window === "undefined") return null;
  return kind === "session" ? window.sessionStorage : window.localStorage;
}

function readStoredValue<T>(key: string, initialValue: T, kind: BrowserStorageKind): T {
  const stored = getStorage(kind)?.getItem(key);
  if (!stored) return initialValue;
  try {
    return JSON.parse(stored) as T;
  } catch {
    return initialValue;
  }
}

export function usePersistentState<T>(
  key: string,
  initialValue: T,
  storageKind: BrowserStorageKind = "local"
) {
  const initialValueRef = useRef(initialValue);
  const identity = `${storageKind}:${key}`;
  const [entry, setEntry] = useState<PersistentEntry<T>>(() => ({
    identity,
    value: readStoredValue(key, initialValueRef.current, storageKind)
  }));

  const value = entry.identity === identity
    ? entry.value
    : readStoredValue(key, initialValueRef.current, storageKind);

  const setValue: Dispatch<SetStateAction<T>> = useCallback((nextValue) => {
    setEntry((current) => {
      const currentValue = current.identity === identity
        ? current.value
        : readStoredValue(key, initialValueRef.current, storageKind);
      return {
        identity,
        value: typeof nextValue === "function"
          ? (nextValue as (previous: T) => T)(currentValue)
          : nextValue
      };
    });
  }, [identity, key, storageKind]);

  useEffect(() => {
    if (entry.identity === identity) return;
    setEntry({ identity, value: readStoredValue(key, initialValueRef.current, storageKind) });
  }, [entry.identity, identity, key, storageKind]);

  useEffect(() => {
    if (entry.identity !== identity) return;
    getStorage(storageKind)?.setItem(key, JSON.stringify(entry.value));
  }, [entry, identity, key, storageKind]);

  useEffect(() => {
    if (storageKind !== "local" || typeof window === "undefined") return undefined;
    const handleStorage = (event: StorageEvent) => {
      if (event.storageArea !== window.localStorage || event.key !== key) return;
      setEntry({ identity, value: readStoredValue(key, initialValueRef.current, storageKind) });
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [identity, key, storageKind]);

  return [value, setValue] as const;
}
