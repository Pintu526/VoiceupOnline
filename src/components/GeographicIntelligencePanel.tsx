import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, Map, RotateCcw } from "lucide-react";
import type { Campaign, Signer } from "../types";
import {
  buildGeographicIntelligenceModel,
  defaultGeographicSelection,
  geographicDrillLevels,
  geographicMetricValue,
  type GeographicDrillLevel,
  type GeographicMetric,
  type GeographicSelection
} from "../businessOs/geography/GeographicIntelligenceModel";
import { useTranslation } from "../i18n/useTranslation";

interface GeographicIntelligencePanelProps {
  campaign: Campaign | undefined;
  signers: Signer[];
  compact?: boolean;
}

const metricKeys: GeographicMetric[] = [
  "supporters",
  "verified",
  "coordinators",
  "fieldCollection"
];

export function GeographicIntelligencePanel({
  campaign,
  signers,
  compact = false
}: GeographicIntelligencePanelProps) {
  const { t } = useTranslation();
  const [metric, setMetric] = useState<GeographicMetric>("supporters");
  const [selection, setSelection] = useState<GeographicSelection[]>(() => defaultGeographicSelection(campaign));
  useEffect(() => {
    setSelection(defaultGeographicSelection(campaign));
  }, [campaign?.id, campaign?.campaignScope, campaign?.locationReference]);
  const levelIndex = Math.min(selection.length, geographicDrillLevels.length - 1);
  const level = geographicDrillLevels[levelIndex];
  const model = useMemo(
    () => buildGeographicIntelligenceModel(signers, level, selection),
    [level, selection, signers]
  );
  const maxValue = Math.max(1, ...model.rows.map((row) => geographicMetricValue(row, metric)));
  const visibleRows = compact ? model.rows.slice(0, 6) : model.rows;

  function drillDown(canonicalNodeId: string, label: string) {
    if (levelIndex >= geographicDrillLevels.length - 1) return;
    setSelection((current) => [...current, { level, canonicalNodeId, label }]);
  }

  return (
    <section className={`geo-intelligence${compact ? " is-compact" : ""}`} aria-labelledby="geo-intelligence-title">
      <header className="enterprise-section-heading">
        <div>
          <span className="eyebrow">{t("enterpriseUx.geo.eyebrow")}</span>
          <h3 id="geo-intelligence-title">{t("enterpriseUx.geo.title")}</h3>
          <p>{campaign?.state || campaign?.country || t("enterpriseUx.geo.indiaScope")}</p>
        </div>
        <label className="compact-select">
          <span>{t("enterpriseUx.geo.metric")}</span>
          <select value={metric} onChange={(event) => setMetric(event.target.value as GeographicMetric)}>
            {metricKeys.map((key) => (
              <option key={key} value={key}>{t(`enterpriseUx.geo.metrics.${key}`)}</option>
            ))}
          </select>
        </label>
      </header>

      <div className="geo-breadcrumbs" aria-label={t("enterpriseUx.geo.breadcrumbs")}>
        <button type="button" onClick={() => setSelection([])}>{t("enterpriseUx.geo.india")}</button>
        {selection.map((item, index) => (
          <button key={item.canonicalNodeId} type="button" onClick={() => setSelection((current) => current.slice(0, index + 1))}>
            {item.label}
          </button>
        ))}
        <span>{t(`enterpriseUx.geo.levels.${level}`)}</span>
      </div>

      <div className="geo-workspace">
        <div className="geo-boundary-state" role="status">
          <Map aria-hidden="true" />
          <strong>{t("enterpriseUx.geo.boundaryUnavailable")}</strong>
          <p>{t("enterpriseUx.geo.boundaryUnavailableHelp")}</p>
          <small>{t("enterpriseUx.geo.boundarySource")}</small>
        </div>

        <div className="geo-ranking" aria-label={t("enterpriseUx.geo.dataView")}>
          {visibleRows.map((row) => {
            const value = geographicMetricValue(row, metric);
            return (
              <button
                className="geo-ranking-row"
                type="button"
                key={row.key}
                onClick={() => drillDown(row.canonicalNodeId, row.label)}
                disabled={levelIndex >= geographicDrillLevels.length - 1}
              >
                <span>{row.label}</span>
                <span className="geo-ranking-track" aria-hidden="true">
                  <span style={{ width: `${Math.max(4, (value / maxValue) * 100)}%` }} />
                </span>
                <strong>{value.toLocaleString()}</strong>
              </button>
            );
          })}
          {visibleRows.length === 0 && (
            <div className="enterprise-empty-state">
              <strong>{t("enterpriseUx.geo.empty")}</strong>
              <p>{t("enterpriseUx.geo.emptyHelp")}</p>
            </div>
          )}
        </div>
      </div>

      <div className="geo-summary-strip">
        <span>{t("enterpriseUx.geo.canonicalRecords")} <strong>{model.totalSupporters - model.unresolvedSupporters}</strong></span>
        <span>{t("enterpriseUx.geo.unresolvedRecords")} <strong>{model.unresolvedSupporters}</strong></span>
        <span>{t("enterpriseUx.geo.regions")} <strong>{model.rows.length}</strong></span>
      </div>

      {!compact && model.rows.length > 0 && (
        <div className="enterprise-table-wrap">
          <table className="enterprise-table">
            <thead>
              <tr>
                <th>{t("enterpriseUx.geo.region")}</th>
                <th>{t("enterpriseUx.geo.metrics.supporters")}</th>
                <th>{t("enterpriseUx.geo.metrics.verified")}</th>
                <th>{t("enterpriseUx.geo.metrics.coordinators")}</th>
                <th>{t("enterpriseUx.geo.metrics.fieldCollection")}</th>
                <th>{t("enterpriseUx.geo.action")}</th>
              </tr>
            </thead>
            <tbody>
              {model.rows.map((row) => (
                <tr key={row.key}>
                  <th scope="row">{row.label}</th>
                  <td>{row.supporters}</td>
                  <td>{row.verified}</td>
                  <td>{row.coordinators}</td>
                  <td>{row.fieldCollection}</td>
                  <td>
                    <button type="button" className="table-action" onClick={() => drillDown(row.canonicalNodeId, row.label)} disabled={levelIndex >= geographicDrillLevels.length - 1}>
                      {t("enterpriseUx.geo.drillDown")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="geo-controls">
        <button type="button" className="secondary-button" disabled={selection.length === 0} onClick={() => setSelection((current) => current.slice(0, -1))}>
          <ChevronLeft size={16} /> {t("enterpriseUx.geo.back")}
        </button>
        <button type="button" className="secondary-button" disabled={selection.length === 0} onClick={() => setSelection([])}>
          <RotateCcw size={16} /> {t("enterpriseUx.geo.reset")}
        </button>
      </div>
    </section>
  );
}
