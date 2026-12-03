import { useMemo, useState } from "react";
import {
  BadgeCheck, Building2, CalendarDays, FileText, MapPin,
  MessageCircle, Network, Search, Share2, UserRound, UsersRound, X
} from "lucide-react";
import type { AuthorityRule, Campaign, ScanReviewItem, Signer } from "../../types";
import { GeographicIntelligencePanel } from "../../components/GeographicIntelligencePanel";
import {
  isAppointedCoordinator,
  isVerifiedSupporter,
  geographicSupporterLabel
} from "../../businessOs/geography/GeographicIntelligenceModel";
import { useTranslation } from "../../i18n/useTranslation";

interface MovementCrmEnterpriseTabProps {
  campaigns: Campaign[];
  activeCampaign: Campaign | undefined;
  signers: Signer[];
  campaignSigners: Signer[];
  scanItems: ScanReviewItem[];
  authorities: AuthorityRule[];
}

type MovementSection = "overview" | "supporters" | "coordinators" | "volunteers" |
  "geography" | "authorities" | "communications" | "referrals" | "events" | "documents";

const sections: Array<{ id: MovementSection; icon: typeof Network }> = [
  { id: "overview", icon: Network },
  { id: "supporters", icon: UsersRound },
  { id: "coordinators", icon: Building2 },
  { id: "volunteers", icon: UserRound },
  { id: "geography", icon: MapPin },
  { id: "authorities", icon: BadgeCheck },
  { id: "communications", icon: MessageCircle },
  { id: "referrals", icon: Share2 },
  { id: "events", icon: CalendarDays },
  { id: "documents", icon: FileText }
];

function campaignTitle(campaigns: Campaign[], campaignId: string, fallback: string) {
  return campaigns.find((campaign) => campaign.id === campaignId)?.title ?? fallback;
}

export function MovementCrmEnterpriseTab({
  campaigns,
  activeCampaign,
  signers,
  campaignSigners,
  scanItems,
  authorities
}: MovementCrmEnterpriseTabProps) {
  const { t, language } = useTranslation();
  const [section, setSection] = useState<MovementSection>("overview");
  const [query, setQuery] = useState("");
  const [selectedProfileId, setSelectedProfileId] = useState("");
  const movementSigners = activeCampaign ? campaignSigners : signers;
  const profiles = useMemo(() => movementSigners.slice().sort(
    (left, right) => new Date(right.signedAt).getTime() - new Date(left.signedAt).getTime()
  ), [movementSigners]);
  const filteredProfiles = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase(language);
    if (!normalized) return profiles;
    return profiles.filter((signer) => [signer.name, signer.email, signer.phone, geographicSupporterLabel(signer)]
      .some((value) => value?.toLocaleLowerCase(language).includes(normalized)));
  }, [language, profiles, query]);
  const selectedProfile = profiles.find((profile) => profile.id === selectedProfileId);
  const verifiedCount = movementSigners.filter(isVerifiedSupporter).length;
  const appointedCoordinators = movementSigners.filter(isAppointedCoordinator);
  const pendingCoordinators = movementSigners.filter(
    (signer) => signer.coordinatorApplication?.status === "Pending Approval"
  );
  const potentialVolunteers = movementSigners.filter((signer) => signer.volunteerInterest === true);
  const campaignScanItems = activeCampaign
    ? scanItems.filter((item) => item.campaignId === activeCampaign.id)
    : scanItems;
  const pendingScans = campaignScanItems.filter((item) => item.status === "Needs review").length;
  const activeAuthorities = authorities;

  function renderSetupState(titleKey: string, helpKey: string) {
    return <div className="enterprise-setup-state"><span>{t("enterpriseUx.common.setupRequired")}</span><h3>{t(titleKey)}</h3><p>{t(helpKey)}</p></div>;
  }

  return (
    <section className="enterprise-workspace movement-crm-compact">
      <header className="enterprise-page-header">
        <div><span className="eyebrow"><Network size={14} /> {t("enterpriseUx.crm.eyebrow")}</span><h2>{t("enterpriseUx.crm.title")}</h2><p>{activeCampaign?.title || t("enterpriseUx.command.noCampaign")}</p></div>
        <span className={`enterprise-status status-${activeCampaign?.status?.toLowerCase() || "unavailable"}`}>{activeCampaign?.status || t("enterpriseUx.common.unavailable")}</span>
      </header>

      <nav className="enterprise-section-nav" aria-label={t("enterpriseUx.crm.sectionNavigation")}>
        {sections.map(({ id, icon: Icon }) => (
          <button type="button" key={id} className={section === id ? "is-active" : ""} aria-current={section === id ? "page" : undefined} onClick={() => setSection(id)}><Icon size={16} /><span>{t(`enterpriseUx.crm.sections.${id}`)}</span></button>
        ))}
      </nav>

      {section === "overview" && (
        <div className="enterprise-section-stack">
          <div className="enterprise-kpi-strip">
            <article><UsersRound /><span>{t("enterpriseUx.metrics.supporters")}</span><strong>{movementSigners.length.toLocaleString(language)}</strong><small>{t("enterpriseUx.common.actual")}</small></article>
            <article><BadgeCheck /><span>{t("enterpriseUx.metrics.verified")}</span><strong>{verifiedCount.toLocaleString(language)}</strong><small>{t("enterpriseUx.common.actual")}</small></article>
            <article><Building2 /><span>{t("enterpriseUx.metrics.coordinators")}</span><strong>{appointedCoordinators.length.toLocaleString(language)}</strong><small>{t("enterpriseUx.metrics.authoritativeAssignments")}</small></article>
            <article><UserRound /><span>{t("enterpriseUx.metrics.assignedVolunteers")}</span><strong>—</strong><small>{t("enterpriseUx.common.dataUnavailable")}</small></article>
            <article><BadgeCheck /><span>{t("enterpriseUx.metrics.pendingApprovals")}</span><strong>{pendingCoordinators.length.toLocaleString(language)}</strong><small>{t("enterpriseUx.common.currentQueue")}</small></article>
            <article><FileText /><span>{t("enterpriseUx.metrics.pendingScans")}</span><strong>{pendingScans.toLocaleString(language)}</strong><small>{t("enterpriseUx.common.currentQueue")}</small></article>
          </div>
          <div className="enterprise-command-grid">
            <GeographicIntelligencePanel campaign={activeCampaign} signers={movementSigners} compact />
            <section className="enterprise-section">
              <div className="enterprise-section-heading"><div><span className="eyebrow">{t("enterpriseUx.crm.operations")}</span><h3>{t("enterpriseUx.crm.operationalSummary")}</h3></div></div>
              <div className="readiness-list">
                <button type="button" onClick={() => setSection("supporters")}><span>{t("enterpriseUx.metrics.supporters")}</span><strong>{movementSigners.length}</strong></button>
                <button type="button" onClick={() => setSection("coordinators")}><span>{t("enterpriseUx.metrics.pendingApprovals")}</span><strong>{pendingCoordinators.length}</strong></button>
                <button type="button" onClick={() => setSection("volunteers")}><span>{t("enterpriseUx.metrics.potentialVolunteers")}</span><strong>{potentialVolunteers.length}</strong></button>
                <button type="button" onClick={() => setSection("authorities")}><span>{t("enterpriseUx.crm.sections.authorities")}</span><strong>{activeAuthorities.length}</strong></button>
              </div>
              <p className="enterprise-data-note">{t("enterpriseUx.crm.truthfulnessNote")}</p>
            </section>
          </div>
          <section className="enterprise-section">
            <div className="enterprise-section-heading"><div><span className="eyebrow">{t("enterpriseUx.command.activity.eyebrow")}</span><h3>{t("enterpriseUx.command.recentActivity")}</h3></div></div>
            <div className="compact-activity-list">
              {profiles.slice(0, 5).map((profile) => <div key={profile.id}><BadgeCheck size={15} /><span><strong>{profile.name || t("enterpriseUx.common.unnamedSupporter")}</strong><small>{campaignTitle(campaigns, profile.campaignId, t("enterpriseUx.common.unknownCampaign"))}</small></span><time>{new Date(profile.signedAt).toLocaleDateString(language)}</time></div>)}
              {profiles.length === 0 && <div className="enterprise-empty-state"><strong>{t("enterpriseUx.crm.noSupporters")}</strong></div>}
            </div>
          </section>
        </div>
      )}

      {section === "supporters" && (
        <section className="enterprise-section">
          <div className="enterprise-toolbar">
            <div><span className="eyebrow">{t("enterpriseUx.crm.sections.supporters")}</span><h3>{filteredProfiles.length.toLocaleString(language)} {t("enterpriseUx.metrics.supporters")}</h3></div>
            <label className="enterprise-search"><Search size={16} /><span className="sr-only">{t("enterpriseUx.common.search")}</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("enterpriseUx.crm.searchSupporters")} /></label>
          </div>
          <div className="enterprise-table-wrap"><table className="enterprise-table">
            <thead><tr><th>{t("enterpriseUx.crm.table.supporter")}</th><th>{t("enterpriseUx.crm.table.location")}</th><th>{t("enterpriseUx.crm.table.verification")}</th><th>{t("enterpriseUx.crm.table.source")}</th><th>{t("enterpriseUx.crm.table.signed")}</th><th>{t("enterpriseUx.geo.action")}</th></tr></thead>
            <tbody>{filteredProfiles.slice(0, 100).map((profile) => (
              <tr key={profile.id}><th scope="row"><strong>{profile.name || t("enterpriseUx.common.unnamedSupporter")}</strong><small>{profile.email || profile.phone || t("enterpriseUx.common.noContact")}</small></th><td>{geographicSupporterLabel(profile) || t("enterpriseUx.common.unavailable")}</td><td><span className={`enterprise-status ${isVerifiedSupporter(profile) ? "status-published" : "status-unavailable"}`}>{isVerifiedSupporter(profile) ? t("enterpriseUx.common.verified") : t("enterpriseUx.common.pending")}</span></td><td>{profile.source}</td><td>{new Date(profile.signedAt).toLocaleDateString(language)}</td><td><button className="table-action" type="button" onClick={() => setSelectedProfileId(profile.id)}>{t("enterpriseUx.common.view")}</button></td></tr>
            ))}</tbody>
          </table></div>
          {filteredProfiles.length > 100 && <p className="enterprise-data-note">{t("enterpriseUx.crm.firstHundred")}</p>}
        </section>
      )}

      {section === "coordinators" && (
        <section className="enterprise-section">
          <div className="enterprise-section-heading"><div><span className="eyebrow">{t("enterpriseUx.crm.sections.coordinators")}</span><h3>{t("enterpriseUx.crm.coordinatorAssignments")}</h3></div><strong>{appointedCoordinators.length}</strong></div>
          <p className="enterprise-data-note">{t("enterpriseUx.crm.coordinatorTruth")}</p>
          <div className="enterprise-table-wrap"><table className="enterprise-table"><thead><tr><th>{t("enterpriseUx.crm.table.supporter")}</th><th>{t("enterpriseUx.crm.table.level")}</th><th>{t("enterpriseUx.crm.table.location")}</th><th>{t("enterpriseUx.crm.table.status")}</th></tr></thead><tbody>{appointedCoordinators.map((profile) => <tr key={profile.id}><th scope="row">{profile.name || t("enterpriseUx.common.unnamedSupporter")}</th><td>{profile.coordinatorApplication?.requestedLevel || t("enterpriseUx.common.unavailable")}</td><td>{geographicSupporterLabel(profile) || t("enterpriseUx.common.unavailable")}</td><td>{t("enterpriseUx.common.appointed")}</td></tr>)}</tbody></table></div>
          {appointedCoordinators.length === 0 && <div className="enterprise-empty-state"><strong>{t("enterpriseUx.crm.noCoordinators")}</strong><p>{t("enterpriseUx.crm.noCoordinatorsHelp")}</p></div>}
        </section>
      )}

      {section === "volunteers" && (
        <section className="enterprise-section">
          <div className="enterprise-section-heading"><div><span className="eyebrow">{t("enterpriseUx.crm.sections.volunteers")}</span><h3>{t("enterpriseUx.crm.volunteerPipeline")}</h3></div></div>
          <div className="enterprise-kpi-strip small"><article><UserRound /><span>{t("enterpriseUx.metrics.potentialVolunteers")}</span><strong>{potentialVolunteers.length}</strong><small>{t("enterpriseUx.crm.interestOnly")}</small></article><article><BadgeCheck /><span>{t("enterpriseUx.metrics.registeredVolunteers")}</span><strong>—</strong><small>{t("enterpriseUx.common.dataUnavailable")}</small></article><article><UsersRound /><span>{t("enterpriseUx.metrics.assignedVolunteers")}</span><strong>—</strong><small>{t("enterpriseUx.common.dataUnavailable")}</small></article></div>
          <p className="enterprise-data-note">{t("enterpriseUx.crm.volunteerTruth")}</p>
        </section>
      )}

      {section === "geography" && <GeographicIntelligencePanel campaign={activeCampaign} signers={movementSigners} />}

      {section === "authorities" && (
        <section className="enterprise-section">
          <div className="enterprise-section-heading"><div><span className="eyebrow">{t("enterpriseUx.crm.sections.authorities")}</span><h3>{t("enterpriseUx.crm.authorityRoutes")}</h3></div><strong>{activeAuthorities.length}</strong></div>
          <div className="enterprise-table-wrap"><table className="enterprise-table"><thead><tr><th>{t("enterpriseUx.crm.table.authority")}</th><th>{t("enterpriseUx.crm.table.department")}</th><th>{t("enterpriseUx.crm.table.level")}</th><th>{t("enterpriseUx.crm.table.location")}</th></tr></thead><tbody>{activeAuthorities.map((authority) => <tr key={authority.id}><th scope="row">{authority.name}</th><td>{authority.department}</td><td>{authority.level}</td><td>{[authority.state, authority.district, authority.block].filter(Boolean).join(" · ") || t("enterpriseUx.common.notApplicable")}</td></tr>)}</tbody></table></div>
          {activeAuthorities.length === 0 && <div className="enterprise-empty-state"><strong>{t("enterpriseUx.crm.noAuthorities")}</strong></div>}
        </section>
      )}

      {section === "communications" && renderSetupState("enterpriseUx.crm.setup.communications", "enterpriseUx.crm.setup.communicationsHelp")}
      {section === "referrals" && renderSetupState("enterpriseUx.crm.setup.referrals", "enterpriseUx.crm.setup.referralsHelp")}
      {section === "events" && renderSetupState("enterpriseUx.crm.setup.events", "enterpriseUx.crm.setup.eventsHelp")}
      {section === "documents" && renderSetupState("enterpriseUx.crm.setup.documents", "enterpriseUx.crm.setup.documentsHelp")}

      {selectedProfile && (
        <aside className="enterprise-drawer" aria-label={t("enterpriseUx.crm.supporterDetail")}>
          <button className="icon-button" type="button" onClick={() => setSelectedProfileId("")} aria-label={t("enterpriseUx.common.close")}><X /></button><span className="eyebrow">{t("enterpriseUx.crm.supporterDetail")}</span><h3>{selectedProfile.name || t("enterpriseUx.common.unnamedSupporter")}</h3>
          <dl className="enterprise-definition-list"><div><dt>{t("enterpriseUx.crm.table.location")}</dt><dd>{geographicSupporterLabel(selectedProfile) || t("enterpriseUx.common.unavailable")}</dd></div><div><dt>{t("enterpriseUx.crm.table.verification")}</dt><dd>{isVerifiedSupporter(selectedProfile) ? t("enterpriseUx.common.verified") : t("enterpriseUx.common.pending")}</dd></div><div><dt>{t("enterpriseUx.crm.table.source")}</dt><dd>{selectedProfile.source}</dd></div><div><dt>{t("enterpriseUx.metrics.potentialVolunteers")}</dt><dd>{selectedProfile.volunteerInterest ? t("enterpriseUx.common.yes") : t("enterpriseUx.common.no")}</dd></div></dl>
        </aside>
      )}
    </section>
  );
}
