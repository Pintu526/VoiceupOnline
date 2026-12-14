import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "../i18n/useTranslation";
import { invokePublicCampaignLocationCatalog } from "../backend.ts";
import type { PersistedCanonicalLocationReference } from "../businessOs/location/persistence/PersistedLocationReference.ts";
import { PublicCampaignCanonicalLocationPicker } from "../businessOs/location/ui";
import {
  loadDependentAccountManifest,
  submitDependentParticipation,
  type DependentAccountManifest
} from "../dependentAccounts.ts";
import {
  dependentCampaignRequiresCanonicalLocation,
  isDependentGeographyField
} from "../dependentGeography.ts";
import { getCurrentSupporterIdentity, getSupporterAuthClient } from "../supporterAuth.ts";
import type { Campaign, SignerRequiredField } from "../types";

const allowedFields: SignerRequiredField[] = [
  "name",
  "address",
  "postalCode",
  "country",
  "state",
  "district",
  "block",
  "panchayat"
];

export function DependentCampaignParticipation({ campaign }: { campaign: Campaign }) {
  // A changed campaign contract must not retain consent, profile or geography from a previous view.
  return <DependentParticipationForm key={JSON.stringify(campaign)} campaign={campaign} />;
}

function DependentParticipationForm({ campaign }: { campaign: Campaign }) {
  const { t } = useTranslation();
  const tr = (key: string) => t("dependentParticipation." + key);
  const [manifest, setManifest] = useState<DependentAccountManifest>();
  const [profile, setProfile] = useState<Record<string, string>>({});
  const [locationReference, setLocationReference] = useState<PersistedCanonicalLocationReference | null>(null);
  const [locationLabel, setLocationLabel] = useState("");
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [accessFailed, setAccessFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const generation = useRef(0);
  const mounted = useRef(false);
  const submission = useRef<object | null>(null);
  const required = useMemo(() => campaign.requiredFields ?? [], [campaign.requiredFields]);
  const profileFields = useMemo(() => required.filter(field => !isDependentGeographyField(field)), [required]);
  const canonicalLocationRequired = useMemo(
    () => dependentCampaignRequiresCanonicalLocation(campaign),
    [campaign]
  );
  const profileComplete = useMemo(
    () => profileFields.every(field => (profile[field] ?? "").trim().length > 0),
    [profile, profileFields]
  );
  const eligibleCampaign = campaign.status === "Published"
    && campaign.screenOtpEnabled === false
    && campaign.smsOtpEnabled === false
    && !required.includes("phone")
    && !required.includes("email")
    && required.every(field => allowedFields.includes(field));

  useEffect(() => {
    let active = true;
    mounted.current = true;
    const refresh = async () => {
      const request = ++generation.current;
      const current = () => active && request === generation.current;
      setManifest(undefined);
      setProfile({});
      setLocationReference(null);
      setLocationLabel("");
      setConsentAccepted(false);
      setMessage("");
      setAccessFailed(false);
      setBusy(false);
      submission.current = null;
      let recognizedDependent = false;
      try {
        const identity = await getCurrentSupporterIdentity();
        if (!identity?.dependentAccount) {
          return;
        }
        if (!current()) return;
        recognizedDependent = true;
        const next = await loadDependentAccountManifest(identity.id);
        const completionIdentity = await getCurrentSupporterIdentity();
        if (!current()) return;
        if (!completionIdentity || completionIdentity.id !== identity.id || !completionIdentity.dependentAccount) return;
        setManifest(next);
      } catch {
        if (current()) {
          setManifest(undefined);
          setAccessFailed(recognizedDependent);
        }
      }
    };
    void refresh();
    const subscription = getSupporterAuthClient().auth.onAuthStateChange(() => {
      // Invalidate synchronously; do not call provider methods inside its auth callback.
      generation.current += 1;
      setManifest(undefined);
      setAccessFailed(false);
      queueMicrotask(() => { if (active) void refresh(); });
    });
    return () => {
      active = false;
      mounted.current = false;
      generation.current += 1;
      subscription.data.subscription.unsubscribe();
    };
  }, [reload]);

  async function submit() {
    if (!manifest || manifest.status !== "active" || manifest.approvalStatus !== "approved"
      || !eligibleCampaign || !profileComplete || !consentAccepted || busy || submission.current
      || manifest.participations.some(item => item.campaignId === campaign.id)) return;
    const operation = {};
    submission.current = operation;
    const request = generation.current;
    const current = () => mounted.current && request === generation.current;
    setBusy(true);
    setMessage("");
    try {
      if (canonicalLocationRequired && !locationReference) throw new Error("canonical_location_required");
      const principal = await getCurrentSupporterIdentity();
      if (!current()) return;
      if (!principal?.dependentAccount || principal.id !== manifest.authUserId) {
        setManifest(undefined);
        throw new Error("account_changed");
      }
      await submitDependentParticipation({
        campaignId: campaign.id,
        campaignSlug: campaign.slug,
        consentText: campaign.consentText,
        consentGranted: consentAccepted,
        profile,
        locationReference
      });
      const identity = await getCurrentSupporterIdentity();
      if (!current()) return;
      if (!identity?.dependentAccount || identity.id !== manifest.authUserId) {
        setManifest(undefined);
        throw new Error("account_changed");
      }
      const next = await loadDependentAccountManifest(identity.id);
      const completionIdentity = await getCurrentSupporterIdentity();
      if (!current()) return;
      if (!completionIdentity || completionIdentity.id !== identity.id || !completionIdentity.dependentAccount) {
        setManifest(undefined);
        throw new Error("account_changed");
      }
      setManifest(next);
      setMessage("sent");
    } catch {
      if (current()) setMessage("unavailable");
    } finally {
      if (submission.current === operation) submission.current = null;
      if (current()) setBusy(false);
    }
  }

  if (!manifest) return accessFailed ? <section className="account-state-card" role="status">
    <p>{tr("loadUnavailable")}</p>
    <button className="secondary-button" type="button" onClick={() => setReload(value => value + 1)}>{t("accountSession.retry")}</button>
  </section> : null;
  const existing = manifest.participations.find(item => item.campaignId === campaign.id);
  return <section className="account-state-card" aria-labelledby="dependent-participation-title">
    <h2 id="dependent-participation-title">{tr("title")}</h2>
    <p>{tr("signedInAs")} <bdi>{manifest.chosenId}</bdi> · {t("account.enrollment.permanentAccount")} <bdi>{manifest.accountId}</bdi></p>
    {!eligibleCampaign
      ? <p>{tr("ineligible")}</p>
      : manifest.status !== "active" || manifest.approvalStatus !== "approved"
        ? <p role="status">{tr("activationRequired")}</p>
      : existing
        ? <p role="status">{tr("authorization")}: <strong>{t("dependentDashboard." + (["pending", "approved", "rejected"].includes(existing.decision) ? existing.decision : "unknown"))}</strong>. {existing.decision !== "approved" && t("dependentDashboard.notCounted")}</p>
        : <div className="form-stack" aria-busy={busy}>
          {profileFields.map(field => <label className="field" key={field} htmlFor={`dependent-${field}`}>
            <span className="label">{tr("field_" + field)} *</span>
            <input
              id={`dependent-${field}`}
              required
              maxLength={500}
              value={profile[field] ?? ""}
              onChange={event => setProfile(current => ({ ...current, [field]: event.target.value }))}
            />
          </label>)}
          <PublicCampaignCanonicalLocationPicker
            campaignSlug={campaign.slug}
            transport={invokePublicCampaignLocationCatalog}
            id="dependent-canonical-location"
            label={tr(canonicalLocationRequired ? "geographyRequired" : "geographyOptional")}
            required={canonicalLocationRequired}
            disabled={busy}
            onChange={(labels, reference) => {
              setLocationReference(reference);
              setLocationLabel([labels.panchayat, labels.block, labels.district, labels.state].filter(Boolean).join(", "));
            }}
            onClear={() => {
              setLocationReference(null);
              setLocationLabel("");
            }}
          />
          {locationReference && <p role="status">
            {tr("selectedGeography")}: {locationLabel || locationReference.labelSnapshot}
          </p>}
          <label>
            <input
              type="checkbox"
              required
              checked={consentAccepted}
              onChange={event => setConsentAccepted(event.target.checked)}
            /> {campaign.consentText}
          </label>
          <p>{tr("privacy")}</p>
          <button
            className="primary-button"
            type="button"
            onClick={() => void submit()}
            disabled={busy || !profileComplete || !consentAccepted || (canonicalLocationRequired && !locationReference)}
          >
            {tr(busy ? "submitting" : "request")}
          </button>
        </div>}
    <button className="secondary-button" type="button" disabled={busy} onClick={() => setReload(value => value + 1)}>{t("account.dependentReviews.refresh")}</button>
    {message && <p role="status">{tr(message)}</p>}
  </section>;
}
