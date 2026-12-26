import { here } from "../i18n/phrases";
import { useEffect, useRef, useState } from "react";
import { Bell, Mail, ShieldCheck } from "lucide-react";
import { invokeCampaignNotificationPolicies } from "../backend";

const events = [
  ["campaign.published", "Campaign published"],
  ["campaign.paused", "Campaign paused"],
  ["campaign.resumed", "Campaign resumed"],
  ["campaign.closed", "Campaign closed"]
] as const;

type Policy = {
  event_type: string;
  channel: string;
  enabled: boolean;
  revision: number;
};

type Props = {
  workspaceId: string;
  campaignId: string;
  campaignTitle: string;
};

export function CampaignNotificationSettingsPanel({
  workspaceId, campaignId, campaignTitle
}: Props) {
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [deliveryEnabled, setDeliveryEnabled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState("");
  const [message, setMessage] = useState("");
  const [reload, setReload] = useState(0);
  const generation = useRef(0);
  const busy = useRef(false);

  useEffect(() => {
    const current = ++generation.current;
    busy.current = false;
    setLoading(true);
    setLoaded(false);
    setPolicies([]);
    setDeliveryEnabled(null);
    setSaving("");
    setMessage("");

    invokeCampaignNotificationPolicies({
      action: "list", workspaceId, campaignId
    }).then(raw => {
      if (generation.current !== current) return;
      const data = raw as { policies?: Policy[]; deliveryEnabled?: boolean };

      if (!Array.isArray(data?.policies)) {
        throw new Error("invalid_response");
      }

      setDeliveryEnabled(typeof data.deliveryEnabled === "boolean" ? data.deliveryEnabled : null);
      setPolicies(data.policies);
      setLoaded(true);
    }).catch(() => {
      if (generation.current !== current) return;
      setMessage("Notification settings could not be loaded. Retry when the service is available.");
    }).finally(() => {
      if (generation.current === current) setLoading(false);
    });

    return () => { generation.current++; };
  }, [workspaceId, campaignId, reload]);

  async function save(eventType: string, enabled: boolean) {
    if (busy.current || !loaded) return;

    const current = generation.current;
    const previous = policies.find(
      p => p.event_type === eventType && p.channel === "email"
    );

    busy.current = true;
    setSaving(eventType);
    setMessage("");

    try {
      const raw = await invokeCampaignNotificationPolicies({
        action: "save", workspaceId, campaignId,
        policy: {
          eventType, channel: "email", enabled,
          expectedRevision: previous?.revision ?? 0
        }
      });

      if (generation.current !== current) return;

      const data = raw as { policy?: Policy; deliveryEnabled?: boolean };
      const policy = data?.policy;

      if (!policy ||
          policy.event_type !== eventType ||
          policy.channel !== "email" ||
          policy.enabled !== enabled ||
          policy.revision !== (previous?.revision ?? 0) + 1) {
        throw new Error("invalid_response");
      }

      setPolicies(old => [
        ...old.filter(p =>
          !(p.event_type === eventType && p.channel === "email")
        ),
        policy
      ]);

      setDeliveryEnabled(typeof data.deliveryEnabled === "boolean" ? data.deliveryEnabled : null);
      setMessage("Preference saved.");
    } catch (error) {
      if (generation.current !== current) return;

      setLoaded(false);
      setDeliveryEnabled(null);
      setMessage(
        error instanceof Error &&
        error.message === "notification_revision_conflict"
          ? "Settings changed elsewhere. Reload before saving again."
          : "Save could not be confirmed. Reload before retrying."
      );
    } finally {
      if (generation.current === current) {
        busy.current = false;
        setSaving("");
      }
    }
  }

  return (
    <section className="wide" style={{
      border: "1px solid var(--border, #cbd5e1)",
      borderRadius: 14, padding: 20, marginBlock: 12
    }}>
      <div style={{display:"flex", gap:12, alignItems:"center"}}>
        <Bell size={22} aria-hidden="true" />
        <div>
          <h3 style={{margin:0}}>{here("Notification settings")}</h3>
          <small>{campaignTitle}</small>
        </div>
      </div>

      <div style={{
        display:"flex", gap:10, alignItems:"center",
        marginBlock:16, padding:12, borderRadius:8,
        background:"rgba(100,116,139,.10)"
      }}>
        <ShieldCheck size={20} aria-hidden="true" />
        <small>
          {deliveryEnabled === true
            ? here("Automatic email delivery is enabled. Enabled preferences apply to eligible administrators.")
            : deliveryEnabled === false
              ? here("Configuration mode. Automatic email delivery is disabled.")
              : here("Automatic email delivery status is unavailable.")}
        </small>
      </div>

      <div style={{
        display:"flex", justifyContent:"space-between",
        alignItems:"center", paddingBlock:8
      }}>
        <strong>{here("Administrator notifications")}</strong>
        <span><Mail size={16} aria-hidden="true" />{" "}{here("Email")}</span>
      </div>

      {events.map(([eventType, label]) => {
        const policy = policies.find(p =>
          p.event_type === eventType && p.channel === "email"
        );

        return (
          <label key={eventType} style={{
            display:"flex", justifyContent:"space-between",
            alignItems:"center", gap:12, paddingBlock:14,
            borderTop:"1px solid var(--border, #cbd5e1)"
          }}>
            <span>
              <strong>{label}</strong>
              <small style={{display:"block"}}>
                {saving === eventType
                  ? here("Saving preference...")
                  : here("Notify authorized administrators")}
              </small>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={policy?.enabled === true}
              disabled={loading || !loaded || Boolean(saving)}
              onChange={e => void save(eventType, e.target.checked)}
            />
          </label>
        );
      })}

      <div style={{
        borderTop:"1px solid var(--border, #cbd5e1)",
        paddingTop:12, display:"grid", gap:8
      }}>
        <small>{here("SMS: Not available")}</small>
        <small>{here("WhatsApp: Not available")}</small>
        <small>{here("SMS OTP settings are managed separately.")}</small>
      </div>

      <div role="status" aria-live="polite" style={{marginTop:12}}>
        {loading ? here("Loading notification settings...") : message}
      </div>

      {!loading && !loaded && (
        <button
          type="button"
          className="secondary-button"
          onClick={() => setReload(n => n + 1)}
        >
          {here("Reload settings")}
        </button>
      )}
    </section>
  );
}