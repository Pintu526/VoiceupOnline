import type { Signer } from "../types";
import { phrase } from "../i18n/phrases";
import { useTranslation } from "../i18n/useTranslation";
import { campaignFigures } from "./campaignFigures";

/** The same table wherever ways of signing are shown: it always adds up to the total beside it. */
export function WaysOfSigning({ signers, campaignId }: { signers: readonly Signer[]; campaignId?: string }) {
  const { language } = useTranslation(), say = (english: string) => phrase(language, english), n = (value: number) => value.toLocaleString(`${language}-IN`);
  const f = campaignFigures(signers, campaignId);
  const rows: [string, string, number, number][] = [["Online", "Signed on the public page", f.verifiedOnline, f.online], ["Field team", "Collected by the field team", f.verifiedTeam, f.team], ["On paper", "Read from paper sheets", f.verifiedPaper, f.paper]];
  if (f.other) rows.push(["Not recorded", "Older records without a way of signing", f.verifiedOther, f.other]);
  return <table className="v-run-table v-ways"><thead><tr><th>{say("Way of signing")}</th><th className="num">{say("Verified")}</th><th className="num">{say("All signatures")}</th></tr></thead>
    <tbody>{rows.map(([name, note, verified, all]) => <tr key={name}><th scope="row">{say(name)}<small>{say(note)}</small></th><td className="num" data-label={say("Verified")}>{n(verified)}</td><td className="num" data-label={say("All signatures")}>{n(all)}</td></tr>)}
      <tr data-total=""><th scope="row">{say("Total")}</th><td className="num" data-label={say("Verified")}><strong>{n(f.verified)}</strong></td><td className="num" data-label={say("All signatures")}><strong>{n(f.all)}</strong></td></tr></tbody></table>;
}

/** What each figure means, in the same words on every screen. */
export function HowCounted({ forecast = false }: { forecast?: boolean }) {
  const { language } = useTranslation(), say = (english: string) => phrase(language, english);
  const words: [string, string][] = [
    ["All signatures", "Every record in this campaign, checked or not. Verified, waiting, signed twice and refused add up to it."],
    ["Verified", "Passed the check this campaign asks for. Only these count towards the goal, here and on the public page."],
    ["Online, field team, paper", "Online: the person signed on the public page. Field team: a collector entered it. Paper: read from a photographed sheet. Each signature is in exactly one."],
    ["Days and periods", "A day begins at midnight in India. The last 7 days are today and the six days before it."]
  ];
  if (forecast) words.push(["Forecast", "A calculation, never a count: the verified signatures so far, carried on at the average pace since the start."]);
  return <details className="v-how"><summary>{say("How these figures are counted")}</summary><dl>{words.map(([name, meaning]) => <div key={name}><dt>{say(name)}</dt><dd>{say(meaning)}</dd></div>)}</dl></details>;
}
