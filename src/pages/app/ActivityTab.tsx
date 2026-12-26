import { useMemo, useState } from "react";
import type { AuditLogEntry, Campaign } from "../../types";
import { useTranslation } from "../../i18n/useTranslation";
import { phrase } from "../../i18n/phrases";
import { Empty } from "../../design/problem";
import { indiaDay } from "../../utils/indiaDay";

const kinds = ["campaign", "scan", "location", "access"] as const;
type Kind = (typeof kinds)[number] | "other";
const kindWords: Record<Kind, string> = { campaign: "Campaigns", scan: "Paper sheets", location: "Places", access: "People and access", other: "Other" };
export const kindOf = (action: unknown): Kind => { const start = String(action ?? "").split(".")[0]; return start === "campaign" ? "campaign" : start === "scan" || start === "paper" ? "scan" : start === "location" ? "location" : /^(access|admin|user|auth|coordinator|member|role)/.test(start) ? "access" : "other"; };
const gone = (action: unknown) => /deleted|archived|removed|revoked/.test(String(action ?? ""));
const cell = (value: string) => `"${(/^[=+\-@\t\r]/.test(value) ? `'${value}` : value).replace(/"/g, '""')}"`;

/** What was done in this workspace, newest first, by day. */
export function ActivityTab({ auditLogs, campaigns = [] }: { auditLogs: AuditLogEntry[]; campaigns?: readonly Pick<Campaign, "id" | "title">[] }) {
  const { t, language } = useTranslation(), say = (english: string) => phrase(language, english), locale = `${language}-IN`;
  const [words, setWords] = useState(""), [kind, setKind] = useState<Kind | "all" | "gone">("all"), [most, setMost] = useState(50);
  const sorted = useMemo(() => [...auditLogs].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)), [auditLogs]);
  const name = (id?: string) => campaigns.find((campaign) => campaign.id === id)?.title;
  const found = sorted.filter((entry) => (kind === "all" || (kind === "gone" ? gone(entry.action) : kindOf(entry.action) === kind)) && (!words.trim() || `${entry.description} ${entry.actor} ${name(entry.campaignId) ?? ""}`.toLowerCase().includes(words.trim().toLowerCase())));
  const there = kinds.filter((key) => sorted.some((entry) => kindOf(entry.action) === key)), today = indiaDay(), before = indiaDay(Date.now() - 864e5);
  const days = new Map<string, AuditLogEntry[]>(); for (const entry of found.slice(0, most)) { const day = indiaDay(Date.parse(entry.createdAt)); days.set(day, [...(days.get(day) ?? []), entry]); }
  const heading = (day: string) => day === today ? say("Today") : day === before ? say("Yesterday") : new Date(`${day}T12:00:00+05:30`).toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long", year: day.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric", timeZone: "Asia/Kolkata" });
  const download = () => { const rows = [["when", "what", "who", "campaign", "kind"], ...found.map((entry) => [entry.createdAt, entry.description, entry.actor, name(entry.campaignId) ?? entry.campaignId ?? "", String(entry.action)])]; const link = document.createElement("a"); link.href = URL.createObjectURL(new Blob([`\ufeff${rows.map((row) => row.map(cell).join(",")).join("\r\n")}`], { type: "text/csv" })); link.download = "voiceup-activity.csv"; link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 5000); };
  return <section className="page-stack v-activity"><div><h2>{t("workspace.activity.title")}</h2><p>{say("What was done here, by whom and when")}</p></div>
    {!sorted.length ? <Empty title={t("workspace.activity.emptyTitle")}>{t("workspace.activity.emptyHelp")}</Empty> : <>
      <div className="v-run-ways"><label>{say("Find in the activity")}<input type="search" value={words} maxLength={80} onChange={(event) => setWords(event.target.value)} /></label>
        <label>{say("Kind")}<select value={kind} onChange={(event) => setKind(event.target.value as Kind | "all" | "gone")}><option value="all">{say("Everything")}</option>{there.map((key) => <option key={key} value={key}>{say(kindWords[key])}</option>)}{sorted.some((entry) => kindOf(entry.action) === "other") && <option value="other">{say("Other")}</option>}{sorted.some((entry) => gone(entry.action)) && <option value="gone">{say("Removed or archived")}</option>}</select></label>
        <button type="button" className="secondary-button" disabled={!found.length} onClick={download}>{say("Download this list")}</button></div>
      {!found.length ? <div className="v-empty" role="status"><h3>{say("Nothing here matches.")}</h3><button type="button" className="secondary-button" onClick={() => { setWords(""); setKind("all"); }}>{say("Show everything again")}</button></div>
        : [...days].map(([day, entries]) => <section key={day}><h3>{heading(day)}</h3><ol>{entries.map((entry) => <li key={entry.id} data-gone={gone(entry.action) || undefined}>
          <time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}</time>
          <div><strong>{entry.description}</strong><span>{[entry.actor, name(entry.campaignId)].filter(Boolean).join(" · ")}</span></div></li>)}</ol></section>)}
      {found.length > most && <button type="button" className="secondary-button" onClick={() => setMost(most + 50)}>{say("Show more")}</button>}</>}
  </section>;
}
