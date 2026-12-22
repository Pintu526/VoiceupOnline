import { AlertTriangle, CheckCircle2, Clock3, ShieldCheck } from "lucide-react";
import type { AuditLogEntry } from "../../types";
import { Panel } from "../../ui/Panel";
import { useTranslation } from "../../i18n/useTranslation";

function relativeTime(iso: string, t: (key: string) => string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return t("workspace.activity.justNow");
  if (minutes < 60) return `${minutes}${t("workspace.activity.minutesAgo")}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}${t("workspace.activity.hoursAgo")}`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}${t("workspace.activity.daysAgo")}`;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

function getActionTone(action: AuditLogEntry["action"]) {
  const safe = String(action ?? "");
  if (safe.includes("deleted") || safe.includes("archived")) return "warning";
  if (safe.includes("published") || safe.includes("created") || safe.includes("saved")) return "success";
  return "neutral";
}

function getActionLabel(action: AuditLogEntry["action"]) {
  const safe = String(action ?? "event");
  return safe
    .split(".")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

interface ActivityTabProps {
  auditLogs: AuditLogEntry[];
}

export function ActivityTab({ auditLogs }: ActivityTabProps) {
  const { t } = useTranslation();
  const sortedLogs = [...auditLogs].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  const safetyEvents = sortedLogs.filter((entry) => {
    const safe = String(entry.action ?? "");
    return safe.includes("deleted") || safe.includes("archived");
  }).length;
  const campaignEvents = sortedLogs.filter((entry) => String(entry.action ?? "").startsWith("campaign.")).length;
  const locationEvents = sortedLogs.filter((entry) => String(entry.action ?? "").startsWith("location.")).length;

  return (
    <section className="page-stack">
      <Panel title={t("workspace.activity.title")} icon={<ShieldCheck />}>
        <div className="audit-summary-grid">
          <div className="audit-summary-card">
            <Clock3 size={20} />
            <span>{t("workspace.activity.totalEvents")}</span>
            <strong>{sortedLogs.length.toLocaleString()}</strong>
          </div>
          <div className="audit-summary-card">
            <CheckCircle2 size={20} />
            <span>{t("workspace.activity.campaignEvents")}</span>
            <strong>{campaignEvents.toLocaleString()}</strong>
          </div>
          <div className="audit-summary-card">
            <ShieldCheck size={20} />
            <span>{t("workspace.activity.locationEvents")}</span>
            <strong>{locationEvents.toLocaleString()}</strong>
          </div>
          <div className="audit-summary-card">
            <AlertTriangle size={20} />
            <span>{t("workspace.activity.safetyEvents")}</span>
            <strong>{safetyEvents.toLocaleString()}</strong>
          </div>
        </div>

        {sortedLogs.length === 0 ? (
          <div className="empty-state compact-empty">
            <span className="eyebrow">{t("workspace.activity.auditReady")}</span>
            <h2>{t("workspace.activity.emptyTitle")}</h2>
            <p>{t("workspace.activity.emptyHelp")}</p>
          </div>
        ) : (
          <div className="activity-list">
            {sortedLogs.map((entry) => (
              <div className={`activity-card ${getActionTone(entry.action)}`} key={entry.id}>
                <div>
                  <strong>{entry.description}</strong>
                  <span>{getActionLabel(entry.action)}</span>
                  <div className="audit-chip-row">
                    <span>{entry.actor}</span>
                    {entry.campaignId && <span>{t("workspace.activity.campaign")} {entry.campaignId}</span>}
                    {entry.metadata &&
                      Object.entries(entry.metadata ?? {}).slice(0, 3).map(([key, value]) => (
                        <span key={key}>{key}: {String(value)}</span>
                      ))}
                  </div>
                </div>
                <small>
                  <time dateTime={entry.createdAt} title={new Date(entry.createdAt).toLocaleString("en-IN")}>
                    {relativeTime(entry.createdAt, t)}
                  </time>
                </small>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </section>
  );
}
