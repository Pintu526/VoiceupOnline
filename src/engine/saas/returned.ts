import { useEffect, useRef } from "react";
/** Reads again when a person comes back to this window, so what others did meanwhile is there without pressing reload. Never while something is being typed. */
export function useReturned(reload: () => Promise<void>): void {
  const last = useRef(0);
  useEffect(() => {
    last.current = Date.now();
    const back = () => { const at = document.activeElement; if (document.visibilityState !== "visible" || Date.now() - last.current < 3000 || (at && /^(INPUT|TEXTAREA|SELECT)$/.test(at.tagName))) return; last.current = Date.now(); void reload(); };
    document.addEventListener("visibilitychange", back); addEventListener("focus", back); return () => { document.removeEventListener("visibilitychange", back); removeEventListener("focus", back); };
  }, [reload]);
}
