import type { CSSProperties } from "react";
import { buildFieldCollectionEntryHref } from "../fieldCollection/entryLinks.ts";

// Compact homepage entry points into the EXISTING Field Collection module.
// No camera, upload, PDF, storage or OCR logic lives here: links only.
// Scope in the URL is a request; the Field Collection server stays the authority.
type Lang = "en" | "hi" | "or";

const COPY: Record<Lang, { scan: string; upload: string; forms: string; label: string }> = {
  en: { scan: "Scan Signatures", upload: "Upload Signatures", forms: "Download forms & documents", label: "Paper signature collection" },
  hi: { scan: "हस्ताक्षर स्कैन करें", upload: "हस्ताक्षर अपलोड करें", forms: "फ़ॉर्म और दस्तावेज़ डाउनलोड करें", label: "कागज़ी हस्ताक्षर संग्रह" },
  or: { scan: "ସ୍ବାକ୍ଷର ସ୍କାନ୍ କରନ୍ତୁ", upload: "ସ୍ବାକ୍ଷର ଅପଲୋଡ୍ କରନ୍ତୁ", forms: "ଫର୍ମ ଓ ଦଲିଲ ଡାଉନଲୋଡ୍ କରନ୍ତୁ", label: "କାଗଜ ସ୍ବାକ୍ଷର ସଂଗ୍ରହ" }
};

const rowStyle: CSSProperties = { display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center", marginTop: "0.75rem", maxWidth: "100%" };
const buttonStyle: CSSProperties = { minHeight: 40, padding: "0.4rem 0.9rem", fontSize: "0.9rem", flex: "0 1 auto" };
const linkStyle: CSSProperties = { fontSize: "0.82rem", textDecoration: "underline", flexBasis: "100%" };

export function GsaaFieldCollectionActions({ language, campaignSlug }: { language: string; campaignSlug: string }) {
  if (!campaignSlug) return null;
  const copy = COPY[(language === "hi" || language === "or") ? language : "en"];
  return (
    <nav className="public-fc-actions" aria-label={copy.label} style={rowStyle}>
      <a className="secondary-button" style={buttonStyle} href={buildFieldCollectionEntryHref(campaignSlug, "scan")}>{copy.scan}</a>
      <a className="secondary-button" style={buttonStyle} href={buildFieldCollectionEntryHref(campaignSlug, "upload")}>{copy.upload}</a>
      <a style={linkStyle} href={buildFieldCollectionEntryHref(campaignSlug, "forms")}>{copy.forms}</a>
    </nav>
  );
}
