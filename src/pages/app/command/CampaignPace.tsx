import { campaignFigures, signatureGoal } from "../../../metrics/campaignFigures";
import { useMemo } from "react";
import type { Campaign, Signer } from "../../../types";
import type { Language } from "../../../i18n/provider";
import { campaignTarget, DAY, INDIA } from "../executiveIntelligence";
import { commandWord } from "./copy";

const dayOf = (value: string) => { const ms = Date.parse(value.slice(0, 10) + "T00:00:00Z"); return Number.isFinite(ms) ? ms : NaN; };

/** One answer on top of the page: how far, how fast, and whether that is enough. Only verified signatures count towards the goal, as on the public page. */
export function CampaignPace({ campaign, signers, now: instant, language, onSetGoal }: {
  campaign: Campaign; signers: readonly Signer[]; now: number; language: Language; onSetGoal: () => void;
}) {
  const w = (key: Parameters<typeof commandWord>[1], values?: Record<string, string | number>) => commandWord(language, key, values);
  const number = (value: number) => Math.round(value).toLocaleString(language === "en" ? "en-IN" : language);
  const date = (ms: number) => new Intl.DateTimeFormat(language === "en" ? "en-IN" : language, { day: "numeric", month: "short", timeZone: "UTC" }).format(ms);
  // The chart counts in days of India: every moment is moved by 5:30, after which a day is a plain date.
  const now = instant + INDIA;
  const facts = useMemo(() => {
    const seen = new Set<string>(); const days = new Map<number, number>(); const counted = campaignFigures(signers, campaign.id, instant); let total = 0;
    for (const signer of signers) {
      if (signer.campaignId !== campaign.id || seen.has(signer.id) || signer.status !== "verified") continue;
      const when = Date.parse(signer.signedAt) + INDIA; if (when > now) continue;
      seen.add(signer.id); total += 1;
      if (!Number.isFinite(when)) continue;
      const day = Math.floor(when / DAY) * DAY; days.set(day, (days.get(day) ?? 0) + 1);
    }
    return { total, days, week: counted.week / 7, all: counted.all, waiting: counted.waiting };
  }, [signers, campaign.id, now, instant]);
  const target = campaignTarget({ ...campaign, goal: signatureGoal(campaign) }, facts.total, instant, INDIA);
  const start = dayOf(campaign.startDate), end = dayOf(campaign.endDate);
  const goal = target.goal;
  const daysLeft = Number.isFinite(end) ? Math.ceil((end + DAY - now) / DAY) : NaN;
  const rate = Number.isFinite(start) && now > start ? facts.total / ((now - start) / DAY) : 0;
  const reach = goal !== null && rate > 0 ? now + Math.max(0, goal - facts.total) / rate * DAY : NaN;
  const early = Number.isFinite(reach) && reach <= end + DAY;
  const verdict = goal === null || !Number.isFinite(end) || !Number.isFinite(start) ? w("noGoal")
    : facts.total >= goal ? w("met") : daysLeft <= 0 ? w("ended") : target.projection === null ? w("tooEarly")
    : early ? w("early", { d: date(reach), n: Math.max(0, Math.floor((end + DAY - reach) / DAY)) })
    : w("late", { n: number(target.projection), r: number(Math.ceil(target.required ?? 0)) });
  const draw = goal !== null && Number.isFinite(start) && Number.isFinite(end) && end > start;
  const W = 640, H = 300, top = 22, bottom = 28;
  const ceiling = draw ? Math.max(goal, facts.total) * 1.06 : 1;
  const x = (ms: number) => Math.max(0, Math.min(W, (ms - start) / (end + DAY - start) * W));
  const y = (value: number) => H - bottom - value / ceiling * (H - top - bottom);
  const points = useMemo(() => {
    if (!draw) return [];
    let sum = 0; for (const [day, count] of facts.days) if (day < start) sum += count;
    const list: [number, number][] = [[start, sum]];
    for (let day = start; day <= now; day += DAY) { sum += facts.days.get(day) ?? 0; list.push([Math.min(day + DAY, now), sum]); }
    return list;
  }, [draw, facts, start, now]);
  const last = points[points.length - 1];
  const line = points.map(([ms, value], i) => `${i ? "L" : "M"}${x(ms).toFixed(1)} ${y(value).toFixed(1)}`).join("");
  return <section className="cc-pace" aria-label={w("chart")}>
    <div className="cc-pace-say">
      <p className="cc-pace-count"><strong>{number(facts.total)}</strong>{goal !== null && <span>{w("ofGoal", { n: number(goal) })}</span>}</p>
      <p className="cc-pace-all">{w("all", { n: number(facts.all), w: number(facts.waiting) })}</p>
      <p className="cc-pace-verdict" data-good={facts.total >= (goal ?? Infinity) || early || undefined}>{verdict}</p>
      <p className="cc-pace-facts">{w("day", { n: number(facts.week) })}{daysLeft > 0 && <><br />{w("left", { n: number(daysLeft) })}</>}</p>
      {!draw && <button type="button" className="secondary-button" onClick={onSetGoal}>{w("goal")}</button>}
    </div>
    {draw && <figure className="cc-pace-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${w("signatures", { n: number(facts.total) })}. ${verdict}`}>
        <line x1="0" x2={W} y1={y(0)} y2={y(0)} className="cc-axis" />
        <line x1="0" x2={W} y1={y(goal)} y2={y(goal)} className="cc-goal" />
        <text x={W} y={y(goal) - 5} textAnchor="end" className="cc-label">{w("goal")} {number(goal)}</text>
        <line x1="0" y1={y(0)} x2={W} y2={y(goal)} className="cc-even" />
        <path d={`${line}L${x(last[0])} ${y(0)}L0 ${y(0)}Z`} className="cc-area" />
        <path d={line} className="cc-line" />
        <circle cx={x(last[0])} cy={y(last[1])} r="6" className="cc-now" />
        <text x="0" y={H - 6} className="cc-label">{date(start)}</text>
        {x(now) > 70 && x(now) < W - 70 && <text x={x(now)} y={H - 6} textAnchor="middle" className="cc-label cc-label-now">{w("today")}</text>}
        <text x={W} y={H - 6} textAnchor="end" className="cc-label">{date(end)}</text>
      </svg>
      <figcaption><span className="cc-key-line" />{w("actual")} <span className="cc-key-even" />{w("needed")}</figcaption>
    </figure>}
  </section>;
}
