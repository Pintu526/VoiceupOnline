import { useEffect, useState } from "react";
import type { LocationBrowserCanonicalNode } from "../location/browser/LocationBrowserCatalogContract";

interface BoundaryFeature {
  code: string;
  label: string;
  path: string;
}

interface BoundaryLayer {
  viewBox: string;
  features: BoundaryFeature[];
}

interface MapLocality {
  node: LocationBrowserCanonicalNode;
  value: number | null;
}

const boundaryFolder = "/geography/india-soi-2023";
const codePattern = /^(?:0|[1-9]\d{0,5})$/;

export function scannableLgdCode(value: string | null): string | null {
  if (value == null || !/^\d{1,6}$/.test(value)) return null;
  const code = String(Number(value));
  return code !== "0" && codePattern.test(code) ? code : null;
}

export function mapFeatures(features: readonly BoundaryFeature[], rows: readonly MapLocality[]) {
  const byCode = new Map<string, MapLocality | null>();
  for (const row of rows) {
    if (row.node.authority !== "LGD" || row.node.sourceDataset !== "india-lgd") continue;
    const code = scannableLgdCode(row.node.officialCode);
    if (code) byCode.set(code, byCode.has(code) ? null : row);
  }
  return features.map(feature => ({ feature, locality: byCode.get(feature.code) ?? null }));
}

export function OrganiseBoundaryMap({
  title, unavailable, coverage, unmatched, loading, stateCode, rows, selectedId, onChoose, onBrowse, controls, metricLabel
}: {
  title: string;
  metricLabel: string;
  controls: { zoomIn: string; zoomOut: string; reset: string; left: string; right: string; up: string; down: string; low: string; high: string };
  unavailable: string;
  coverage: string;
  unmatched: string;
  loading: string;
  stateCode: string | null;
  rows: readonly MapLocality[];
  selectedId?: string;
  onChoose: (node: LocationBrowserCanonicalNode) => void;
  onBrowse: (region: { code: string; label: string }) => void;
}) {
  const [position, setPosition] = useState({ zoom: 1, x: .5, y: .5 });
  const [result, setResult] = useState<{ file: string; layer: BoundaryLayer | null } | null>(null);
  const file = stateCode === null ? "india.json" : codePattern.test(stateCode) ? "state-" + stateCode + ".json" : "";
  useEffect(() => {
    setPosition({ zoom: 1, x: .5, y: .5 });
    if (!file) return;
    const request = new AbortController();
    void fetch(boundaryFolder + "/" + file, { signal: request.signal })
      .then(async response => {
        if (!response.ok || !response.headers.get("content-type")?.includes("json")) throw new Error("Boundary data unavailable");
        const layer: BoundaryLayer = await response.json();
        if (typeof layer.viewBox !== "string" || !Array.isArray(layer.features) || !layer.features.length) {
          throw new Error("Invalid boundary data");
        }
        setResult({ file, layer });
      })
      .catch(() => { if (!request.signal.aborted) setResult({ file, layer: null }); });
    return () => request.abort();
  }, [file]);

  if (file && result?.file !== file) return <div role="status" className="organise-map-unavailable">{loading}</div>;
  const layer = file ? result?.layer : null;
  if (!layer) return <div className="organise-map-unavailable">{unavailable}</div>;
  const features = mapFeatures(layer.features, rows);
  const matched = features.filter(x => x.locality).length;
  const canBrowse = (feature: BoundaryFeature) => codePattern.test(feature.code) && Boolean(feature.label);
  const max = features.reduce((top, x) => Math.max(top, x.locality?.value ?? 0), 1);
  const [originX, originY, width, height] = layer.viewBox.split(/\s+/).map(Number);
  const axis = (value: number) => Math.max(.15, Math.min(.85, value));
  const visibleWidth = width / position.zoom;
  const visibleHeight = height / position.zoom;
  const frame = [originX + width * position.x - visibleWidth / 2, originY + height * position.y - visibleHeight / 2, visibleWidth, visibleHeight].join(" ");
  const move = (x: number, y: number) => setPosition(p => ({ ...p, x: axis(p.x + x / p.zoom), y: axis(p.y + y / p.zoom) }));
  const changeZoom = (factor: number) => setPosition(p => ({ ...p, zoom: Math.max(1, Math.min(5, p.zoom * factor)) }));
  return <figure className="organise-boundary-map">
    <div className="boundary-controls" role="group" aria-label={title}>
      <button type="button" aria-label={controls.zoomIn} title={controls.zoomIn} onClick={() => changeZoom(1.35)}>+</button>
      <button type="button" aria-label={controls.zoomOut} title={controls.zoomOut} disabled={position.zoom === 1} onClick={() => changeZoom(1 / 1.35)}>−</button>
      <button type="button" aria-label={controls.left} title={controls.left} disabled={position.zoom === 1} onClick={() => move(-.2, 0)}>←</button>
      <button type="button" aria-label={controls.up} title={controls.up} disabled={position.zoom === 1} onClick={() => move(0, -.2)}>↑</button>
      <button type="button" aria-label={controls.down} title={controls.down} disabled={position.zoom === 1} onClick={() => move(0, .2)}>↓</button>
      <button type="button" aria-label={controls.right} title={controls.right} disabled={position.zoom === 1} onClick={() => move(.2, 0)}>→</button>
      <button type="button" aria-label={controls.reset} title={controls.reset} onClick={() => setPosition({ zoom: 1, x: .5, y: .5 })}>⟲</button>
    </div>
    <svg viewBox={position.zoom === 1 ? layer.viewBox : frame} role="group" aria-label={title}>
      {features.map(({ feature, locality }) => {
        const node = locality?.node;
        const canActivate = Boolean(node) || canBrowse(feature);
        const label = locality
          ? locality.node.label + (locality.value === null ? "" : ": " + locality.value)
          : feature.label ? feature.label + " · " + unmatched : unmatched;
        const active = selectedId !== undefined && (node?.nodeId === selectedId || feature.code === selectedId);
        const activate = () => {
          if (node) onChoose(node);
          else if (canBrowse(feature)) onBrowse(feature);
        };
        return <path key={feature.code} d={feature.path} fillRule="evenodd"
          className={(node ? "mapped" : "unmapped") + (canActivate ? " interactive" : "") + (active ? " selected" : "")}
          fillOpacity={locality?.value == null ? .18 : .23 + .67 * locality.value / max}
          role={canActivate ? "button" : undefined} tabIndex={canActivate ? 0 : undefined} aria-label={canActivate ? label : undefined}
          aria-pressed={canActivate ? active : undefined}
          onClick={canActivate ? activate : undefined}
          onKeyDown={canActivate ? event => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              activate();
            }
          } : undefined}><title>{label}</title></path>;
      })}
    </svg>
    <figcaption>
      <span className="boundary-legend"><strong>{metricLabel}</strong> <span>{controls.low} 0</span>
        <i aria-hidden="true" /> <span>{controls.high} {features.some(x => (x.locality?.value ?? 0) > 0) ? max : 0}</span>
        <span>{unmatched}</span></span>
      {coverage}: {matched}/{layer.features.length}.
      {" "}<a href={boundaryFolder + "/SOURCES.txt"} target="_blank" rel="noreferrer">Survey of India · LGD</a>
    </figcaption>
  </figure>;
}
