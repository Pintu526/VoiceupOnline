import { loadElectoralResolver } from "../../businessOs/electoral/electoralGateway";
import { addressesOwnMla, authoritiesById, authorityOfSigner } from "../../utils/authority";
import { campaignFigures, isVerified } from "../../metrics/campaignFigures";
import { HowCounted, WaysOfSigning } from "../../metrics/HowCounted";
import { useEffect, useState } from "react";
import { Copy, Download, FileText, Printer } from "lucide-react";
import type { AuthorityRule, Campaign, IntegrationSettings, Organization, ScanReviewItem, Signer } from "../../types";
import type { getCampaignMetrics } from "../../lib";
import { buildConstituencyDossierRows, constituencyDossierToCsv } from "../../utils/constituencyDossierCsv";
import { exportCsv } from "../../lib";
import {
  buildCoverLetterText,
  exportPdf,
  exportSignerAppealPdf,
  reportThemeOptions,
  type ReportThemeId
} from "../../pdfExports";
import { Facts, StatusText } from "../../design/kit";
import { RegisterFoot, useRegister } from "../../design/more";
import { Empty } from "../../design/problem";
import { SectionTabs } from "../../ui/SectionTabs";
import { NoCampaignPanel } from "../../ui/NoCampaignPanel";
import {
  getCampaignGeographyMode,
  getCampaignLocationLabels
} from "../../utils/campaign";
import { useTranslation } from "../../i18n/useTranslation";
import { phrase } from "../../i18n/phrases";
import { locationReferenceDisplay } from "../../businessOs/location/persistence/LocationReferenceGovernance.ts";

interface ReportsTabProps {
  activeCampaign: Campaign | undefined;
  campaigns: Campaign[];
  organization: Organization;
  signers: Signer[];
  scanItems: ScanReviewItem[];
  integrations: IntegrationSettings;
  campaignSigners: Signer[];
  metrics: ReturnType<typeof getCampaignMetrics>;
  authorityMatch: { authority: AuthorityRule; score: number } | undefined;
  authorities?: AuthorityRule[];
  dailyTotals: Record<string, number>;
  weeklyTotals: Record<string, number>;
  stateTotals: Record<string, number>;
  districtTotals: Record<string, number>;
  blockTotals: Record<string, number>;
  panchayatTotals: Record<string, number>;
  onUpdateSignerStatus: (signerId: string, status: Signer["status"]) => void;
}

type Part = "summary" | "downloads" | "register";
const themeColours: Record<ReportThemeId, string> = { "government-classic": "Blue, formal", "corporate-executive": "Charcoal and gold", "ngo-professional": "Green", "citizen-petition": "Bright", "international-organization": "Pale blue, formal" };

export function ReportsTab(props: ReportsTabProps) {
  const { t } = useTranslation();
  if (!props.activeCampaign) return <NoCampaignPanel title={t("reports.noCampaign.title")} description={t("reports.noCampaign.description")} />;
  return <Reports {...props} activeCampaign={props.activeCampaign} />;
}

/** What to hand in, and the figures behind it. */
function Reports({
  activeCampaign, campaigns, organization, signers, scanItems, integrations, campaignSigners, authorityMatch, authorities = [],
  weeklyTotals, stateTotals, districtTotals, blockTotals, panchayatTotals, onUpdateSignerStatus
}: ReportsTabProps & { activeCampaign: Campaign }) {
  const { t, language } = useTranslation();
  const say = (english: string) => phrase(language, english);
  const number = (value: number) => value.toLocaleString(`${language}-IN`);
  const [part, setPart] = useState<Part>("downloads");
  const [message, setMessage] = useState("");
  const [theme, setTheme] = useState<ReportThemeId>("government-classic");
  const [level, setLevel] = useState<"state" | "district" | "block" | "panchayat">("district");
  const isGlobal = getCampaignGeographyMode(activeCampaign) === "global";
  const labels = getCampaignLocationLabels(activeCampaign);
  const totals = { state: stateTotals, district: districtTotals, block: blockTotals, panchayat: panchayatTotals };
  const levels = (["state", "district", "block", "panchayat"] as const).filter((item) => !(isGlobal && item === "block"));
  const places = useRegister(Object.entries(totals[level]).sort((a, b) => b[1] - a[1]), ([name]) => name, 12);
  const register = useRegister(campaignSigners, (signer) => `${signer.name} ${signer.phone} ${signer.email} ${signer.district} ${signer.block} ${signer.panchayat}`);
  const verified = campaignFigures(campaignSigners, activeCampaign.id).verified;
  const waiting = scanItems.filter((item) => item.campaignId === activeCampaign.id && item.status === "Needs review").length;
  const others = campaigns.map((campaign) => { const people = signers.filter((signer) => signer.campaignId === campaign.id); return { campaign, total: people.length, verified: people.filter(isVerified).length }; }).sort((a, b) => b.total - a.total).slice(0, 8);
  const most = Math.max(1, ...Object.values(totals[level])), weeks = Object.entries(weeklyTotals).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 8), busiest = Math.max(1, ...weeks.map(([, count]) => count));
  const options = { organization, integrations, theme, alsoTo: authoritiesById(authorities, activeCampaign.secondaryAuthorityIds), copyTo: authoritiesById(authorities, activeCampaign.ccAuthorityIds) };
  // A campaign that addresses MLAs hands in one file for each of them, with the signatures of that constituency.
  const toMlas = addressesOwnMla(activeCampaign, authorities), [, setReady] = useState(false);
  useEffect(() => { let open = true; if (toMlas) void loadElectoralResolver().then((ready) => { if (open) setReady(ready); }); return () => { open = false; }; }, [toMlas]);
  const officeOf = (signer: Signer) => authorityOfSigner(activeCampaign, signer, authorities, authorityMatch?.authority);
  const perMla = new Map<string, { authority: AuthorityRule; signers: Signer[] }>(), unplaced: Signer[] = [];
  if (toMlas) for (const signer of campaignSigners) { const office = officeOf(signer); if (!office) unplaced.push(signer); else perMla.set(office.id, { authority: office, signers: [...(perMla.get(office.id)?.signers ?? []), signer] }); }
  const mlas = useRegister([...perMla.values()].sort((a, b) => b.signers.length - a.signers.length), ({ authority }) => `${authority.name} ${authority.constituencyName ?? ""} ${authority.district}`, 12);
  const place = (signer: Signer, at: "state" | "district" | "block" | "panchayat") => locationReferenceDisplay(signer.locationReference, signer, at).label || signer[at];

  async function copyLetter() {
    const text = buildCoverLetterText(activeCampaign, campaignSigners, authorityMatch?.authority, options);
    try { await navigator.clipboard.writeText(text); setMessage(t("reports.exports.coverCopied")); } catch { setMessage(t("reports.exports.clipboardBlocked")); }
  }

  function downloadConstituencyDossierCsv() {
    const byId = new Map<string, Signer[]>();
    for (const entry of perMla.values()) byId.set(entry.authority.id, entry.signers);
    const rows = buildConstituencyDossierRows(authorities, byId, unplaced);
    const blob = new Blob([constituencyDossierToCsv(rows)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${activeCampaign.slug || "campaign"}-constituency-summary.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMessage(say("Constituency summary CSV downloaded."));
  }

  return (
    <section className="v-run" aria-labelledby="reports-title">
      <header className="v-run-head">
        <h1 id="reports-title">{say("Reports")}</h1>
        <p>{say("The petition file for the authority, and the figures behind it.")}</p>
      </header>
      <Facts label={say("Reports")} items={[
        { label: say("Verified signatures"), value: number(verified), note: `${number(campaignSigners.length)} ${say("signatures in all")}` },
        { label: say("Districts reached"), value: number(Object.keys(districtTotals).length), note: `${number(Object.keys(stateTotals).length)} ${say("states")}` },
        { label: say("Sheets waiting for review"), value: number(waiting), note: waiting ? say("Not in the file until reviewed") : undefined },
        { label: say("Addressed to"), value: <span className="v-fact-text">{authorityMatch ? say(authorityMatch.authority.name) : say("No authority chosen")}</span>, note: options.alsoTo.length + options.copyTo.length ? [options.alsoTo.length ? `${say("also to")} ${number(options.alsoTo.length)}` : "", options.copyTo.length ? `${say("copy to")} ${number(options.copyTo.length)}` : ""].filter(Boolean).join(", ") : undefined }
      ]} />
      <SectionTabs label={say("Parts of reports")} activeTab={part} onChange={(next) => { setPart(next as Part); setMessage(""); }} tabs={[
        { id: "downloads", label: say("Files to hand in") }, { id: "summary", label: say("Figures") }, { id: "register", label: say("Signature register") }
      ]} />
      {message && <p className="success-message" role="status">{message}</p>}

      {part === "downloads" && <div className="v-run-part">
        {campaignSigners.length === 0 && <Empty title={say("Nobody has signed yet")}>{say("You can download the file now, but it will have no names in it.")}</Empty>}
        <ul className="v-rows">
          <li><div><strong>{say("Petition file for the authority (PDF)")}</strong><p>{say("Cover, summary, letter, figures by place and the full signature register, ready to print and hand in.")}</p>
            <label className="v-find v-inline"><span>{say("Look of the file")}</span><select value={theme} onChange={(event) => setTheme(event.target.value as ReportThemeId)}>{reportThemeOptions.map((option) => <option key={option.id} value={option.id}>{t(`reports.themes.${option.id}.name`)}: {say(themeColours[option.id])}</option>)}</select></label></div>
            <button type="button" className="primary-button" onClick={() => exportPdf(activeCampaign, campaignSigners, authorityMatch?.authority, options)}><FileText size={16} aria-hidden="true" /> {say("Download PDF")}</button></li>
          <li><div><strong>{say("Covering letter")}</strong><p>{say("The letter from the file as plain text, for an email or an authority’s website.")}</p></div>
            <button type="button" className="secondary-button" onClick={() => void copyLetter()}><Copy size={16} aria-hidden="true" /> {say("Copy letter")}</button></li>
          <li><div><strong>{say("All signatures as a table (CSV)")}</strong><p>{say("Opens in Excel. It holds names and phone numbers, so keep it private.")}</p></div>
            <button type="button" className="secondary-button" onClick={() => exportCsv(activeCampaign, campaignSigners)}><Download size={16} aria-hidden="true" /> {say("Download CSV")}</button></li>
          <li><div><strong>{say("The figures on paper")}</strong><p>{say("Prints the figures as you see them on this page.")}</p></div>
            <button type="button" className="secondary-button" onClick={() => { setPart("summary"); window.setTimeout(() => window.print(), 300); }}><Printer size={16} aria-hidden="true" /> {say("Print figures")}</button></li>
        </ul>
        {toMlas && <section className="v-mla-files" aria-labelledby="mla-files"><h2 id="mla-files">{say("One file for each MLA")}</h2>
          <p>{say("Each file is addressed to one MLA and holds only the signatures given to that MLA. A signature that was given to another office stays with it.")}</p>
          <div className="v-run-bar" data-start="">
            <button type="button" className="secondary-button" onClick={downloadConstituencyDossierCsv}><Download size={16} aria-hidden="true" /> {say("Download constituency summary (CSV)")}</button>
          </div>
          {perMla.size === 0 ? <Empty title={say("No signature has an MLA yet")}>{say("An online signature keeps its MLA. A paper signature gets one from its block or town.")}</Empty> : <>
            <div className="v-run-bar" data-start=""><label className="v-find"><span>{say("Find by MLA, constituency or district")}</span><input type="search" value={mlas.query} onChange={(event) => mlas.setQuery(event.target.value)} /></label></div>
            <table className="v-run-table"><thead><tr><th>{say("MLA or office")}</th><th>{say("District")}</th><th className="num">{say("Signatures")}</th><th>{say("File")}</th></tr></thead><tbody>{mlas.shown.map(({ authority, signers: own }) => <tr key={authority.id}>
              <th scope="row">{authority.name}</th><td data-label={say("District")}>{authority.district}</td><td className="num" data-label={say("Signatures")}>{number(own.length)}</td>
              <td><button type="button" className="v-quiet" aria-label={`${say("Download PDF")}: ${authority.name}`} onClick={() => exportPdf(activeCampaign, own, authority, { ...options, fileSuffix: authority.constituencyCode ?? authority.id })}>{say("Download PDF")}</button></td></tr>)}</tbody></table>
            <RegisterFoot register={mlas} /></>}
          {unplaced.length > 0 && <p role="note">{number(unplaced.length)} {say("signatures have no MLA yet, because their block or town lies in more than one constituency or is missing. They are in the full petition file.")}</p>}
        </section>}
      </div>}

      {part === "summary" && <div className="v-run-part v-run-pair">
        <section><h2>{say("Where people signed")}</h2>
          <div className="v-run-bar"><label className="v-find"><span>{say("Show by")}</span><select value={level} onChange={(event) => setLevel(event.target.value as typeof level)}>{levels.map((item) => <option key={item} value={item}>{say(labels[item])}</option>)}</select></label></div>
          {places.total === 0 ? <p>{say("No place has been given yet.")}</p> : <><table className="v-run-table" data-pair=""><tbody>{places.shown.map(([name, count]) => <tr key={name}><th scope="row">{name}</th><td className="num"><span className="v-meter"><i style={{ inlineSize: `${Math.round((count / most) * 100)}%` }} /></span> {number(count)}</td></tr>)}</tbody></table><RegisterFoot register={places} /></>}
        </section>
        <section><h2>{say("How people signed")}</h2>
          <WaysOfSigning signers={campaignSigners} campaignId={activeCampaign.id} /><HowCounted />
          <h2 className="v-run-next">{say("Week by week")}</h2>
          <table className="v-run-table" data-pair=""><tbody>{weeks.map(([week, count]) => <tr key={week}><th scope="row">{week}</th><td className="num"><span className="v-meter"><i style={{ inlineSize: `${Math.round((count / busiest) * 100)}%` }} /></span> {number(count)}</td></tr>)}</tbody></table>
          {others.length > 1 && <><h2 className="v-run-next">{say("Your campaigns side by side")}</h2>
            <table className="v-run-table"><thead><tr><th>{say("Campaign")}</th><th className="num">{say("Signatures")}</th><th className="num">{say("Verified")}</th></tr></thead><tbody>{others.map((row) => <tr key={row.campaign.id}><th scope="row">{row.campaign.title}<small>{t(`campaignAdmin.status.${row.campaign.status.toLowerCase()}`) === `campaignAdmin.status.${row.campaign.status.toLowerCase()}` ? row.campaign.status : t(`campaignAdmin.status.${row.campaign.status.toLowerCase()}`)}</small></th><td className="num" data-label={say("Signatures")}>{number(row.total)}</td><td className="num" data-label={say("Verified")}>{number(row.verified)}</td></tr>)}</tbody></table></>}
        </section>
      </div>}

      {part === "register" && <div className="v-run-part">
        {campaignSigners.length === 0 ? <Empty title={say("Nobody has signed yet")}>{say("Share the campaign page or take paper sheets out. Each person appears here as soon as they sign.")}</Empty> : <>
          <div className="v-run-bar" data-start=""><label className="v-find"><span>{say("Find by name, phone or place")}</span><input type="search" value={register.query} onChange={(event) => register.setQuery(event.target.value)} /></label></div>
          {register.total === 0 ? <Empty title={say("Nobody matches")} /> : <>
          <table className="v-run-table"><thead><tr><th>{say("Name")}</th><th>{say("Place")}</th><th>{say("Signed")}</th><th>{say("Status")}</th><th>{say("Letter")}</th></tr></thead>
            <tbody>{register.shown.map((signer) => <tr key={signer.id}>
              <th scope="row">{signer.name || say("No name given")}<small>{[signer.phone, signer.email, signer.telegramHandle].filter(Boolean).join(", ")}</small></th>
              <td data-label={say("Place")}>{[...new Set([isGlobal ? signer.country : "", place(signer, "state"), place(signer, "district"), isGlobal ? "" : place(signer, "block"), place(signer, "panchayat")].filter(Boolean))].join(", ") || say("Not given")}</td>
              <td data-label={say("Signed")}>{new Date(signer.signedAt).toLocaleDateString(`${language}-IN`, { day: "numeric", month: "short", year: "numeric" })}<small>{say(signer.source === "scan" || signer.source === "field" ? "On paper" : "Online")}{signer.reviewerNote ? `, ${signer.reviewerNote}` : ""}</small></td>
              <td data-label={say("Status")}><select aria-label={`${say("Status")}: ${signer.name}`} value={signer.status} onChange={(event) => onUpdateSignerStatus(signer.id, event.target.value as Signer["status"])}>
                <option value="verified">{say("Verified")}</option><option value="pending">{say("Waiting")}</option><option value="duplicate">{say("Signed twice")}</option><option value="rejected">{say("Refused")}</option></select>
                {signer.otpVerified && signer.status !== "verified" && <small>{say("Typed the code, still waiting for a check")}</small>}</td>
              <td><button type="button" className="v-quiet" aria-label={`${say("Download letter")}: ${signer.name}`} onClick={() => exportSignerAppealPdf(activeCampaign, signer, officeOf(signer))}>{say("Download letter")}</button></td>
            </tr>)}</tbody></table>
          <RegisterFoot register={register} /></>}</>}
      </div>}
    </section>
  );
}
