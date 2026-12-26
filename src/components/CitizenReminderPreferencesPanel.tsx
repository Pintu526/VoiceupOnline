import { here, tell } from "../i18n/phrases";
import { useCallback, useEffect, useState } from "react";
import {
  fetchMyReminderPreferences,
  saveMyReminderPreference,
  type ReminderChannel,
  type ReminderFrequency,
  type ReminderPreference
} from "../businessOs/reminderPreferencesClient";

const CHANNELS: Array<{ key: ReminderChannel; label: string }> = [
  { key: "email", label: "Email" },
  { key: "whatsapp", label: "WhatsApp" },
  { key: "sms", label: "SMS" }
];

export function CitizenReminderPreferencesPanel({ workspaceId, campaignId }: { workspaceId: string; campaignId: string }) {
  const [prefs, setPrefs] = useState<ReminderPreference[]>([]);
  const [deliveryEnabled, setDeliveryEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string>("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [optIn, setOptIn] = useState<Record<ReminderChannel, boolean>>({ email: false, whatsapp: false, sms: false });

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const state = await fetchMyReminderPreferences(workspaceId, campaignId);
      setPrefs(state.preferences);
      setDeliveryEnabled(state.automatedDeliveryEnabled);
    } catch {
      setError("Sign in to manage campaign reminder preferences.");
    } finally {
      setLoading(false);
    }
  }, [workspaceId, campaignId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(channel: ReminderChannel, frequency: ReminderFrequency) {
    const existing = prefs.find((p) => p.channel === channel);
    if (frequency !== "off" && !optIn[channel]) {
      setError("Confirm explicit opt-in consent before enabling reminders on this channel.");
      return;
    }
    setBusy(channel);
    setError("");
    setNotice("");
    try {
      await saveMyReminderPreference({
        workspaceId,
        campaignId,
        channel,
        frequency,
        explicitOptIn: frequency !== "off" ? optIn[channel] : false,
        expectedRevision: existing?.revision ?? 0
      });
      setNotice(`Saved ${channel} reminder preference (${frequency}).`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? `Could not save preference (${err.message}).` : "Could not save preference.");
      await load();
    } finally {
      setBusy("");
    }
  }

  return (
    <section className="form-stack" aria-label={here("Campaign reminder preferences")}>
      <div className="info-message" role="status">
        {deliveryEnabled
          ? here("Opt-in reminders respect your selected cadence and monthly cap.")
          : here("Preference storage active (automated external dispatch is disabled at INR 0). You may opt in or opt out at any time.")}
      </div>
      {error && <p role="alert" className="error-message">{tell(error)}</p>}
      {notice && <p role="status" className="success-message">{tell(notice)}</p>}
      {loading ? (
        <p className="field-hint">{here("Loading reminder preferences…")}</p>
      ) : (
        CHANNELS.map(({ key, label }) => {
          const current = prefs.find((p) => p.channel === key);
          return (
            <div key={key} className="panel" style={{ display: "grid", gap: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <strong>{label}</strong>
                <small>{current ? `Current: ${current.frequency} (cap ${current.maxPerMonth}/mo · r${current.revision})` : here("Not opted in (off)")}</small>
              </div>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={optIn[key]}
                  disabled={busy === key}
                  onChange={(e) => setOptIn((prev) => ({ ...prev, [key]: e.target.checked }))}
                />
                <span>{here("I explicitly consent to opt-in")}{" "}{label}{" "}{here("campaign updates (I can opt out anytime).")}</span>
              </label>
              <div className="button-row" style={{ flexWrap: "wrap", gap: 6 }}>
                {(["daily", "weekly", "monthly", "off"] as ReminderFrequency[]).map((freq) => (
                  <button
                    key={freq}
                    type="button"
                    className={current?.frequency === freq ? "primary-button" : "secondary-button"}
                    disabled={busy === key}
                    onClick={() => void save(key, freq)}
                  >
                    {freq === "off" ? here("Opt out / Off") : freq}
                  </button>
                ))}
              </div>
            </div>
          );
        })
      )}
    </section>
  );
}
