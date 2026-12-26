import { campaignFigures } from "../../metrics/campaignFigures";
import { useMemo } from "react";
import type { Signer } from "../../types";
import { useTranslation } from "../../i18n/useTranslation";
import { phrase } from "../../i18n/phrases";

const onPaper = (signer: Signer) => signer.source === "scan" || signer.source === "field";
/** The Monday the signature's week began, or "" where the record has no date. */
function weekStart(raw?: string): string {
  const at = new Date(raw ?? "");
  if (Number.isNaN(at.getTime())) return "";
  const day = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() || 7) - 1));
  return day.toISOString().slice(0, 10);
}

/** Where signatures come from and how each week went, counted from the campaign's own records. */
export function GrowthFunnelCohortsPanel({ campaignSigners }: { campaignSigners: Signer[] }) {
  const { language } = useTranslation();
  const say = (english: string) => phrase(language, english);
  const number = (value: number) => value.toLocaleString(`${language}-IN`);
  const total = campaignSigners.length;
  const sources = useMemo(() => {
    const f = campaignFigures(campaignSigners, campaignSigners[0]?.campaignId);
    return [
      ["Verified", f.verified], ["Online", f.online], ["Field team", f.team], ["On paper", f.paper],
      ["Invited by a supporter", f.invited], ["Phone number proved", campaignSigners.filter((s) => s.phoneOwnershipVerified === true).length]
    ] as const;
  }, [campaignSigners, total]);
  const weeks = useMemo(() => {
    const map = new Map<string, { week: string; total: number; verified: number; paper: number; invited: number }>();
    for (const s of campaignSigners) {
      const week = weekStart(s.signedAt), row = map.get(week) ?? { week, total: 0, verified: 0, paper: 0, invited: 0 };
      row.total += 1;
      if (s.status === "verified") row.verified += 1;
      if (onPaper(s)) row.paper += 1;
      if (s.referredBy) row.invited += 1;
      map.set(week, row);
    }
    return [...map.values()].sort((a, b) => b.week.localeCompare(a.week)).slice(0, 8);
  }, [campaignSigners]);
  const most = Math.max(1, ...weeks.map((row) => row.total));

  return (
    <div className="v-run-pair">
      <section><h2>{say("Where signatures come from")}</h2>
        <table className="v-run-table" data-pair=""><thead className="v-hide"><tr><th>{say("Group")}</th><th>{say("People")}</th></tr></thead>
          <tbody>{sources.map(([label, count]) => { const share = total ? Math.round((count / total) * 100) : 0; return <tr key={label}><th scope="row">{say(label)}</th>
            <td className="num"><span className="v-meter"><i style={{ inlineSize: `${share}%` }} /></span> {number(count)} ({number(share)}%)</td></tr>; })}</tbody></table></section>
      <section><h2>{say("Week by week")}</h2>
        <table className="v-run-table"><thead><tr><th>{say("Week starting")}</th><th className="num">{say("Signatures")}</th><th className="num">{say("Verified")}</th><th className="num">{say("On paper")}</th><th className="num">{say("Invited")}</th></tr></thead>
          <tbody>{weeks.map((row) => <tr key={row.week}><th scope="row">{row.week ? new Date(row.week).toLocaleDateString(`${language}-IN`, { day: "numeric", month: "short", timeZone: "UTC" }) : say("No date")}</th>
            <td className="num" data-label={say("Signatures")}><span className="v-meter"><i style={{ inlineSize: `${Math.round((row.total / most) * 100)}%` }} /></span> {number(row.total)}</td>
            <td className="num" data-label={say("Verified")}>{number(row.verified)}</td><td className="num" data-label={say("On paper")}>{number(row.paper)}</td><td className="num" data-label={say("Invited")}>{number(row.invited)}</td></tr>)}</tbody></table></section>
    </div>
  );
}
