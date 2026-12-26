import { useEffect, useRef, useState } from "react";
import type { Campaign } from "../types.ts";
import { forgetDraft, keepDraft, keptDraft, withKept, type KeptDraft } from "./keptDraft.ts";

/** A short sign of a long text, enough to see whether the saved campaign is still the one the draft started from. */
const sign = (text: string) => { let sum = 5381; for (let at = 0; at < text.length; at += 1) sum = ((sum * 33) ^ text.charCodeAt(at)) >>> 0; return `${text.length}-${sum}`; };

export function useKeptDraft({ workspace, creating, draft, saved, changed, onUse }: { workspace: string; creating: boolean; draft: Campaign | null; saved: string; changed: boolean; onUse: (draft: Campaign) => void }) {
  const id = draft ? (creating ? "new" : draft.id) : "", basis = creating ? "" : sign(saved);
  const [offer, setOffer] = useState<{ id: string; kept: KeptDraft }>(), first = useRef(""), leaving = useRef(""), latest = useRef(draft); latest.current = draft;
  useEffect(() => {
    if (!id) return;
    first.current = JSON.stringify(latest.current);
    const kept = keptDraft(workspace, id);
    setOffer(kept ? { id, kept } : undefined);
  }, [workspace, id]);
  const open = offer?.id === id ? offer.kept : undefined, text = draft ? JSON.stringify(draft) : "";
  const waiting = Boolean(id && !open && changed && text !== first.current);
  // While an older draft waits for the person's decision, it is not written over.
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => { if (latest.current) keepDraft(workspace, id, latest.current, basis); }, 700);
    return () => window.clearTimeout(timer);
  }, [waiting, text, workspace, id, basis]);
  // Saved: the copy on the device has done its work. A failed save leaves it there.
  useEffect(() => { if (leaving.current && !creating && !changed) { forgetDraft(workspace, leaving.current); leaving.current = ""; } }, [creating, changed, workspace]);
  return {
    kept: open, changedSince: Boolean(open && !creating && open.basis !== basis), onDevice: waiting,
    saving: () => { leaving.current = id; },
    use: () => { if (open && draft) onUse(withKept(draft, open)); setOffer(undefined); },
    drop: () => { forgetDraft(workspace, id); setOffer(undefined); }
  };
}
