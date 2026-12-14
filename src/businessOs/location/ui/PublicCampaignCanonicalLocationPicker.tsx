import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PersistedCanonicalLocationReference } from "../persistence/PersistedLocationReference.ts";
import {
  LocationBrowserCatalogClient,
  type LocationBrowserCatalogTransport
} from "../browser/LocationBrowserCatalogClient.ts";
import { CanonicalLocationPicker } from "./CanonicalLocationPicker.tsx";
import {
  createCanonicalLocationReferenceClaim,
  projectCanonicalSelectionToLegacyLocation,
  type LegacyLocationGovernanceLabels
} from "./CanonicalLocationLegacyAdapter.ts";
import { createIndiaLgdCatalogReader } from "./IndiaLgdCatalogReader.ts";
import { toCanonicalLocationSelection, type CanonicalLocationSelection } from "./CanonicalLocationUiModel.ts";

export interface PublicCampaignCanonicalLocationPickerProps {
  campaignSlug: string;
  transport: LocationBrowserCatalogTransport;
  label: string;
  id: string;
  disabled?: boolean;
  required?: boolean;
  onChange: (
    labels: LegacyLocationGovernanceLabels,
    locationReference: PersistedCanonicalLocationReference
  ) => void;
  onClear?: () => void;
}

/**
 * Public campaign adapter for the shared canonical picker. The browser emits a
 * claim only; dependent participation revalidates and rebuilds it from the
 * active server-side Location Platform dataset before storing or approving it.
 */
export function PublicCampaignCanonicalLocationPicker({
  campaignSlug,
  transport,
  label,
  id,
  disabled = false,
  required = false,
  onChange,
  onClear
}: PublicCampaignCanonicalLocationPickerProps) {
  const client = useMemo(() => createIndiaLgdCatalogReader(
    new LocationBrowserCatalogClient({
      access: { type: "public_campaign", campaignSlug },
      transport
    })
  ), [campaignSlug, transport]);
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
        const sameDataset = (node: { authority: string; sourceDataset: string; datasetVersion: string }) =>
          node.authority === selected.authority
          && node.sourceDataset === selected.sourceDataset
          && node.datasetVersion === selected.datasetVersion;
        const known = new Map(selection.map(node => [node.nodeId, node]));
        const referencedAncestors = [...selected.parents, ...selected.lineage];
        const missingIds = [...new Set(referencedAncestors.map(reference => reference.nodeId))]
          .filter(nodeId => !known.has(nodeId));
        const hydrated = await Promise.all(missingIds.map(async nodeId => {
          const node = await client.node(nodeId);
          if (node.nodeId !== nodeId || !sameDataset(node)) throw new Error("Invalid canonical ancestor");
          return toCanonicalLocationSelection(node);
        }));
        hydrated.forEach(node => known.set(node.nodeId, node));
        for (const reference of referencedAncestors) {
          const node = known.get(reference.nodeId);
          if (!node || !sameDataset(node) || node.level !== reference.level || node.officialCode !== reference.officialCode) {
            throw new Error("Invalid canonical ancestry");
          }
        }
        if (!sameDataset(await client.metadata())) throw new Error("Location dataset changed");
        if (generation.current !== epoch) return;
        callback.current(
          projectCanonicalSelectionToLegacyLocation(selection).legacyLabels,
          createCanonicalLocationReferenceClaim(selection, new Date(), hydrated)
        );
      } catch {
        if (generation.current === epoch) {
          setError("Location ancestry could not be verified. Refresh the catalog and select the location again.");
        }
      }
    })();
  }, [client, disabled]);

  return <>
    {required && <p>Choose an official canonical location before requesting participation.</p>}
    {error && <p role="alert">{error}</p>}
    <CanonicalLocationPicker
      client={client}
      rootNodeId="in"
      label={label}
      id={id}
      disabled={disabled}
      allowCustomLocation={false}
      onChange={handleChange}
      onClear={() => {
        generation.current += 1;
        setError("");
        onClear?.();
      }}
    />
  </>;
}
