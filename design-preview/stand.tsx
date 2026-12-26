// Not part of the product. Shows single working parts with stand-in answers, to look at states that need the server (?screen=...).
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { LanguageProvider } from "../src/i18n";
import "../src/design/index.css"; import "../src/styles.css"; import "../src/pages/civic-ink.css"; import "../src/design/workspace.css"; import "../src/design/run.css";
import { ScansTab } from "../src/pages/app/ScansTab";

const query = new URLSearchParams(location.search), read = (name: string) => { for (const key of Object.keys(localStorage)) if (key.includes(`-${name}::`)) try { return JSON.parse(localStorage.getItem(key) ?? "null"); } catch { /* not this one */ } return null; };
function Desk() {
  const campaigns = read("campaigns") ?? [], [scans, setScans] = useState(read("scan-items") ?? []), [text, setText] = useState("");
  return <ScansTab {...({ activeCampaign: campaigns[0], scanItems: scans, setScanItems: setScans, campaignSigners: (read("signers") ?? []).filter((s: { campaignId: string }) => s.campaignId === campaigns[0]?.id), confirmationQueue: [], auditLogs: [], scanText: text, setScanText: setText, isScanning: false, scanMessage: "", secureFieldUploadAvailable: query.get("reason") === null, secureFieldUploadReason: query.get("reason") ?? "available", secureFieldUploadMessage: "", onUploadScan: async () => true, onOpenPrivateScan: async () => "", onCreateManualScanItem: () => undefined, onUpdateScanParsedSigner: () => undefined, onApproveScan: async () => ({}) } as unknown as Parameters<typeof ScansTab>[0])} />;
}
createRoot(document.getElementById("root")!).render(<LanguageProvider><div className="app-shell v-shell" data-product="campaign"><aside className="sidebar" /><main className="main"><Desk /></main></div></LanguageProvider>);
