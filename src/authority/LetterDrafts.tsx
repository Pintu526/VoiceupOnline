import { useCallback, useEffect, useRef, useState } from "react";
import type { AuthorityCommunication } from "../businessOs/authorityCommunications";
import { CampaignCommunicationHub } from "../communication/CampaignCommunicationHub";
import { useAuthorityCommunications } from "../communication/useAuthorityCommunications";
import { useTranslation } from "../i18n/useTranslation";
import type { AuthorityRule, Campaign, Organization } from "../types";
import { authorityWords } from "./copy";
import { engagementPhrase } from "./engagementWords";

/** Letters beside the chosen offices. With the communication service it leads there; without it, drafts can be written, kept and printed. */
export function LetterDrafts({ campaign, organization, authorities, saved, canCommunicate, onOpenCommunication }: {
  campaign: Campaign; organization: Organization; authorities: AuthorityRule[]; saved: boolean; canCommunicate: boolean; onOpenCommunication: () => void;
}) {
  const { language } = useTranslation(), also = (english: string) => engagementPhrase(language, english), w = authorityWords(language);
  const service = useAuthorityCommunications(campaign.id), [drafts, setDrafts] = useState<AuthorityCommunication[]>([]), [open, setOpen] = useState<AuthorityCommunication | "new">();
  const turn = useRef(0);
  const load = useCallback(async () => { const mine = ++turn.current; let found: AuthorityCommunication[] = []; try { found = (await service.list({ status: "draft", limit: 20 })).items.filter((item) => !item.individual); } catch { /* the composer says itself that nothing can be kept */ } if (mine === turn.current) setDrafts(found); }, [service]);
  // Another campaign or workspace: nothing of the earlier one stays open, and its late answers are dropped.
  useEffect(() => () => { turn.current += 1; setDrafts([]); setOpen(undefined); }, [service]);
  const reopen = (id: string) => { const mine = turn.current; void service.get(id).then((found) => { if (mine === turn.current) setOpen(found); }, () => undefined); };
  useEffect(() => { if (saved && !canCommunicate) void load(); }, [saved, canCommunicate, load]);
  return <section className="wide vu-letter-drafts" aria-labelledby="letter-drafts-title"><h4 id="letter-drafts-title">{also("Letters to these offices")}</h4>
    {!saved ? <p>{also("Save the campaign first. Letters use the offices that are saved with it.")}</p>
      : canCommunicate ? <button type="button" className="secondary-button" onClick={onOpenCommunication}>{also("Open letters")}</button> : <>
        <p className="helper-text">{w("trialCan")} {w("trialCannot")}</p>
        {drafts.length > 0 && <><h5>{also("Your drafts")}</h5><ul className="v-rows">{drafts.map((item) => <li key={item.id}><button type="button" className="vu-history-open" onClick={() => reopen(item.id)}>{item.subject}</button><span>{item.authority.name}</span></li>)}</ul></>}
        {open ? <><CampaignCommunicationHub key={open === "new" ? "new" : open.id} draftOnly campaign={campaign} organization={organization} authorities={authorities} draft={open === "new" ? undefined : open} />
          <button type="button" className="secondary-button" onClick={() => { setOpen(undefined); void load(); }}>{also("Close")}</button></>
          : <button type="button" className="secondary-button" onClick={() => setOpen("new")}>{also("Prepare a letter")}</button>}</>}
  </section>;
}
