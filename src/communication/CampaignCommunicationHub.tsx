import "./authorityCommunication.css";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AuthorityRule, Campaign, Organization } from "../types";
import type { LetterStart } from "../authority/EngagementOverview";
import { engagementPhrase, signatureSummaryText } from "../authority/engagementWords";
import { seatSummaryText } from "../authority/constituencies";
import { printLetter } from "../authority/letter";
import { LetterRoom } from "../authority/LetterRoom";
import { letterFits, roomIn, subjectLimit, withParagraph } from "../authority/letterLimits";
import { lettersAtOnce, prepareLetters, type KnownDrafts, type Prepared } from "../authority/prepareLetters";
import { engagementRefusal, refusalWords, type AuthorityCommunication, type LetterLanguage } from "../businessOs/authorityCommunications";
import { buildProfessionalAppealText } from "../businessOs/individualAppeal";
import { contactState } from "../businessOs/officialOffices/officialOffices";
import { problemOf, problemSentence } from "../design/problem";
import { getLocalizedCampaignContent } from "../i18n/campaignContent";
import { phrase } from "../i18n/phrases";
import { useTranslation } from "../i18n/useTranslation";
import { getConfiguredAppealAuthority } from "../utils/authority";
import { getCampaignPublicUrl } from "../utils/campaign";
import { buildAuthorityCommunicationPreview, buildManualCommunicationLinks, type CampaignCommunicationChannel } from "./campaignCommunication";
import { channelWords, letterLanguages } from "./words";
import { useAuthorityCommunications } from "./useAuthorityCommunications";

const CHANNELS = Object.keys(channelWords) as CampaignCommunicationChannel[];
const emptyOffice = { name: "", department: "", position: "" };
/** Without a server the letter can still be written and sent from one's own device. It is then not recorded, and the screen says so. */
const noHistory = (error: unknown) => ["no_server", "not_set_up"].includes(problemOf(error));

export function CampaignCommunicationHub({ campaign, organization, authorities = [], draft, start, draftOnly = false, onOpenHistory }: {
  campaign: Campaign; authorities?: readonly AuthorityRule[]; organization: Organization; draft?: AuthorityCommunication; onOpenHistory?: () => void;
  /** What the letter begins with: an office, or a summary that the campaign's rules ask for. */
  start?: LetterStart;
  /** Without the communication service a letter is written, kept and printed. It is not approved or sent from here. */
  draftOnly?: boolean;
}) {
  const { language } = useTranslation();
  const say = (english: string) => phrase(language, english);
  const also = (english: string) => engagementPhrase(language, english);
  const service = useAuthorityCommunications(campaign.id);
  const publicUrl = getCampaignPublicUrl(organization, campaign);
  const documents = (campaign.campaignMedia ?? []).filter((file) => file.mime !== "image/jpeg");
  const byId = (id: string) => authorities.find((item) => item.id === id);
  const primary = getConfiguredAppealAuthority(campaign, [...authorities]);
  const mains = useMemo(() => [...new Set([primary?.id, ...(campaign.secondaryAuthorityIds ?? []), start?.authorityId, ...(start?.seats ?? []).map((item) => item.authorityId)])].flatMap((id) => (id && byId(id)) || []), [authorities, campaign]);
  const copyOffices = useMemo(() => [...new Set([...(campaign.ccAuthorityIds ?? []), ...(campaign.secondaryAuthorityIds ?? [])])].flatMap((id) => byId(id) ?? []), [authorities, campaign]);
  const compared = (office?: AuthorityRule) => Boolean(office && ["approved", "reviewDue"].includes(contactState(office, new Date())));
  const letterFor = (locale: LetterLanguage) => {
    const content = getLocalizedCampaignContent(campaign, locale);
    const words = { title: content.title ?? campaign.title, description: content.description ?? "", appealContent: content.appealContent ?? "" };
    return { subject: words.title, body: buildProfessionalAppealText({ language: locale, subject: words.title, background: words.description, specificAppeal: words.appealContent === words.description ? "" : words.appealContent,
      originalDocuments: documents.map((file) => file.name).join("\n"), signatureName: organization.name }).replace(/^[^\n]*\n\n/, "") }; // the subject has its own field
  };

  const firstLocale: LetterLanguage = draft?.locale ?? (language === "hi" || language === "or" ? language : "en");
  const [locale, setLocale] = useState<LetterLanguage>(firstLocale);
  const [template, setTemplate] = useState(() => letterFor(firstLocale));
  const [authorityId, setAuthorityId] = useState(draft?.authorityId ?? "");
  const [office, setOffice] = useState<{ name: string; department: string; position: string }>(draft?.authority ?? emptyOffice);
  const [channel, setChannel] = useState<CampaignCommunicationChannel>(draft?.channel ?? "official_email");
  const [contact, setContact] = useState(draft?.contact ?? "");
  const [copyIds, setCopyIds] = useState<string[]>(draft ? draft.copies.flatMap((copy) => copy.id ?? []) : campaign.ccAuthorityIds?.filter((id) => byId(id)) ?? []);
  const [attachmentIds, setAttachmentIds] = useState<string[]>(draft ? draft.attachments.map((file) => file.id) : documents.map((file) => file.id));
  const [subject, setSubject] = useState(draft?.subject ?? template.subject);
  const [body, setBody] = useState(draft?.body ?? template.body);
  const [reviewed, setReviewed] = useState(false);
  const [record, setRecord] = useState<AuthorityCommunication | undefined>(draft);
  const [unrecorded, setUnrecorded] = useState(false); // approved on this screen only, because no history is available
  const [ask, setAsk] = useState<"repeat" | "names">();
  // Further offices that get the same letter, each as a record of its own.
  const [moreIds, setMoreIds] = useState<string[]>(start?.seats?.slice(1).flatMap((item) => byId(item.authorityId) ? item.authorityId : []) ?? []), [made, setMade] = useState<Prepared[]>(), known = useRef<KnownDrafts>(new Map());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ bad: boolean; text: string }>();
  // The id of a letter and of one attempt stay the same until the server answered, so that a repeated click is the same click.
  const letterId = useRef(draft?.id ?? crypto.randomUUID()), attempt = useRef("");
  const agreed = useRef({ repeat: false, namesAgreed: false });
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (message) status.current?.focus(); }, [message]);
  const begun = useRef(false);
  useEffect(() => { // once, for a new letter only: the office and the summary it was opened for
    if (begun.current || draft || !start) return;
    begun.current = true;
    if (start.seats?.[0]) choose(start.seats[0].authorityId); else if (start.authorityId) choose(start.authorityId); else if (start.withSummary && primary) choose(primary.id);
    if (start.withSummary) void addSummary();
  }, []);
  /** What this office itself publishes for this way, and only that. A portal is never guessed and never taken from another office. */
  const heldContact = (found: AuthorityRule | undefined, way: CampaignCommunicationChannel) => !found || !compared(found) ? "" : way === "official_email" ? found.email : way === "physical_submission" ? found.address : "";
  const needsContact = ["official_email", "physical_submission", "government_portal"].includes(channel);
  const seatLine = (id: string) => { const item = start?.seats?.find((found) => found.authorityId === id); return item && start?.seatsOn ? seatSummaryText(item, start.seatsOn, locale) : ""; };
  /** The line of the constituency belongs to one representative. It joins the text when the letter is kept; afterwards it is a part of it. */
  const withSeat = (id: string, text: string) => withParagraph(text, record ? "" : seatLine(id));
  const ids = () => [...new Set([authorityId, ...(record ? [] : moreIds)])];
  const own = withSeat(authorityId, body), letterText = own.text, latestBody = useRef(body); latestBody.current = body;
  // What is shown as used room is the longest of the letters that would be kept.
  const longestText = ids().map((id) => record || !seatLine(id) ? body : `${body.trimEnd()}\n\n${seatLine(id)}`).sort((a, b) => b.length - a.length)[0];
  const foreign = (start?.seats ?? []).filter((item) => item.authorityId !== authorityId && body.includes(seatSummaryText(item, start?.seatsOn ?? "", locale))).map((item) => item.seat.constituencyName);
  const tooLong = () => setMessage({ bad: true, text: also("The letter is longer than an office's record can hold. Nothing was changed or saved. Shorten it first.") });
  const approved = unrecorded || Boolean(record && record.status !== "draft");

  /** Every change to what is said or to whom needs a new review. */
  function change(run: () => void) { run(); setReviewed(false); setAsk(undefined); setMessage(undefined); setMade(undefined); attempt.current = ""; agreed.current = { repeat: false, namesAgreed: false }; }
  function choose(id: string, way = channel) {
    const found = byId(id);
    change(() => {
      setAuthorityId(found ? id : ""); if (found) setOffice({ name: found.name, department: found.department, position: found.position });
      setContact(heldContact(found, way));
      setCopyIds((all) => all.filter((item) => item !== id)); setMoreIds((all) => all.filter((item) => item !== id));
    });
  }
  function changeLanguage(next: LetterLanguage) {
    const own = subject !== template.subject || body !== template.body, words = letterFor(next);
    change(() => { setLocale(next); setTemplate(words); if (!own) { setSubject(words.subject); setBody(words.body); } });
  }
  function newLetter() {
    letterId.current = crypto.randomUUID(); known.current = new Map(); setMoreIds([]); const words = letterFor(locale);
    change(() => { setRecord(undefined); setUnrecorded(false); setSubject(words.subject); setBody(words.body); });
  }
  async function addSummary() {
    setBusy(true); setMessage(undefined);
    try {
      const { signatures } = await service.overview(), words = signatureSummaryText(signatures, locale);
      const next = withParagraph(latestBody.current, words), room = next.fits && ids().every((id) => withSeat(id, next.text).fits);
      if (!room) { setMessage({ bad: true, text: also("There is no room for this in the letter. Nothing was changed. Shorten the text first, then add it again.") }); return; }
      change(() => setBody(next.text));
      setMessage({ bad: false, text: also("The summary was added at the end of the letter. Read it before you go on.") });
    } catch (error) { setMessage({ bad: true, text: problemSentence(problemOf(error), language) }); } finally { setBusy(false); }
  }
  const print = () => printLetter({ locale, date: new Date().toLocaleDateString(`${locale}-IN`, { timeZone: "Asia/Kolkata", day: "numeric", month: "long", year: "numeric" }), subject, body: letterText, organisation: organization.name,
    to: [office.name, office.position, office.department, channel === "physical_submission" ? contact : ""].filter((value, i, all) => value && all.indexOf(value) === i), copies: copyIds.flatMap((id) => byId(id)?.name ?? []), documents: documents.filter((file) => attachmentIds.includes(file.id)).map((file) => file.name), documentsTitle: say("Documents") });
  /** A letter begun as a summary says so on the server before it is approved, so that the same summary is not written twice. */
  async function asSummary(kept: AuthorityCommunication): Promise<AuthorityCommunication> {
    return start?.summaryKey && !kept.summaryKey && kept.status === "draft" ? service.advance("link_summary", kept.id, kept.revision, { key: start.summaryKey }) : kept;
  }
  const input = (text = letterText) => ({
    ...(authorityId ? { authorityId } : { authority: office }), channel, contact: contact.trim(), subject: subject.trim(), body: text.trim(), locale, copyIds, attachmentIds, ...agreed.current,
    templateVersion: subject === template.subject && text === template.body ? "authority-letter@1" : "authority-letter@1.edited"
  });
  const fits = letterFits({ subject, body: letterText }) && ids().every((id) => withSeat(id, body).fits);
  const complete = office.name.trim() && subject.trim() && body.trim() && fits
    && (channel !== "official_email" || /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(contact.trim())) && (channel !== "government_portal" || /^https:\/\//.test(contact.trim()));

  async function keep(action: "save_draft" | "approve" | "ask") {
    if (!office.name.trim() || !subject.trim() || !body.trim() || (action === "approve" && !complete)) { setMessage({ bad: true, text: say("Add the office, the subject and the text first. An official e-mail needs a complete address, and a government portal an address that begins with https://.") }); return; }
    if (!fits) { tooLong(); return; }
    setBusy(true); setMessage(undefined); setAsk(undefined); attempt.current ||= crypto.randomUUID();
    const sending = input();
    try {
      let from = record;
      if (action !== "approve" || (start?.summaryKey && !record?.summaryKey)) {
        from = await service.act("save_draft", letterId.current, record?.revision ?? 0, sending, attempt.current); setRecord(from); setBody(sending.body); attempt.current = crypto.randomUUID();
        from = await asSummary(from); setRecord(from);
      }
      if (action === "ask") setRecord(await service.advance("request_approval", letterId.current, from!.revision, {}, attempt.current));
      if (action === "approve") setRecord(await service.act("approve", letterId.current, from?.revision ?? 0, sending, attempt.current));
      setBody(sending.body); // the words that were kept, with the line of the constituency, are the words on the screen
      attempt.current = "";
      setMessage({ bad: false, text: action === "ask" ? also("Somebody else can approve it now from the history.") : say(action === "approve" ? "Approved and kept in the history. Nothing has been sent yet: open your app and send it yourself." : "The draft is kept on the server. You can go on with it from any device.") });
    } catch (error) {
      const text = error instanceof Error ? error.message : "";
      if (/_duplicate/.test(text)) { setAsk("repeat"); attempt.current = ""; }
      else if (/_name_needs_consent/.test(text)) { setAsk("names"); attempt.current = ""; }
      else if (noHistory(error)) {
        if (action === "approve") setUnrecorded(true);
        setMessage({ bad: action !== "approve", text: say("The communication history is not available here, so nothing is recorded. You can still send the letter from your own device.") });
      } else {
        if (engagementRefusal(error)) attempt.current = "";
        if (/communication_changed/.test(text) && record) await service.get(letterId.current).then(setRecord, () => undefined);
        setMessage({ bad: true, text: also(engagementRefusal(error) ?? "") || problemSentence(problemOf(error), language) }); }
    } finally { setBusy(false); }
  }
  /** The same letter for every ticked office, as drafts. Each representative gets the count of their own constituency. */
  async function keepForEach() {
    if (!subject.trim() || !body.trim()) { setMessage({ bad: true, text: say("Add the office, the subject and the text first. An official e-mail needs a complete address, and a government portal an address that begins with https://.") }); return; }
    if (!fits) { tooLong(); return; }
    setBusy(true); setMessage(undefined);
    const base = input(body), all = ids();
    if (record) known.current.set(authorityId, { id: record.id, revision: record.revision });
    const done = await prepareLetters(service, all.map((id) => { const found = byId(id)!; return { officeId: id, input: { ...base, authority: undefined, authorityId: id, body: withSeat(id, base.body).text, copyIds: base.copyIds.filter((copy) => copy !== id),
      contact: id === authorityId ? base.contact : heldContact(found, channel) } }; }), known.current);
    setMade(done); setBusy(false);
    const failed = done.filter((item) => item.result === "failed");
    if (failed.length) setMessage({ bad: true, text: [...failed.map((item) => `${byId(item.officeId)?.name}: ${also(engagementRefusal(item.error) ?? "") || problemSentence(problemOf(item.error), language)}`), also("Press the button again to go on. A draft that is kept is not written twice.")].join(" ") });
  }
  function agree() { agreed.current = ask === "repeat" ? { ...agreed.current, repeat: true } : { ...agreed.current, namesAgreed: true }; setAsk(undefined); void keep("approve"); }

  const preview = buildAuthorityCommunicationPreview({ channel, subject, body: letterText, approved,
    authority: { name: office.name, department: office.department, designation: office.position, email: channel === "official_email" ? contact : "", portalUrl: channel === "government_portal" ? contact : "" } });
  const links = buildManualCommunicationLinks(preview, publicUrl);
  const copyMails = copyIds.flatMap((id) => { const found = byId(id); return found && compared(found) && found.email ? found.email : []; });
  const link = channel === "official_email" ? `${links.email}${copyMails.length ? `&cc=${encodeURIComponent(copyMails.join(","))}` : ""}`
    : channel === "government_portal" ? links.governmentPortal : channel === "qr" || channel === "public_link" ? publicUrl
      : ({ whatsapp: links.whatsapp, sms: links.sms, facebook: links.facebook, x: links.x, telegram: links.telegram } as Record<string, string | undefined>)[channel];
  const fullText = `${preview.subject}\n\n${preview.body}\n\n${publicUrl}`;
  async function opened() {
    if (!record) return;
    try { setRecord(await service.act("open_app", record.id, record.revision)); }
    catch (error) { setMessage({ bad: true, text: `${say("Your app was opened, but this could not be added to the history.")} ${say(refusalWords(error) ?? "") || problemSentence(problemOf(error), language)}` }); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(fullText); setMessage({ bad: false, text: say("Copied. Paste it where you want to send it.") }); } catch { setMessage({ bad: true, text: say("Copying is not possible here. Select the text in the preview and copy it.") }); return; }
    await opened();
  }
  const toggle = (list: string[], id: string) => list.includes(id) ? list.filter((item) => item !== id) : [...list, id];
  const chosen = byId(authorityId), state = record?.contactState;

  return <section className="v-run-part v-write vu-letter">
    <section aria-labelledby="letter-title">
      <h2 id="letter-title">{say("Letter to an authority")}</h2>
      <p className="v-run-note">{say("Write, review and approve the letter here, then send it from your own e-mail, phone or by hand. VoiceUp sends nothing to an authority by itself.")}</p>
      <fieldset disabled={approved || busy} className="vu-letter-form">
        <legend className="sr-only">{say("Letter to an authority")}</legend>
        {mains.length > 0 && <label className="v-find"><span>{say("Main recipient")}</span>
          <select value={authorityId} onChange={(event) => choose(event.target.value)}><option value="">{say("Another office, typed below")}</option>
            {mains.map((item) => <option key={item.id} value={item.id}>{item.name}{item.position && item.position !== item.name ? `, ${item.position}` : ""}</option>)}</select></label>}
        {!authorityId && (["name", "department", "position"] as const).map((field) => <label className="field" key={field}><span>{say({ name: "Authority name", department: "Department", position: "Position" }[field])}</span>
          <input value={office[field]} maxLength={300} onChange={(event) => change(() => setOffice({ ...office, [field]: event.target.value }))} /></label>)}
        <label className="v-find"><span>{say("How it goes out")}</span>
          <select value={channel} onChange={(event) => { const way = event.target.value as CampaignCommunicationChannel; if (authorityId) choose(authorityId, way); else change(() => setContact("")); setChannel(way); }}>
            {CHANNELS.map((item) => <option key={item} value={item}>{say(channelWords[item])}</option>)}</select></label>
        {["official_email", "physical_submission", "government_portal"].includes(channel) && <label className="field"><span>{say(channel === "official_email" ? "Official e-mail address" : channel === "physical_submission" ? "Office address" : "Address of the government portal")}</span>
          <input value={contact} type={channel === "official_email" ? "email" : "text"} maxLength={500} onChange={(event) => change(() => setContact(event.target.value))} /></label>}
        {chosen && !compared(chosen) && ["official_email", "physical_submission"].includes(channel) && <p className="v-run-note">{say("Nobody has compared this office's address with the official page yet, so it is not filled in. You can approve it under Campaigns, Authorities.")}</p>}
        {copyOffices.length > 0 && <fieldset className="vu-letter-checks"><legend>{say("Copy to")}</legend>{copyOffices.filter((item) => item.id !== authorityId).map((item) => <label className="check-row" key={item.id}><input type="checkbox" checked={copyIds.includes(item.id)} onChange={() => change(() => setCopyIds(toggle(copyIds, item.id)))} />{item.name}</label>)}</fieldset>}
        {!record && !draftOnly && authorityId && mains.length > 1 && <fieldset className="vu-letter-checks vu-letter-more"><legend>{also("Write the same letter to")}</legend>{mains.filter((item) => item.id !== authorityId).map((item) => <label className="check-row" key={item.id}><input type="checkbox" checked={moreIds.includes(item.id)} disabled={!moreIds.includes(item.id) && moreIds.length >= lettersAtOnce - 1} onChange={() => { setMade(undefined); setMoreIds(toggle(moreIds, item.id)); }} />{item.name}</label>)}
          <p className="v-run-note">{also("Each office gets a letter of its own, with its own approval, reference and history.")}</p></fieldset>}
        <label className="v-find"><span>{say("Language of the letter")}</span><select value={locale} onChange={(event) => changeLanguage(event.target.value as LetterLanguage)}>{letterLanguages.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
        <label className="field"><span>{say("Subject")}</span><input value={subject} lang={locale} aria-invalid={roomIn(subject, subjectLimit) < 0 || undefined} aria-describedby="letter-subject-room" onChange={(event) => change(() => setSubject(event.target.value))} /></label>
        {roomIn(subject, subjectLimit) < 100 && <LetterRoom id="letter-subject-room" text={subject} limit={subjectLimit} language={language} />}
        <label className="field"><span>{say("Text of the letter")}</span><textarea rows={14} value={body} lang={locale} aria-invalid={roomIn(longestText) < 0 || undefined} aria-describedby="letter-text-room" onChange={(event) => change(() => setBody(event.target.value))} /></label>
        <LetterRoom id="letter-text-room" text={longestText} language={language} />
        {(!record || record.stage) && <button type="button" className="v-quiet" onClick={() => void addSummary()}>{also("Add the signature summary")}</button>}
        {documents.length > 0 && <fieldset className="vu-letter-checks"><legend>{say("Documents that go with it")}</legend>{documents.map((file) => <label className="check-row" key={file.id}><input type="checkbox" checked={attachmentIds.includes(file.id)} onChange={() => change(() => setAttachmentIds(toggle(attachmentIds, file.id)))} />{file.name}</label>)}</fieldset>}
      </fieldset>
    </section>
    <section aria-labelledby="letter-preview">
      <h2 id="letter-preview">{say("Preview")}</h2>
      <div className="vu-letter-page" lang={locale}>
        <p><strong>{office.name || say("No office chosen yet")}</strong>{[office.position, office.department, contact].filter((line) => line && line !== office.name).map((line) => <span key={line}>{line}</span>)}</p>
        {copyIds.length > 0 && <p><span>{say("Copy to")}:</span>{copyIds.map((id) => <span key={id}>{byId(id)?.name}</span>)}</p>}
        <p><strong>{subject}</strong></p><p className="vu-letter-words">{letterText}</p>
      </div>
      {attachmentIds.length > 0 && <p className="v-run-note">{say("Your app cannot take the documents from here. Attach them yourself:")} {documents.filter((file) => attachmentIds.includes(file.id)).map((file) => file.name).join(", ")}</p>}
      {state && record?.status !== "draft" && state !== "not_needed" && <p className="v-run-note">{say({ verified: "The address was compared with the official page.", review_due: "The address was compared with the official page more than 180 days ago. Check it again.", in_use: "The address is an older entry that nobody has compared with the official page.", typed: "The address was typed by hand and is not verified." }[state])}</p>}
      {message && <p ref={status} tabIndex={-1} role={message.bad ? "alert" : "status"} className={message.bad ? "error-message" : "success-message"}>{message.text}</p>}
      {ask && <div role="alert" className="vu-letter-ask"><p>{say(ask === "repeat" ? "The same letter was already approved within the last 24 hours." : "The text contains the name of a supporter.")} {say(ask === "repeat" ? "Approve it once more only if it really goes out a second time." : "Approve it only if this person agreed to be named to the authority. Your confirmation is kept in the history.")}</p>
        <div className="v-run-ways"><button type="button" className="secondary-button" onClick={agree}>{say(ask === "repeat" ? "Yes, approve it again" : "Yes, this person agreed")}</button><button type="button" className="v-quiet" onClick={() => setAsk(undefined)}>{say("Cancel")}</button></div></div>}
      <div className="v-run-ways"><button type="button" className="secondary-button" disabled={!office.name.trim() || !body.trim()} onClick={print}>{also("Print or save as PDF")}</button></div>
      {!record && seatLine(authorityId) && <p className="v-run-note">{also("The line about the constituency is part of this letter and is kept with it.")}{moreIds.length > 0 && ` ${also("Every other representative gets only the line of their own constituency.")}`}</p>}
      {foreign.length > 0 && <p role="alert" className="error-message">{also("The text names a constituency of another representative. Check it:")} {foreign.join(", ")}</p>}
      {!approved && office.name && needsContact && !contact.trim() && <p className="v-run-note">{also("No address is held for this office and this way. Enter it from the official page, or keep the letter as a draft.")}</p>}
      {made && <ul className="vu-letter-made" role="status">{made.map((item) => <li key={item.officeId}><strong>{byId(item.officeId)?.name}</strong>: {also(item.result === "kept" ? "Draft kept" : item.result === "already" ? "A letter with this subject is there already" : "Not kept")}{item.result === "kept" && needsContact && item.officeId !== authorityId && !heldContact(byId(item.officeId), channel) && <small>{also("The address is missing. Add it before this letter is approved.")}</small>}</li>)}
        {ids().filter((id) => !made.some((item) => item.officeId === id)).map((id) => <li key={id}><strong>{byId(id)?.name}</strong>: {also("Not tried yet")}</li>)}</ul>}
      {made?.some((item) => item.result === "kept") && onOpenHistory && <button type="button" className="secondary-button" onClick={onOpenHistory}>{also("Read and approve them in the history")}</button>}
      {moreIds.length > 0 && !record ? <div className="v-run-ways"><button type="button" className="primary-button" disabled={busy} onClick={() => void keepForEach()}>{also("Save a draft for each office")} ({(moreIds.length + 1).toLocaleString(`${language}-IN`)})</button></div> : draftOnly ? <div className="v-run-ways"><button type="button" className="primary-button" disabled={busy} onClick={() => void keep("save_draft")}>{say("Save draft")}</button></div> : !approved ? <>
        <label className="check-row"><input type="checkbox" checked={reviewed} onChange={(event) => setReviewed(event.target.checked)} />{say("I have read this letter and approve its text and recipients")}</label>
        <div className="v-run-ways"><button type="button" className="primary-button" disabled={!reviewed || busy} onClick={() => void keep("approve")}>{say("Approve")}</button>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => void keep("save_draft")}>{say("Save draft")}</button>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => void keep("ask")}>{also("Ask for approval")}</button></div>
      </> : <>
        <h3>{say("Send it yourself")}</h3>
        <div className="v-run-ways">
          {link && <a className="primary-button" href={link} target={/^https:/.test(link) ? "_blank" : undefined} rel="noopener noreferrer" onClick={() => void opened()}>{say(channel === "official_email" ? "Open my e-mail app" : channel === "government_portal" ? "Open the portal" : channel === "qr" || channel === "public_link" ? "Open the campaign page" : "Open the app")}</a>}
          <button type="button" className="secondary-button" onClick={() => void copy()}>{say("Copy the letter")}</button>
          <button type="button" className="secondary-button" onClick={newLetter}>{say("Write another letter")}</button>
        </div>
        <p className="v-run-note">{say("Opening an app does not count as sending. When you have sent it, record the day in the history.")}</p>
        {record && onOpenHistory && <button type="button" className="v-quiet" onClick={onOpenHistory}>{say("Go to the history")}</button>}
      </>}
    </section>
  </section>;
}
