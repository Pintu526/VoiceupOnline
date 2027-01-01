import { here } from "../i18n/phrases";
import { SmartLocation } from "../businessOs/location/smart/SmartLocation";
import type { Place } from "../businessOs/location/smart/model";
import { useMemo, useState } from "react";
import {
  findLocationByPin,
  findPinCode,
  isUrbanLocalBodySelection,
  type LocationDeletionLevel,
  type LocationDeletions,
  type LocationOverrides,
  type LocationWithPin
} from "../geography";
import type { LocationGovernanceLevel, SignerRequiredField } from "../types";
import { Field } from "../ui/Field";
import { InlineAddOption } from "./InlineAddOption";
import { InlineDeleteOption } from "./InlineDeleteOption";
import { getLocationLevelLabel, isLocationLevelAtLeast } from "../utils/campaign";
import type { PublicCampaignCustomLocation } from "../backend";
import {
  allowsStaticIndiaLocationFallback,
  buildIndiaLocationCatalogIndex,
  getIndiaLocationOptions,
  type IndiaLocationCatalogStatus
} from "./indiaLocationOptions";
import { useCampaignLocationCatalog } from "./useCampaignLocationCatalog";

interface IndiaLocationFieldsProps {
  smart?: { scope?:string; onCapture?:(value:import("../businessOs/location/smart/model").Capture)=>void; lang: "en"|"hi"|"or"; purpose:"collection"|"residential"|"jurisdiction"; storageKey?:string };
  idPrefix: string;
  values: LocationWithPin;
  onChange: (values: LocationWithPin) => void;
  locationOverrides: LocationOverrides;
  locationDeletions: LocationDeletions;
  allowInlineAdd?: boolean;
  allowedLocation?: Partial<LocationWithPin>;
  lockedLevel?: LocationGovernanceLevel;
  hiddenLockedLevel?: LocationGovernanceLevel;
  requiredFields?: SignerRequiredField[];
  showOptionalLabels?: boolean;
  labelOverrides?: Partial<Record<SignerRequiredField, string>>;
  fixedCountry?: string;
  verifiedSuggestionsOnly?: boolean;
  onAddLocation?: (values: LocationWithPin) => boolean | Promise<boolean>;
  onRemoveLocation?: (values: LocationWithPin, level: LocationDeletionLevel) => void;
  customLocations?: PublicCampaignCustomLocation[];
  campaignLocationPolicy?: PublicCampaignCustomLocation[];
  catalogStatus?: IndiaLocationCatalogStatus;
  campaign?: { id: string; slug: string; workspaceId?: string } | null;
  onPinObservation?: (values: LocationWithPin, postalCode: string) => void;
}

function optionExists(options: string[], value: string): boolean {
  const normalizedValue = value.trim().toLowerCase();
  return options.some((option) => option.trim().toLowerCase() === normalizedValue);
}

export function IndiaLocationFields({
  smart, idPrefix,
  values,
  onChange,
  locationOverrides,
  locationDeletions,
  allowInlineAdd = false,
  allowedLocation,
  lockedLevel = "none",
  hiddenLockedLevel = "none",
  requiredFields = [],
  showOptionalLabels = false,
  labelOverrides,
  fixedCountry,
  verifiedSuggestionsOnly = false,
  onAddLocation,
  onRemoveLocation,
  customLocations,
  campaignLocationPolicy,
  catalogStatus,
  campaign,
  onPinObservation
}: IndiaLocationFieldsProps) {
  const loadedCatalog = useCampaignLocationCatalog(
    customLocations === undefined ? campaign ?? null : null,
    values
  );
  const resolvedCustomLocations = customLocations ?? loadedCatalog.locations;
  const resolvedCatalogStatus = catalogStatus ?? (customLocations === undefined ? loadedCatalog.status : undefined);
  const catalogUnavailable = resolvedCatalogStatus === "loading" || resolvedCatalogStatus === "error";
  const allowStaticLocationFallback = allowsStaticIndiaLocationFallback(
    resolvedCatalogStatus,
    resolvedCustomLocations.length
  );
  const [newDistrict, setNewDistrict] = useState("");
  const [newBlock, setNewBlock] = useState("");
  const [newPanchayat, setNewPanchayat] = useState("");
  const [pendingAdd, setPendingAdd] = useState<{
    values: LocationWithPin;
    level: "district" | "block" | "panchayat";
    label: string;
  } | null>(null);
  const [isAddingLocation, setIsAddingLocation] = useState(false);

  const allowedState = allowedLocation?.state ?? "";
  const allowedDistrict = allowedLocation?.district ?? "";
  const allowedBlock = allowedLocation?.block ?? "";
  const allowedPanchayat = allowedLocation?.panchayat ?? "";
  const catalogIndex = useMemo(
    () => buildIndiaLocationCatalogIndex(resolvedCustomLocations),
    [resolvedCustomLocations]
  );
  const {
    stateOptions,
    districtOptions,
    blockOptions,
    panchayatOptions,
    villageOptions,
    pinOptions
  } = getIndiaLocationOptions({
    values,
    locationOverrides,
    locationDeletions,
    verifiedSuggestionsOnly,
    customLocations: resolvedCustomLocations,
    allowedState,
    allowedDistrict,
    allowedBlock,
    allowedPanchayat,
    fixedCountry,
    catalogStatus: resolvedCatalogStatus,
    catalogIndex,
    campaignLocationPolicy
  });
  const stateLocked = isLocationLevelAtLeast(lockedLevel, "state");
  const districtLocked = isLocationLevelAtLeast(lockedLevel, "district");
  const blockLocked = isLocationLevelAtLeast(lockedLevel, "block");
  const panchayatLocked = isLocationLevelAtLeast(lockedLevel, "panchayat");
  const hideState = isLocationLevelAtLeast(hiddenLockedLevel, "state");
  const hideDistrict = isLocationLevelAtLeast(hiddenLockedLevel, "district");
  const hideBlock = isLocationLevelAtLeast(hiddenLockedLevel, "block");
  const hidePanchayat = isLocationLevelAtLeast(hiddenLockedLevel, "panchayat");
  const selectedUrbanLocalBody = isUrbanLocalBodySelection(
    values.state,
    values.district,
    values.block
  );

  const canDeleteDistrict = Boolean(allowInlineAdd && !districtLocked && values.state && values.district);
  const canDeleteBlock = Boolean(allowInlineAdd && !blockLocked && values.state && values.district && values.block);
  const canDeletePanchayat = Boolean(
    allowInlineAdd && !panchayatLocked && values.state && values.district && values.block && values.panchayat
  );

  function LockedBadge({ level }: { level: LocationGovernanceLevel }) {
    return <span className="lock-badge">{getLocationLevelLabel(level)} locked</span>;
  }

  function fieldLabel(label: string, field: SignerRequiredField) {
    const displayLabel = labelOverrides?.[field] ?? here(label);
    if (requiredFields.includes(field)) return `${displayLabel} *`;
    return showOptionalLabels ? `${displayLabel} (${here("optional")})` : displayLabel;
  }

  function updateLocation(nextValues: LocationWithPin) {
    const matchedPin = allowStaticLocationFallback ? findPinCode(nextValues) : undefined;
    onChange({ ...nextValues, postalCode: matchedPin ?? nextValues.postalCode });
  }

  function selectState(state: string) {
    updateLocation(
      verifiedSuggestionsOnly
        ? {
            ...values,
            country: fixedCountry ?? values.country,
            state,
            district: "",
            block: "",
            panchayat: "",
            postalCode: ""
          }
        : { state, district: "", block: "", panchayat: "", postalCode: "" }
    );
  }

  function selectDistrict(district: string) {
    updateLocation({
      ...values,
      district,
      block: "",
      panchayat: "",
      postalCode: ""
    });
  }

  function selectBlock(block: string) {
    updateLocation({
      ...values,
      block,
      panchayat: "",
      postalCode: ""
    });
  }

  function updatePin(postalCode: string) {
    const normalizedPin = postalCode.replace(/\D/g, "").slice(0, 6);
    const matchedLocation = allowStaticLocationFallback ? findLocationByPin(normalizedPin) : undefined;
    const nextValues = matchedLocation ? { ...matchedLocation } : { ...values, postalCode: normalizedPin };
    onChange(nextValues);
    if (normalizedPin) onPinObservation?.(nextValues, normalizedPin);
  }

  function addDistrict() {
    const district = newDistrict.trim();
    if (!values.state || !district || optionExists(districtOptions, district)) return;
    const nextValues = { ...values, district, block: "", panchayat: "", postalCode: "" };
    setPendingAdd({ values: nextValues, level: "district", label: district });
  }

  function addBlock() {
    const block = newBlock.trim();
    if (!values.state || !values.district || !block || optionExists(blockOptions, block)) return;
    const nextValues = { ...values, block, panchayat: "", postalCode: "" };
    setPendingAdd({ values: nextValues, level: "block", label: block });
  }

  function addPanchayat() {
    const panchayat = newPanchayat.trim();
    if (
      !values.state ||
      !values.district ||
      !values.block ||
      !panchayat ||
      optionExists(panchayatOptions, panchayat)
    ) {
      return;
    }
    const nextValues = { ...values, panchayat };
    setPendingAdd({ values: nextValues, level: "panchayat", label: panchayat });
  }

  async function confirmAddLocation() {
    if (!pendingAdd) return;
    setIsAddingLocation(true);
    try {
      const didAdd = (await onAddLocation?.(pendingAdd.values)) !== false;
      if (!didAdd) return;
      updateLocation(pendingAdd.values);
      if (pendingAdd.level === "district") setNewDistrict("");
      if (pendingAdd.level === "block") setNewBlock("");
      if (pendingAdd.level === "panchayat") setNewPanchayat("");
      setPendingAdd(null);
    } finally {
      setIsAddingLocation(false);
    }
  }

  function deleteDistrict() {
    onRemoveLocation?.(values, "district");
    updateLocation({ ...values, district: "", block: "", panchayat: "", postalCode: "" });
  }

  function deleteBlock() {
    onRemoveLocation?.(values, "block");
    updateLocation({ ...values, block: "", panchayat: "", postalCode: "" });
  }

  function deletePanchayat() {
    onRemoveLocation?.(values, "panchayat");
    updateLocation({ ...values, panchayat: "", postalCode: "" });
  }

  function acceptable(p:Place) {
    if (catalogUnavailable || !p.state || (fixedCountry && fixedCountry !== "India")) return false;
    for (const [locked,required,value] of [
      [stateLocked||hideState,allowedState||values.state,p.state],
      [districtLocked||hideDistrict,allowedDistrict||values.district,p.district],
      [blockLocked||hideBlock,allowedBlock||values.block,p.block],
      [panchayatLocked||hidePanchayat,allowedPanchayat||values.panchayat,p.panchayat]
    ] as const) if(locked && (!required || required!==value)) return false;
    const options=getIndiaLocationOptions({
      values:{country:"India",state:p.state,district:p.district??"",block:p.block??"",panchayat:p.panchayat??"",postalCode:p.postalCode??""},
      locationOverrides,locationDeletions,verifiedSuggestionsOnly,customLocations:resolvedCustomLocations,
      allowedState,allowedDistrict,allowedBlock,allowedPanchayat,fixedCountry,catalogStatus:resolvedCatalogStatus,catalogIndex,campaignLocationPolicy
    });
    return optionExists(options.stateOptions,p.state) &&
      (!p.district || optionExists(options.districtOptions,p.district)) &&
      (!p.block || optionExists(options.blockOptions,p.block)) &&
      (!p.panchayat || optionExists(options.panchayatOptions,p.panchayat)) &&
      (!p.village || (!campaignLocationPolicy?.length && !!p.ids?.length && !options.villageOptions.length) || optionExists(options.villageOptions,p.village)) &&
      (!p.postalCode || optionExists(options.pinOptions,p.postalCode));
  }
  const smartRows=useMemo(()=>resolvedCustomLocations.filter(r=>r.state && r.country==="India")
    .map(r=>({...r,state:r.state!})),[resolvedCustomLocations]);
  return (
    <>
      {smart && <SmartLocation key={smart.scope} lang={smart.lang} config={{purpose:smart.purpose,gps:true,map:true}}
        storageKey={smart.storageKey} rows={allowStaticLocationFallback ? undefined : smartRows}
        accept={acceptable} onConfirm={capture=>{
          const p=capture.place;
          if(!acceptable(p))return;
          onChange({...values,country:"India",state:p.state,district:p.district??"",block:p.block??"",
            panchayat:p.panchayat??"",postalCode:p.postalCode??"",address:p.village??values.address});
          smart.onCapture?.(capture);
        }}/>}
      {fixedCountry && (
        <Field label={fieldLabel("Country", "country")}>
          <input value={fixedCountry} readOnly />
        </Field>
      )}
      {pendingAdd && (
        <div className="modal-backdrop" role="presentation">
          <div className="confirmation-dialog" role="dialog" aria-modal="true" aria-labelledby={`${idPrefix}-add-title`}>
            <span className="eyebrow">{here("New place")}</span>
            <h3 id={`${idPrefix}-add-title`}>{here("Add this place to the list?")}</h3>
            <div className="location-confirmation-context">
              {pendingAdd.values.state && <span>{here("State")}: {pendingAdd.values.state}</span>}
              {pendingAdd.values.district && pendingAdd.level !== "district" && (
                <span>{here("District")}: {pendingAdd.values.district}</span>
              )}
              {pendingAdd.values.block && pendingAdd.level === "panchayat" && (
                <span>{here("Block")}: {pendingAdd.values.block}</span>
              )}
              <strong>
                {here(pendingAdd.level === "district" ? "District" : pendingAdd.level === "block" ? "Block" : "Panchayat")}: {pendingAdd.label}
              </strong>
            </div>
            <div className="button-row">
              <button
                className="secondary-button"
                type="button"
                disabled={isAddingLocation}
                onClick={() => setPendingAdd(null)}
              >
                {here("Cancel")}
              </button>
              <button
                className="primary-button"
                type="button"
                disabled={isAddingLocation}
                onClick={confirmAddLocation}
              >
                {here("Add place")}
              </button>
            </div>
          </div>
        </div>
      )}
      {catalogUnavailable && (
        <p className={resolvedCatalogStatus === "error" ? "error-message" : "helper-text"} role={resolvedCatalogStatus === "error" ? "alert" : "status"}>
          {resolvedCatalogStatus === "error"
            ? here("The list of places cannot be read at the moment.")
            : here("Opening the list of places…")}
        </p>
      )}
      {!hideState && (
        <Field label={fieldLabel("State / Union Territory", "state")}>
          <input
            list={`${idPrefix}-states`}
            autoComplete="off"
            placeholder={here("Type a state, or leave it empty")}
            value={values.state}
            onChange={(event) => selectState(event.target.value)}
            disabled={stateLocked || catalogUnavailable}
          />
          <datalist id={`${idPrefix}-states`}>
            {stateOptions.map((state) => (
              <option key={state} value={state}>
                {state}
              </option>
            ))}
          </datalist>
          {stateLocked && <LockedBadge level="state" />}
        </Field>
      )}

      {!hideDistrict && (
        <Field label={fieldLabel("District", "district")}>
          <input
            list={`${idPrefix}-districts`}
            autoComplete="off"
            placeholder={values.state ? here("Type a district, or leave it empty") : here("Choose the state first")}
            value={values.district}
            onChange={(event) => selectDistrict(event.target.value)}
            disabled={
              districtLocked ||
              catalogUnavailable ||
              !values.state ||
              (!verifiedSuggestionsOnly && districtOptions.length === 0)
            }
          />
          <datalist id={`${idPrefix}-districts`}>
            {districtOptions.map((district) => (
              <option key={district} value={district}>
                {district}
              </option>
            ))}
          </datalist>
          {districtLocked && <LockedBadge level="district" />}
          {allowInlineAdd && !districtLocked && (
            <>
              <InlineAddOption
                placeholder={here("Add a missing district")}
                value={newDistrict}
                onChange={setNewDistrict}
                onAdd={addDistrict}
                disabled={
                  catalogUnavailable ||
                  !values.state || !newDistrict.trim() || optionExists(districtOptions, newDistrict)
                }
                duplicate={Boolean(newDistrict.trim() && optionExists(districtOptions, newDistrict))}
              />
              {canDeleteDistrict && (
                <InlineDeleteOption
                  label={`${here("Remove")}: ${values.district}`}
                  onDelete={deleteDistrict}
                />
              )}
            </>
          )}
        </Field>
      )}

      {!hideBlock && (
        <Field label={selectedUrbanLocalBody ? here("Local Body") : fieldLabel("Block / Local Body", "block")}>
          <input
            list={`${idPrefix}-blocks`}
            autoComplete="off"
            placeholder={values.district ? here("Type a block or town body") : here("Choose the district first")}
            value={values.block}
            onChange={(event) => selectBlock(event.target.value)}
            disabled={
              blockLocked ||
              catalogUnavailable ||
              !values.district ||
              (!verifiedSuggestionsOnly && blockOptions.length === 0)
            }
          />
          <datalist id={`${idPrefix}-blocks`}>
            {blockOptions.map((block) => (
              <option key={block} value={block}>
                {block}
              </option>
            ))}
          </datalist>
          {blockLocked && <LockedBadge level="block" />}
          {allowInlineAdd && !blockLocked && (
            <>
              <InlineAddOption
                placeholder={here("Add a missing block")}
                value={newBlock}
                onChange={setNewBlock}
                onAdd={addBlock}
                disabled={
                  catalogUnavailable ||
                  !values.district || !newBlock.trim() || optionExists(blockOptions, newBlock)
                }
                duplicate={Boolean(newBlock.trim() && optionExists(blockOptions, newBlock))}
              />
              {canDeleteBlock && (
                <InlineDeleteOption
                  label={`${here("Remove")}: ${values.block}`}
                  onDelete={deleteBlock}
                />
              )}
            </>
          )}
        </Field>
      )}

      {!hidePanchayat && (
        <Field label={selectedUrbanLocalBody ? here("Ward") : fieldLabel("Gram Panchayat", "panchayat")}>
          <input
            list={`${idPrefix}-panchayats`}
            autoComplete="off"
            placeholder={
              values.block
                ? selectedUrbanLocalBody ? here("Type a ward") : here("Type a panchayat, or leave it empty")
                : here("Choose the block or town first")
            }
            value={values.panchayat}
            onChange={(event) => updateLocation({ ...values, panchayat: event.target.value })}
            disabled={
              panchayatLocked ||
              catalogUnavailable ||
              !values.block ||
              (!verifiedSuggestionsOnly && panchayatOptions.length === 0)
            }
          />
          <datalist id={`${idPrefix}-panchayats`}>
            {panchayatOptions.map((panchayat) => (
              <option key={panchayat} value={panchayat}>
                {panchayat}
              </option>
            ))}
          </datalist>
          {panchayatLocked && <LockedBadge level="panchayat" />}
          {allowInlineAdd && !panchayatLocked && (
            <>
              <InlineAddOption
                placeholder={here("Add a missing panchayat or ward")}
                value={newPanchayat}
                onChange={setNewPanchayat}
                onAdd={addPanchayat}
                disabled={
                  catalogUnavailable ||
                  !values.block ||
                  !newPanchayat.trim() ||
                  optionExists(panchayatOptions, newPanchayat)
                }
                duplicate={Boolean(
                  newPanchayat.trim() && optionExists(panchayatOptions, newPanchayat)
                )}
              />
              {canDeletePanchayat && (
                <InlineDeleteOption
                  label={`${here("Remove")}: ${values.panchayat}`}
                  onDelete={deletePanchayat}
                />
              )}
            </>
          )}
        </Field>
      )}

      <Field label={fieldLabel("Village / Locality", "address" as SignerRequiredField)}>
        <input
          list={`${idPrefix}-villages`}
          autoComplete="off"
          placeholder={here("Type the village or locality")}
          value={values.address ?? ""}
          required={requiredFields.includes("address" as SignerRequiredField)}
          disabled={catalogUnavailable}
          onChange={(event) => onChange({ ...values, address: event.target.value })}
        />
        <datalist id={`${idPrefix}-villages`}>
          {villageOptions.map((village) => <option key={village} value={village} />)}
        </datalist>
      </Field>

      <Field label={fieldLabel("PIN code", "postalCode")}>
        <input
          inputMode="numeric"
          list={`${idPrefix}-pins`}
          autoComplete="off"
          maxLength={6}
          placeholder={here("6 digits; filled in where we know it")}
          value={values.postalCode}
          disabled={catalogUnavailable}
          onChange={(event) => updatePin(event.target.value)}
        />
        <datalist id={`${idPrefix}-pins`}>
          {pinOptions.map((pinCode) => (
            <option key={pinCode} value={pinCode} />
          ))}
        </datalist>
      </Field>
    </>
  );
}
