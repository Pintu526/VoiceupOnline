import { useCallback, useMemo, useEffect, useRef, useState } from "react";
import type { PersistedCanonicalLocationReference } from "../persistence/PersistedLocationReference.ts";
import {
  LocationBrowserCatalogClient,
  type LocationBrowserCatalogTransport
} from "../browser/LocationBrowserCatalogClient.ts";
import { CanonicalLocationPicker } from "./CanonicalLocationPicker";
import {
  createCanonicalLocationReferenceClaim,
  projectCanonicalSelectionToLegacyLocation,
  type LegacyLocationGovernanceLabels
} from "./CanonicalLocationLegacyAdapter";
import { createIndiaLgdCatalogReader } from "./IndiaLgdCatalogReader.ts";
import { toCanonicalLocationSelection, type CanonicalLocationSelection } from "./CanonicalLocationUiModel";

export interface WorkspaceCanonicalLocationPickerProps {
  workspaceId: string;
  transport: LocationBrowserCatalogTransport;
  label: string;
  id: string;
  disabled?: boolean;
  onChange: (
    labels: LegacyLocationGovernanceLabels,
    locationReference: PersistedCanonicalLocationReference
  ) => void;
  onClear?: () => void;
  onStatus?: (status: string) => void;
}

/**
 * Reuses the Step-9 picker for authenticated workspace surfaces. Its output is
 * a claim only; every persistence boundary must validate and rebuild it.
 */
export function WorkspaceCanonicalLocationPicker({
  workspaceId,
  transport,
  label,
  id,
  disabled = false,
  onChange,
  onClear,
  onStatus
}: WorkspaceCanonicalLocationPickerProps) {
  const client = useMemo(() => createIndiaLgdCatalogReader(
    new LocationBrowserCatalogClient({
      access: { type: "workspace", workspaceId },
      transport
    })
  ), [transport, workspaceId]);

  const generation = useRef(0);
  const callback = useRef(onChange);
  callback.current = onChange;
  const [error, setError] = useState("");
  useEffect(() => () => { generation.current += 1; }, [client, disabled]);
  const handleChange = useCallback((selection: readonly CanonicalLocationSelection[]) => {
    const epoch = ++generation.current;
    setError("");
    if (disabled || selection.length <= 1) return;
    void (async () => {
      try {
        const selected = selection[selection.length - 1];
        const same = (node: { authority: string; sourceDataset: string; datasetVersion: string }) =>
          node.authority === selected.authority && node.sourceDataset === selected.sourceDataset && node.datasetVersion === selected.datasetVersion;
        const known = new Map(selection.map(node => [node.nodeId, node]));
        const refs = [...selected.parents, ...selected.lineage];
        const missing = [...new Set(refs.map(ref => ref.nodeId))].filter(id => !known.has(id));
        const extra = await Promise.all(missing.map(async id => {
          const node = await client.node(id);
          if (node.nodeId !== id || !same(node)) throw new Error("Invalid canonical ancestor");
          return toCanonicalLocationSelection(node);
        }));
        extra.forEach(node => known.set(node.nodeId, node));
        for (const ref of refs) {
          const node = known.get(ref.nodeId);
          if (!node || !same(node) || node.level !== ref.level || node.officialCode !== ref.officialCode) throw new Error("Invalid canonical ancestry");
        }
        if (!same(await client.metadata())) throw new Error("Location dataset changed");
        if (generation.current !== epoch) return;
        callback.current(projectCanonicalSelectionToLegacyLocation(selection).legacyLabels,
          createCanonicalLocationReferenceClaim(selection, new Date(), extra));
      } catch {
        if (generation.current === epoch) setError("Location ancestry could not be verified. Select the location again. Previous saved location is unchanged.");
      }
    })();
  }, [client, disabled]);

  return (
    <>
    {error && <p role="alert">{error}</p>}
    <CanonicalLocationPicker
      client={client}
      rootNodeId="in"
      label={label}
      id={id}
      disabled={disabled}
      onChange={handleChange}
      onStatus={onStatus}
      onClear={() => { generation.current += 1; setError(""); onClear?.(); }}
    />
    </>
  );
}
