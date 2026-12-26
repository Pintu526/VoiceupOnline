import "./site/account.css";
import { here, tell } from "../i18n/phrases";
import { useEffect, useState, type KeyboardEvent as ReactKeyboardEvent, type FormEvent } from "react";
import { Award, CircleHelp, Copy, Gift, Home, Image, LockKeyhole, UserRound, UsersRound } from "lucide-react";
import type { Language } from "../i18n";
import { listSupporterMedia, submitSupporterMedia, manageSupporterMedia, getSupporterProfilePhoto, saveSupporterProfilePhoto, type SupporterMediaGalleryItem } from "../supporterMedia.ts";
import { useTranslation } from "../i18n/useTranslation";
import type { SupporterDashboardModel, VoiceupAccessManifest } from "../accountAccess.ts";
import { PublicSupporterPhoto, type PublicSupporterPhotoCopy } from "../components/PublicSupporterPhoto";
import { SupportContactLine } from "../support/SupportContact";
import { MyCertificatesPanel } from "../certificates/MyCertificatesPanel";
import { getGauPointsClient } from "../backend";
import { GauPointsPanel } from "../growth/gauPoints/GauPointsPanel";

const portalSections = [
  { id: "home", labelKey: "account.dashboard.portal.home", icon: Home },
  { id: "certificates", labelKey: "account.dashboard.portal.certificates", icon: Award },
  { id: "rewards", labelKey: "account.dashboard.portal.rewards", icon: Gift },
  { id: "network", labelKey: "account.dashboard.portal.network", icon: UsersRound },
  { id: "media", labelKey: "account.dashboard.portal.media", icon: Image },
  { id: "help", labelKey: "account.dashboard.portal.help", icon: CircleHelp }
] as const;

type PortalSectionId = (typeof portalSections)[number]["id"];

const mediaWords = { pending: "Waiting for review", approved: "Approved", rejected: "Not accepted" } as const;
/** The server's words for a request and a campaign, in words for the person. */
const requestWords = (status: string) => here(/approv|assign|active/i.test(status) ? "approved" : /reject|declin/i.test(status) ? "not accepted" : /withdraw|cancel/i.test(status) ? "withdrawn" : /review|pending|under/i.test(status) ? "being looked at" : "sent");
const campaignWords = (status: string) => here(/publish|active|live/i.test(status) ? "running" : /pause/i.test(status) ? "paused" : /clos|end|archiv|complet/i.test(status) ? "ended" : "not started");

interface SupporterDashboardV2Props {
  dashboard: SupporterDashboardModel;
  manifest: VoiceupAccessManifest;
  supporterLocation: string;
  authorizedDestinationCount: number;
  onSwitchWorkspace: () => void;
}

function readPortalSectionHash(): PortalSectionId {
  if (typeof window === "undefined") return "home";
  const requested = window.location.hash.replace(/^#/, "");
  return portalSections.find((section) => section.id === requested)?.id ?? "home";
}

function dateLocale(language: Language): string {
  if (language === "hi") return "hi-IN";
  if (language === "or") return "or-IN";
  return "en-IN";
}

function formatSupportDate(value: string, language: Language, fallback: string): string {
  if (!value) return fallback;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return fallback;
  return new Intl.DateTimeFormat(dateLocale(language), { dateStyle: "medium" }).format(parsed);
}

export function SupporterDashboardV2({
  dashboard,
  manifest,
  supporterLocation,
  authorizedDestinationCount,
  onSwitchWorkspace
}: SupporterDashboardV2Props) {
  const { language, t } = useTranslation();
  const [activeSection, setActiveSection] = useState<PortalSectionId>(readPortalSectionHash);
  const [copied, setCopied] = useState(false);
  const [mediaItems, setMediaItems] = useState<SupporterMediaGalleryItem[]>([]);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [mediaFilter, setMediaFilter] = useState<"all" | "pending" | "approved" | "rejected">("all");
  const [mediaProgress, setMediaProgress] = useState("");
  const [mediaError, setMediaError] = useState("");
  const [mediaFile, setMediaFile] = useState<File | null>(null);
  const [mediaCaption, setMediaCaption] = useState("");
  const [mediaConsent, setMediaConsent] = useState(false);
  const [profilePhotoUrl, setProfilePhotoUrl] = useState<string | null>(null);
  const [profilePhotoEditorOpen, setProfilePhotoEditorOpen] = useState(false);
  const [profilePhotoError, setProfilePhotoError] = useState("");
  useEffect(() => {
    let active = true;
    setProfilePhotoUrl(null);
    getSupporterProfilePhoto(dashboard.account.accountId)
      .then((url) => { if (active) setProfilePhotoUrl(url); })
      .catch((error: unknown) => { if (active) setProfilePhotoError("Profile photo is temporarily unavailable."); });
    return () => { active = false; };
  }, [dashboard.account.accountId]);
  const profileCopy: PublicSupporterPhotoCopy = {
    title: "Profile photo", help: "Choose, crop and confirm your profile photo",
    selfie: "Take selfie", rearCamera: "Rear camera", choosePhoto: "Choose photo",
    skip: "Cancel", retake: "Choose again", rotate: "Rotate", crop: "Crop / zoom",
    lighting: "Use a clear photo of your face. You can change it later.",
    upload: "Confirm & save", uploading: "Saving...", uploaded: "Photo saved",
    invalidImage: "Please select an image smaller than 5 MB.",
    uploadFailed: "Could not save profile photo."
  };


  useEffect(() => {
    setMediaItems([]);
    setMediaFile(null);
    setMediaCaption("");
    setMediaConsent(false);
    setMediaError("");
    setMediaProgress("");
  }, [dashboard.account.accountId]);

  useEffect(() => {
    if (activeSection !== "media") return;
    let alive = true;
    setMediaBusy(true);
    listSupporterMedia(dashboard.account.accountId)
      .then((items) => { if (alive) { setMediaItems(items); setMediaError(""); } })
      .catch(() => { if (alive) { setMediaItems([]); setMediaError("Media service is temporarily unavailable."); } })
      .finally(() => { if (alive) setMediaBusy(false); });
    return () => { alive = false; };
  }, [activeSection, dashboard.account.accountId]);

  async function handleMediaSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!mediaFile || !mediaConsent || mediaBusy) return;
    setMediaBusy(true);
    setMediaError("");
    setMediaProgress("Uploading and submitting for review…");
    try {
      await submitSupporterMedia(dashboard.account.accountId, mediaFile, mediaCaption, mediaConsent);
      setMediaItems(await listSupporterMedia(dashboard.account.accountId));
      setMediaFile(null);
      setMediaCaption("");
      setMediaConsent(false);
      const input = document.getElementById("supporter-media-file") as HTMLInputElement | null;
      if (input) input.value = "";
    } catch (error) {
      setMediaError("Media service is temporarily unavailable.");
    } finally {
      setMediaBusy(false);
      setMediaProgress("");
    }
  }

  async function handleMediaAction(item: SupporterMediaGalleryItem, action: "download_media" | "share_media" | "delete_media") {
    if (mediaBusy) return;
    if (action === "delete_media" && !window.confirm(here("Delete this submission from your gallery? This cannot be undone."))) return;
    setMediaBusy(true); setMediaError("");
    try {
      const result = await manageSupporterMedia(dashboard.account.accountId, item.id, action);
      if (action === "delete_media") {
        setMediaItems((current) => current.filter((entry) => entry.id !== item.id));
        if (result.storageCleanupPending) setMediaError("Removed from gallery; storage cleanup requires administrator attention.");
      } else if (action === "share_media" && typeof result.code === "string" && /^[0-9a-f]{24}$/.test(result.code)) {
        const shareUrl = `${window.location.origin}/m/${result.code}`;
        if (navigator.share) {
          try { await navigator.share({ title: item.caption || "VoiceUp campaign media", url: shareUrl }); }
          catch (error) { if ((error as Error)?.name !== "AbortError") throw error; }
        } else {
          await navigator.clipboard.writeText(shareUrl);
          window.alert(here("VoiceUp media link copied."));
        }
      } else if (typeof result.url === "string") {
        if (action === "download_media") {
          const link = document.createElement("a");
          link.href = result.url; link.target = "_blank"; link.rel = "noopener noreferrer";
          link.download = item.mediaType === "photo" ? "campaign-photo" : "campaign-video";
          document.body.appendChild(link); link.click(); link.remove();
        }
      }
    } catch (error) { setMediaError("Media service is temporarily unavailable."); }
    finally { setMediaBusy(false); }
  }

  useEffect(() => {
    const onHashChange = () => setActiveSection(readPortalSectionHash());
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const currentVolunteer = manifest.volunteerAssignments.find(
    (item) => item.accountId === dashboard.account.accountId
  );
  const currentCoordinator = manifest.coordinatorBindings.find((item) => (
    item.workspaceId === dashboard.account.workspaceId
    && item.campaignIds.includes(dashboard.campaign.id)
  ));
  const parts = [t("account.dashboard.supporter"), currentVolunteer && t("account.dashboard.volunteer"), currentCoordinator && t("account.dashboard.coordinator")].filter(Boolean).join(", ");
  const signedState = !dashboard.supporter.signedAt ? "You have not signed this campaign yet."
    : /reject|duplicate|invalid|spam/i.test(dashboard.supporter.status) ? "You signed on {date}. The signature was not accepted. Ask the campaign team why."
      : /verified|approved/i.test(dashboard.supporter.status) ? "You signed on {date}. Your signature is counted." : "You signed on {date}. Your signature still has to be checked.";
  const supportDate = formatSupportDate(
    dashboard.supporter.signedAt,
    language,
    t("account.dashboard.portal.notAvailable")
  );
  function selectPortalSection(sectionId: PortalSectionId) {
    setActiveSection(sectionId);
    const nextUrl = `${window.location.pathname}${window.location.search}#${sectionId}`;
    window.history.replaceState(null, "", nextUrl);
  }

  function handleSectionKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, currentIndex: number) {
    let nextIndex = currentIndex;
    if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % portalSections.length;
    else if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + portalSections.length) % portalSections.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = portalSections.length - 1;
    else return;
    event.preventDefault();
    const nextSection = portalSections[nextIndex];
    selectPortalSection(nextSection.id);
    document.getElementById(`account-supporter-v2-tab-${nextSection.id}`)?.focus();
  }

  async function copyReferralLink() {
    if (!dashboard.referralPath) return;
    try {
      await navigator.clipboard.writeText(new URL(dashboard.referralPath, window.location.origin).toString());
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  const requests = dashboard.participationRequests.length ? (
    <ul className="v-lines">{dashboard.participationRequests.map((request) => (
      <li key={request.requestId}><div><strong>{t(request.type === "volunteer" ? "account.dashboard.volunteer" : "account.dashboard.coordinator")}</strong><span>{formatSupportDate(request.submittedAt, language, "")}</span></div><span>{requestWords(request.status)}</span></li>
    ))}</ul>
  ) : <p>{here("You have not asked to help as a volunteer or coordinator. You can do this on the campaign page.")}</p>;
  const shown = mediaItems.filter((item) => mediaFilter === "all" || item.moderationStatus === mediaFilter);

  return (
    <section className="account-dashboard account-supporter-v2" aria-labelledby="account-supporter-v2-title">
      <div className="account-supporter-v2-hero">
        <div className="supporter-profile-photo-control">
          {profilePhotoUrl
            ? <img className="v-acct-face" src={profilePhotoUrl} alt={here("Your profile")} />
            : <div className="v-acct-face" role="img" aria-label={here("Profile photo not set")}><UserRound size={40} aria-hidden="true" /></div>}
          <button type="button" onClick={() => setProfilePhotoEditorOpen((value) => !value)}>{profilePhotoUrl ? here("Change photo") : here("Add profile photo")}</button>
        </div>
        <div className="account-supporter-v2-welcome">
          <h1 id="account-supporter-v2-title">{dashboard.supporter.name || t("account.dashboard.supporter")}</h1>
          <p>{parts}</p>
        </div>
      </div>
      {profilePhotoEditorOpen && (
        <div role="presentation" className="v-dialog-back">
          <div role="dialog" aria-modal="true" aria-label={here("Edit supporter profile photo")} className="v-dialog" onKeyDown={(event) => { if (event.key === "Escape") setProfilePhotoEditorOpen(false); }}>
            <div>
              <strong>{here("Your profile photo")}</strong>
              <button type="button" autoFocus className="secondary-button" onClick={() => setProfilePhotoEditorOpen(false)} aria-label={here("Close photo editor")}>{here("Close")}</button>
            </div>
            <PublicSupporterPhoto
              copy={profileCopy}
              onSkip={() => setProfilePhotoEditorOpen(false)}
              onUpload={async (file) => {
                const url = await saveSupporterProfilePhoto(dashboard.account.accountId, file);
                setProfilePhotoUrl(url);
                setProfilePhotoError("");
                setProfilePhotoEditorOpen(false);
              }}
            />
          </div>
        </div>
      )}
      {profilePhotoError && <p role="alert" className="v-acct-note">{tell(profilePhotoError)}</p>}
      <div className="account-supporter-v2-nav-shell">
        <nav className="account-supporter-v2-nav" aria-label={t("account.dashboard.portal.sectionsLabel")} role="tablist">
          {portalSections.map((section, index) => {
            const SectionIcon = section.icon;
            const selected = activeSection === section.id;
            return (
              <button
                id={`account-supporter-v2-tab-${section.id}`}
                key={section.id}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={`account-supporter-v2-panel-${section.id}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => selectPortalSection(section.id)}
                onKeyDown={(event) => handleSectionKeyDown(event, index)}
              >
                <SectionIcon size={18} aria-hidden="true" />
                <span>{t(section.labelKey)}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div
        id={`account-supporter-v2-panel-${activeSection}`}
        className="account-supporter-v2-panel"
        role="tabpanel"
        aria-labelledby={`account-supporter-v2-tab-${activeSection}`}
        tabIndex={0}
      >
        {activeSection === "home" && (<>
          <h2>{dashboard.campaign.title}</h2>
          <p className="v-acct-lead">{here(signedState).replace("{date}", supportDate)}</p>
          <div className="v-acct-ways">
            {dashboard.campaignPath && <a className="primary-link-button" href={dashboard.campaignPath}>{here("Open the campaign")}</a>}
            {dashboard.referralPath && <button className="secondary-button" type="button" onClick={() => selectPortalSection("network")}>{here("Invite friends")}</button>}
          </div>
          <h3>{here("Your requests to help")}</h3>
          {requests}
          <h3>{here("Your details")}</h3>
          <dl className="v-pairs">
            <div><dt>{here("Your place")}</dt><dd>{supporterLocation || here("not given")}</dd></div>
            <div><dt>{here("Email used for signing")}</dt><dd>{dashboard.supporter.email || here("not given")}</dd></div>
            <div><dt>{here("Run by")}</dt><dd>{dashboard.workspace.name}</dd></div>
            <div><dt>{here("Campaign is")}</dt><dd>{campaignWords(dashboard.campaign.status)}</dd></div>
            <div><dt>{here("Supporter number")}</dt><dd>{dashboard.supporter.id}</dd></div>
          </dl>
        </>)}

        {activeSection === "certificates" && <MyCertificatesPanel manifest={manifest} />}

        {activeSection === "rewards" && (
          <section className="supporter-bounded-section" aria-labelledby="supporter-rewards-title">
            <h2 id="supporter-rewards-title">{t("account.dashboard.portal.rewardsTitle")}</h2>
            <p>{t("account.dashboard.portal.rewardsUnavailable")}</p>
            {import.meta.env.DEV &&
              import.meta.env.VITE_GAUPOINTS_READ_ONLY === "true" &&
              Boolean(dashboard.account.workspaceId) &&
              Boolean(dashboard.campaign.id) &&
              getGauPointsClient() && (
                <GauPointsPanel
                  client={getGauPointsClient()!}
                  workspaceId={dashboard.account.workspaceId}
                  campaignId={dashboard.campaign.id}
                  enabled={true}
                  signedIn={true}
                />
              )}
            <div className="supporter-trust-note"><LockKeyhole size={18} aria-hidden="true" /><span>{t("account.dashboard.portal.rewardsSecurity")}</span></div>
          </section>
        )}

        {activeSection === "network" && (
          <section aria-labelledby="supporter-network-title">
            <h2 id="supporter-network-title">{t("account.dashboard.portal.networkTitle")}</h2>
            <p className="v-acct-lead">{t("account.dashboard.portal.networkHelp")}</p>
            <p className="v-acct-code">{dashboard.supporter.referralCode || t("account.dashboard.portal.notAvailable")}</p>
            <div className="v-acct-ways">
              {dashboard.referralPath && <button className="primary-button" type="button" onClick={() => void copyReferralLink()}><Copy size={16} aria-hidden="true" /> {copied ? t("account.dashboard.copied") : t("account.dashboard.copy")}</button>}
              {dashboard.referralPath && <a className="secondary-link-button" href={dashboard.referralPath}>{t("account.dashboard.openReferral")}</a>}
            </div>
            <h3>{here("Your requests to help")}</h3>
            {requests}
          </section>
        )}

        {activeSection === "media" && (
          <section aria-labelledby="supporter-media-title">
            <h2 id="supporter-media-title">{t("account.dashboard.portal.mediaTitle")}</h2>
            <p className="v-acct-lead">{here("Send a picture or video of the campaign. Only you and the campaign team see it until it is approved.")}</p>
            <form onSubmit={handleMediaSubmit} className="v-media-form">
              <label>{here("Photo or video (JPEG/PNG/WebP up to 5 MB; MP4/WebM up to 25 MB)")}
                <input id="supporter-media-file" type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/webm" onChange={(event) => setMediaFile(event.target.files?.[0] ?? null)} required /></label>
              <label>{here("Caption (optional)")}
                <textarea id="supporter-media-caption" maxLength={500} value={mediaCaption} onChange={(event) => setMediaCaption(event.target.value)} rows={2} /></label>
              <label><input type="checkbox" checked={mediaConsent} onChange={(event) => setMediaConsent(event.target.checked)} /><span>{here("I confirm I have permission to share this media for campaign review.")}</span></label>
              <button className="primary-button" type="submit" disabled={!mediaFile || !mediaConsent || mediaBusy}>{mediaBusy ? here("Processing…") : here("Submit for review")}</button>
            </form>
            {mediaError && <p role="alert" className="v-acct-note">{tell(mediaError)}</p>}
            {mediaProgress && <p role="status">{tell(mediaProgress)}</p>}
            <h3>{here("Pictures and videos you sent")}</h3>
            {mediaBusy && <p role="status">{here("Processing media…")}</p>}
            {!mediaBusy && !mediaError && mediaItems.length === 0 && <p>{here("No media submitted yet. Add a photo or video above to get started.")}</p>}
            {mediaItems.length > 0 && <>
              <p>{here("Approved ones can be shared with everybody.")}</p>
              <div role="group" aria-label={here("Filter submissions")} className="v-media-kinds">
                {(["all", "approved", "pending", "rejected"] as const).map((status) => (
                  <button key={status} type="button" aria-pressed={mediaFilter === status} onClick={() => setMediaFilter(status)}>
                    {here(status === "all" ? "All" : mediaWords[status])} ({(status === "all" ? mediaItems.length : mediaItems.filter((item) => item.moderationStatus === status).length).toLocaleString(dateLocale(language))})
                  </button>
                ))}
              </div>
              {shown.length === 0 && <p role="status">{here("There is nothing of this kind.")}</p>}
              <ul className="v-media">{shown.map((item) => {
                const approved = item.moderationStatus === "approved";
                return <li key={item.id}>
                  <figure>{item.url ? item.mediaType === "photo"
                    ? <a href={item.url} target="_blank" rel="noopener noreferrer" aria-label={here("Open full-size photo")}><img src={item.url} alt={item.caption || here("Campaign submission")} loading="lazy" /></a>
                    : <video src={item.url} controls preload="metadata" playsInline aria-label={item.caption || here("Campaign video")} />
                    : <p>{here("Preview unavailable")}</p>}</figure>
                  <strong>{item.caption || here(item.mediaType === "photo" ? "Picture" : "Video")}</strong>
                  <span data-state={item.moderationStatus}>{here(mediaWords[item.moderationStatus as keyof typeof mediaWords] ?? "Waiting for review")}</span>
                  {item.moderationStatus === "rejected" && item.rejectionReason && <p>{here("Reason:")} {item.rejectionReason}</p>}
                  <div className="v-media-do">
                    {approved && <button type="button" disabled={mediaBusy} onClick={() => void handleMediaAction(item,"share_media")}>{here("Share")}</button>}
                    <button type="button" disabled={mediaBusy} onClick={() => void handleMediaAction(item,"download_media")}>{here("Download")}</button>
                    <button type="button" disabled={mediaBusy} onClick={() => void handleMediaAction(item,"delete_media")}>{here("Delete")}</button>
                  </div>
                </li>;
              })}</ul>
            </>}
          </section>
        )}

        {activeSection === "help" && (
          <section aria-labelledby="supporter-help-title">
            <h2 id="supporter-help-title">{t("account.dashboard.portal.helpTitle")}</h2>
            <p className="v-acct-lead">{t("account.dashboard.portal.officialUpdatesUnavailable")}</p>
            {dashboard.campaignPath && <div className="v-acct-ways"><a className="primary-link-button" href={dashboard.campaignPath}>{here("Open the campaign")}</a></div>}
            <h3>{t("account.dashboard.portal.accountHelpTitle")}</h3>
            <p className="v-acct-lead">{t("account.dashboard.portal.accountHelp")}</p>
            <SupportContactLine topic="My account" />
          </section>
        )}
      </div>

      {authorizedDestinationCount > 1 && (
        <button className="secondary-button supporter-workspace-switch" type="button" onClick={onSwitchWorkspace}>
          {t("account.dashboard.switchWorkspace")}
        </button>
      )}
    </section>
  );
}
