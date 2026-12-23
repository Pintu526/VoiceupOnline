import { parseCsv, getCsvValue } from "../utils/csv.ts";
import { createObservedLocationReference } from "../businessOs/location/persistence/LocationReferenceGovernance.ts";
import { canonicalPublicSigningPhone } from "../publicSigningJourney.ts";
import type { ScanReviewItem, Signer } from "../types.ts";

const BARE_TEMPLATE_LABEL = /^(?:name|full name|signer|email|e-mail|phone|mobile|contact|whatsapp|telegram|country|nation|state|district|city|block|taluk|tehsil|panchayat|gram panchayat|ward|village|locality|address|location|postal code|postcode|pin|pin code|zip|comment|message|reason)\s*[:\-]?$/i;

function sanitizeCsvField(value: string): string {
  const trimmed = value.replace(/[\r\n]+/g, " ").trim();
  if (!trimmed || BARE_TEMPLATE_LABEL.test(trimmed)) return "";
  return trimmed;
}

export interface ParsedCsvSupporterRow {
  rowNumber: number;
  name: string;
  phone: string;
  canonicalPhone: string;
  email: string;
  country: string;
  state: string;
  district: string;
  block: string;
  panchayat: string;
  address: string;
  postalCode: string;
  comment: string;
  warnings: string[];
  status: "ready" | "missing_phone" | "duplicate_in_file" | "duplicate_existing" | "invalid_empty";
}

export interface CsvSupporterImportPreview {
  totalRows: number;
  readyCount: number;
  missingPhoneCount: number;
  duplicateInFileCount: number;
  duplicateExistingCount: number;
  skippedEmptyCount: number;
  rows: ParsedCsvSupporterRow[];
}

export function previewSupporterCsvImport(input: {
  content: string;
  existingSigners: Signer[];
  existingScans: ScanReviewItem[];
}): CsvSupporterImportPreview {
  const rawRows = parseCsv(input.content);
  const existingPhones = new Set<string>();
  for (const s of input.existingSigners) {
    const p = canonicalPublicSigningPhone(s.phone || "");
    if (p) existingPhones.add(p);
  }
  for (const sc of input.existingScans) {
    const p = canonicalPublicSigningPhone(sc.parsedSigner?.phone || "");
    if (p) existingPhones.add(p);
  }

  const seenPhones = new Set<string>();
  const rows: ParsedCsvSupporterRow[] = [];
  let readyCount = 0;
  let missingPhoneCount = 0;
  let duplicateInFileCount = 0;
  let duplicateExistingCount = 0;
  let skippedEmptyCount = 0;

  rawRows.forEach((row, index) => {
    const name = sanitizeCsvField(getCsvValue(row, "name", "fullName", "full_name", "signer", "signerName"));
    const phone = sanitizeCsvField(getCsvValue(row, "phone", "mobile", "mobileNumber", "contact", "whatsapp"));
    const email = sanitizeCsvField(getCsvValue(row, "email", "eMail", "emailAddress"));
    const country = sanitizeCsvField(getCsvValue(row, "country", "nation")) || "India";
    const state = sanitizeCsvField(getCsvValue(row, "state", "province", "region"));
    const district = sanitizeCsvField(getCsvValue(row, "district", "city"));
    const block = sanitizeCsvField(getCsvValue(row, "block", "tehsil", "taluk", "county", "area"));
    const panchayat = sanitizeCsvField(getCsvValue(row, "panchayat", "gramPanchayat", "ward", "locality"));
    const village = sanitizeCsvField(getCsvValue(row, "village", "address", "location"));
    const postalCode = sanitizeCsvField(getCsvValue(row, "pinCode", "pin_code", "pin", "postalCode", "postcode", "zip"));
    const comment = sanitizeCsvField(getCsvValue(row, "comment", "note", "notes", "message", "reason")) || "Imported from CSV into review queue.";

    if (!name && !phone && !email) {
      skippedEmptyCount += 1;
      rows.push({
        rowNumber: index + 2,
        name, phone, canonicalPhone: "", email, country, state, district, block, panchayat,
        address: village, postalCode, comment,
        warnings: ["Empty row (missing name, phone, and email)"],
        status: "invalid_empty"
      });
      return;
    }

    const digits = phone.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
    const canonicalPhone = canonicalPublicSigningPhone(phone) ?? "";
    const warnings: string[] = [];
    let status: ParsedCsvSupporterRow["status"] = "ready";

    if (!phone) {
      warnings.push("Missing phone");
      status = "missing_phone";
      missingPhoneCount += 1;
    } else if (!/^\d{10}$/.test(digits)) {
      warnings.push("Invalid phone format (expected 10 digits)");
      status = "missing_phone";
      missingPhoneCount += 1;
    } else if (canonicalPhone && existingPhones.has(canonicalPhone)) {
      warnings.push("Duplicate phone already in campaign/queue");
      status = "duplicate_existing";
      duplicateExistingCount += 1;
    } else if (canonicalPhone && seenPhones.has(canonicalPhone)) {
      warnings.push("Duplicate phone within CSV file");
      status = "duplicate_in_file";
      duplicateInFileCount += 1;
    } else {
      if (canonicalPhone) seenPhones.add(canonicalPhone);
      readyCount += 1;
    }

    rows.push({
      rowNumber: index + 2,
      name, phone, canonicalPhone, email, country, state, district, block, panchayat,
      address: village, postalCode, comment, warnings, status
    });
  });

  return {
    totalRows: rawRows.length,
    readyCount,
    missingPhoneCount,
    duplicateInFileCount,
    duplicateExistingCount,
    skippedEmptyCount,
    rows
  };
}

export function buildScanReviewItemsFromCsv(input: {
  campaignId: string;
  fileName: string;
  preview: CsvSupporterImportPreview;
  includeMissingPhone: boolean;
  consentPurpose: string;
  collectorName?: string;
}): ScanReviewItem[] {
  const batchId = `csv-${new Date().toISOString().slice(0, 10)}-${Math.random().toString(36).slice(2, 7)}`;
  const now = new Date().toISOString();
  const safeFileName = input.fileName.replace(/[\r\n]+/g, " ").trim().slice(0, 120) || "supporters.csv";

  return input.preview.rows
    .filter((row) => row.status === "ready" || (input.includeMissingPhone && row.status === "missing_phone"))
    .map((row, idx) => {
      const parsedSigner: ScanReviewItem["parsedSigner"] = {
        name: row.name,
        email: row.email,
        phone: row.canonicalPhone || row.phone,
        whatsappNumber: "",
        telegramHandle: "",
        // CSV imports NEVER fabricate digital OTP or contact ownership verification
        otpVerified: false,
        phoneOwnershipVerified: false,
        emailOwnershipVerified: false,
        selectedAuthorityId: "",
        selectedAuthorityName: "",
        country: row.country,
        state: row.state,
        district: row.district,
        block: row.block,
        panchayat: row.panchayat,
        address: row.address,
        postalCode: row.postalCode,
        comment: row.comment
      };
      const locationReference = createObservedLocationReference(
        parsedSigner,
        "csv_import",
        [{ kind: "other", valueSnapshot: [row.country, row.state, row.district, row.block, row.panchayat, row.postalCode].filter(Boolean).join(" | ") || "CSV row" }]
      );
      return {
        id: `scan-csv-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        campaignId: input.campaignId,
        fileName: `${safeFileName}#row${row.rowNumber}`,
        extractedText: `Source: CSV (${safeFileName}, line ${row.rowNumber})\nName: ${row.name}\nPhone: ${row.phone}\nEmail: ${row.email}\nState: ${row.state}\nDistrict: ${row.district}\nBlock: ${row.block}\nVillage: ${row.address}\nPIN Code: ${row.postalCode}`,
        parsedSigner: { ...parsedSigner, locationReference },
        locationReference,
        status: row.status === "missing_phone" ? "Missing phone" : "Needs review",
        createdAt: now,
        sourceBatchId: batchId,
        collectorName: input.collectorName?.trim() || undefined,
        paperConsentRecorded: true,
        consentSource: "paper_field_collection",
        consentPurpose: input.consentPurpose || "Paper support confirmation",
        verificationStatus: "paper_pending_confirmation"
      } as ScanReviewItem;
    });
}
