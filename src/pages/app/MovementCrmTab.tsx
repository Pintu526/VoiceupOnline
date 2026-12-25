import { Fragment, useMemo, useState } from "react";
import type { AuthorityRule, Campaign, ScanReviewItem, Signer } from "../../types";
import { Facts, StatusText } from "../../design/kit";
import { RegisterFoot, useRegister } from "../../design/more";
import { Empty } from "../../design/problem";
import { SectionTabs } from "../../ui/SectionTabs";
import { useTranslation } from "../../i18n/useTranslation";
import { phrase } from "../../i18n/phrases";
import { isAppointedCoordinator, isVerifiedSupporter } from "../../businessOs/geography/GeographicIntelligenceModel";
import {
  canonicalFirstLocationLabel,
  locationReferenceDisplay
} from "../../businessOs/location/persistence/LocationReferenceGovernance.ts";

interface MovementCrmTabProps {
  campaigns: Campaign[];
  activeCampaign: Campaign | undefined;
  signers: Signer[];
  campaignSigners: Signer[];
  scanItems: ScanReviewItem[];
  authorities: AuthorityRule[];
  onOpenOrganise?: () => void;
}

type Part = "people" | "groups" | "places";
const daysAgo = (value: string) => { const at = new Date(value).getTime(); return Number.isNaN(at) ? Infinity : Math.floor((Date.now() - at) / 86_400_000); };
const onPaper = (signer: Signer) => signer.source === "scan" || signer.source === "field";
const district = (signer: Signer) => locationReferenceDisplay(signer.locationReference, signer, "district");
const mayWrite = (signer: Signer) => signer.noOngoingCommunications !== true && (signer.smsConsent === true || signer.whatsappConsent === true);

/** Everyone who signed. Every figure is counted from their records; nothing here is a score or an estimate. */
export function MovementCrmTab({ campaigns, activeCampaign, signers, campaignSigners, onOpenOrganise }: MovementCrmTabProps) {
  const { language } = useTranslation();
  const say = (english: string) => phrase(language, english);
  const [part, setPart] = useState<Part>("people");
  const [group, setGroup] = useState("all");
  const [open, setOpen] = useState("");
  const people = activeCampaign ? campaignSigners : signers;

  const campaignsOf = useMemo(() => {
    const byPhone = new Map<string, Set<string>>();
    for (const signer of signers) if (signer.phone) byPhone.set(signer.phone, (byPhone.get(signer.phone) ?? new Set()).add(signer.campaignId));
    return (signer: Signer) => [...(byPhone.get(signer.phone) ?? new Set([signer.campaignId]))];
  }, [signers]);
  const groups = useMemo(() => {
    const all: ReadonlyArray<readonly [id: string, label: string, test: (signer: Signer) => boolean]> = [
      ["all", "Everyone", () => true],
      ["verified", "Verified", isVerifiedSupporter],
      ["waiting", "Not verified yet", (signer) => !isVerifiedSupporter(signer)],
      ["new", "Signed this week", (signer) => daysAgo(signer.signedAt) < 7],
      ["old", "Signed more than 30 days ago", (signer) => daysAgo(signer.signedAt) > 30],
      ["online", "Signed online", (signer) => signer.source === "online"],
      ["paper", "Signed on paper", onPaper],
      ["again", "Signed more than one campaign", (signer) => campaignsOf(signer).length > 1],
      ["messages", "Agreed to receive messages", mayWrite],
      ["help", "Offered to help", (signer) => signer.volunteerInterest === true],
      ["coordinate", "Asked to be a coordinator", (signer) => Boolean(signer.coordinatorApplication)]
    ];
    return all.map(([id, label, test]) => ({ id, label, test, count: people.filter(test).length }));
  }, [people, campaignsOf]);
  const rows = useMemo(() => people.filter(groups.find((item) => item.id === group)?.test ?? (() => true))
    .sort((a, b) => new Date(b.signedAt).getTime() - new Date(a.signedAt).getTime()), [people, groups, group]);
  const register = useRegister(rows, (signer) => [signer.name, signer.phone, signer.email, canonicalFirstLocationLabel(signer)].join(" "));
  const places = useMemo(() => {
    const found = new Map<string, { label: string; people: Signer[] }>();
    for (const signer of people) {
      const at = district(signer), row = found.get(at.groupingKey) ?? { label: at.label, people: [] };
      row.people.push(signer);
      found.set(at.groupingKey, row);
    }
    return [...found].map(([id, { label, people: here }]) => ({
      id, label, total: here.length, verified: here.filter(isVerifiedSupporter).length,
      blocks: new Set(here.map((signer) => locationReferenceDisplay(signer.locationReference, signer, "block").label).filter(Boolean)).size,
      led: here.some(isAppointedCoordinator)
    })).sort((a, b) => b.total - a.total);
  }, [people]);
  const placeList = useRegister(places, (place) => place.label);

  const number = (value: number) => value.toLocaleString(`${language}-IN`);
  const day = (value: string) => { const at = new Date(value); return Number.isNaN(at.getTime()) ? "—" : at.toLocaleDateString(`${language}-IN`, { day: "numeric", month: "short", year: "numeric" }); };
  const count = (id: string) => groups.find((item) => item.id === id)?.count ?? 0;
  const share = people.length ? Math.round((count("verified") / people.length) * 100) : 0;
  const states = new Set(people.map((signer) => locationReferenceDisplay(signer.locationReference, signer, "state").label).filter(Boolean)).size;
  const contact = (signer: Signer) => [signer.phone, signer.email].filter(Boolean).join(", ") || say("No phone or email");
  const show = (id: string) => { setGroup(id); setPart("people"); setOpen(""); register.setQuery(""); };

  return (
    <section className="v-run" aria-labelledby="people-title">
      <header className="v-run-head">
        <h1 id="people-title">{say("People in this campaign")}</h1>
        <p>{say("Everyone who signed, where they are, and who offered to help.")}</p>
      </header>
      <Facts label={say("People in this campaign")} items={[
        { label: say("Supporters"), value: number(people.length), note: `${number(count("new"))} ${say("new this week")}` },
        { label: say("Verified"), value: number(count("verified")), note: `${number(share)}% ${say("of all supporters")}` },
        { label: say("Offered to help"), value: number(count("help")), note: `${number(count("coordinate"))} ${say("asked to coordinate an area")}` },
        { label: say("Districts reached"), value: number(places.filter((place) => place.label).length), note: `${number(states)} ${say("states")}` }
      ]} />
      {people.length === 0 ? <Empty title={say("Nobody has signed yet")}>{say("Share the campaign page or take paper sheets out. Each person appears here as soon as they sign.")}</Empty> : <>
        <SectionTabs label={say("Parts of the people list")} activeTab={part} onChange={(next) => setPart(next as Part)} tabs={[
          { id: "people", label: say("People") }, { id: "groups", label: say("Groups") }, { id: "places", label: say("Places") }
        ]} />

        {part === "people" && <div className="v-run-part">
          <div className="v-run-bar" data-start="">
            <label className="v-find"><span>{phrase(language, "Find by name, phone or place")}</span><input type="search" value={register.query} onChange={(event) => register.setQuery(event.target.value)} /></label>
            <label className="v-find"><span>{say("Show")}</span><select value={group} onChange={(event) => { setGroup(event.target.value); setOpen(""); }}>{groups.map((item) => <option key={item.id} value={item.id}>{say(item.label)} ({number(item.count)})</option>)}</select></label>
          </div>
          {register.total === 0 ? <Empty title={say("Nobody matches")} action={<button type="button" className="secondary-button" onClick={() => show("all")}>{say("Show everyone")}</button>} /> : <>
            <table className="v-run-table"><thead><tr><th>{say("Name")}</th><th>{say("Place")}</th><th>{say("Status")}</th><th>{say("Signed")}</th><th><span className="v-hide">{say("Details")}</span></th></tr></thead>
              <tbody>{register.shown.map((signer) => <Fragment key={signer.id}>
                <tr>
                  <th scope="row">{signer.name || say("No name given")}<small>{contact(signer)}</small></th>
                  <td data-label={say("Place")}>{canonicalFirstLocationLabel(signer) || say("Not given")}</td>
                  <td data-label={say("Status")}><StatusText tone={isVerifiedSupporter(signer) ? "ok" : "wait"}>{say(isVerifiedSupporter(signer) ? "Verified" : "Waiting")}</StatusText></td>
                  <td data-label={say("Signed")}>{day(signer.signedAt)}<small>{say(onPaper(signer) ? "On paper" : "Online")}</small></td>
                  <td><button type="button" className="v-quiet" aria-expanded={open === signer.id} aria-label={`${say(open === signer.id ? "Close details" : "Details")}: ${signer.name || say("No name given")}`} onClick={() => setOpen(open === signer.id ? "" : signer.id)}>{say(open === signer.id ? "Close details" : "Details")}</button></td>
                </tr>
                {open === signer.id && <tr className="v-run-more"><td colSpan={5}><dl>
                  <div><dt>{say("Campaigns signed")}</dt><dd>{campaignsOf(signer).map((id) => campaigns.find((campaign) => campaign.id === id)?.title ?? id).join(", ")}</dd></div>
                  <div><dt>{say("Proof of contact")}</dt><dd>{say(signer.phoneOwnershipVerified ? "phone proved" : signer.emailOwnershipVerified ? "email proved" : "phone and email not proved")}</dd></div>
                  <div><dt>{say("Messages")}</dt><dd>{say(mayWrite(signer) ? "Agreed" : "Not agreed or not asked")}</dd></div>
                  <div><dt>{say("Invited by")}</dt><dd>{signer.referredBy || say("Came on their own")}</dd></div>
                  {signer.comment && <div><dt>{say("What they said")}</dt><dd>{signer.comment}</dd></div>}
                </dl></td></tr>}
              </Fragment>)}</tbody></table>
            <RegisterFoot register={register} /></>}
        </div>}

        {part === "groups" && <div className="v-run-part">
          <table className="v-run-table"><thead><tr><th>{say("Group")}</th><th className="num">{say("People")}</th><th><span className="v-hide">{say("See them")}</span></th></tr></thead>
            <tbody>{groups.slice(1).map((item) => <tr key={item.id}><th scope="row">{say(item.label)}</th><td className="num" data-label={say("People")}>{number(item.count)}</td>
              <td>{item.count > 0 && <button type="button" className="v-quiet" aria-label={`${say("See them")}: ${say(item.label)}`} onClick={() => show(item.id)}>{say("See them")}</button>}</td></tr>)}</tbody></table>
        </div>}

        {part === "places" && <div className="v-run-part">
          {onOpenOrganise && places.some((place) => !place.led) && <div className="v-run-bar"><button type="button" className="secondary-button" onClick={onOpenOrganise}>{say("Appoint coordinators in Organise")}</button></div>}
          <table className="v-run-table"><thead><tr><th>{say("District")}</th><th className="num">{say("People")}</th><th className="num">{say("Verified")}</th><th className="num">{say("Blocks")}</th><th>{say("Coordinator")}</th></tr></thead>
            <tbody>{placeList.shown.map((place) => <tr key={place.id}><th scope="row">{place.label || say("District not given")}</th>
              <td className="num" data-label={say("People")}>{number(place.total)}</td><td className="num" data-label={say("Verified")}>{number(place.verified)}</td><td className="num" data-label={say("Blocks")}>{number(place.blocks)}</td>
              <td data-label={say("Coordinator")}><StatusText tone={place.led ? "ok" : "plain"}>{say(place.led ? "Appointed" : "Nobody yet")}</StatusText></td></tr>)}</tbody></table>
          <RegisterFoot register={placeList} />
        </div>}
      </>}
    </section>
  );
}
