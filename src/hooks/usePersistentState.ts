import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";

type BrowserStorageKind = "local" | "session" | "memory";

interface PersistentEntry<T> {
  identity: string;
  value: T;
}

function getStorage(kind: BrowserStorageKind): Storage | null {
  if (kind === "memory" || typeof window === "undefined") return null;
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
  storageKind: BrowserStorageKind = "local",
  resolveStorageKey?: () => string
) {
  const initialValueRef = useRef(initialValue);
  const identity = `${storageKind}:${key}`;
  const bindingRef = useRef({ key, storageKind, resolveStorageKey });
  bindingRef.current = { key, storageKind, resolveStorageKey };
  const [entry, setEntry] = useState<PersistentEntry<T>>(() => ({
    identity,
    value: readStoredValue(key, initialValueRef.current, storageKind)
  }));

  const value = entry.identity === identity
    ? entry.value
    : readStoredValue(key, initialValueRef.current, storageKind);

  const setValue: Dispatch<SetStateAction<T>> = useCallback((nextValue) => {
    const binding = bindingRef.current;
    const writeKey = binding.resolveStorageKey?.() ?? binding.key;
    const writeKind = binding.storageKind;
    const writeIdentity = `${writeKind}:${writeKey}`;
    setEntry((current) => {
      const currentValue = current.identity === writeIdentity
        ? current.value
        : readStoredValue(writeKey, initialValueRef.current, writeKind);
      return {
        identity: writeIdentity,
        value: typeof nextValue === "function"
          ? (nextValue as (previous: T) => T)(currentValue)
          : nextValue
      };
    });
  }, []);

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
