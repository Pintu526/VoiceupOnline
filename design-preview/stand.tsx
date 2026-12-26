// Not part of the product. Shows single working parts with stand-in answers, to look at states that need the server (?screen=...).
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { LanguageProvider } from "../src/i18n";
import "../src/design/index.css"; import "../src/styles.css"; import "../src/pages/civic-ink.css"; import "../src/design/workspace.css"; import "../src/design/run.css";
import { CampaignCertificateSettingsPanel } from "../src/certificates";
import "../src/certificates/certificate.css";
import { InvitePeople } from "../src/organise/InvitePeople";
import { ScansTab } from "../src/pages/app/ScansTab";

const query = new URLSearchParams(location.search), read = (name: string) => { for (const key of Object.keys(localStorage)) if (key.includes(`-${name}::`)) try { return JSON.parse(localStorage.getItem(key) ?? "null"); } catch { /* not this one */ } return null; };
function Desk() {
  const campaigns = read("campaigns") ?? [], [scans, setScans] = useState(read("scan-items") ?? []), [text, setText] = useState("");
  return <ScansTab {...({ activeCampaign: campaigns[0], scanItems: scans, setScanItems: setScans, campaignSigners: (read("signers") ?? []).filter((s: { campaignId: string }) => s.campaignId === campaigns[0]?.id), confirmationQueue: [], auditLogs: [], scanText: text, setScanText: setText, isScanning: false, scanMessage: "", secureFieldUploadAvailable: query.get("reason") === null, secureFieldUploadReason: query.get("reason") ?? "available", secureFieldUploadMessage: "", onUploadScan: async () => true, onOpenPrivateScan: async () => "", onCreateManualScanItem: () => undefined, onUpdateScanParsedSigner: () => undefined, onApproveScan: async () => ({}) } as unknown as Parameters<typeof ScansTab>[0])} />;
}
function Certificates() { return <CampaignCertificateSettingsPanel workspaceId="ws" campaign={(read("campaigns") ?? []).find((c: { slug: string }) => c.slug === "safer-roads-for-every-school") ?? { id: "cmp-roads", slug: "safer-roads-for-every-school", title: "Safer roads for every school" }} />; }
function Invite() {
  const [rows, setRows] = useState<Record<string, unknown>[]>([{ invitation_id: "i1", role_id: "coordinator", intended_account_id: "bbbbbbbb-2222-4222-8222-222222222222", jurisdiction_path: ["India", "Odisha", "Puri"], status: "accepted", version: 2, expires_at: "2027-01-05T00:00:00Z" }, { invitation_id: "i2", role_id: "coordinator", intended_account_id: "dddddddd-2222-4222-8222-222222222222", jurisdiction_path: ["India", "Odisha", "Khordha"], status: "pending", version: 1, expires_at: "2026-12-01T00:00:00Z" }]);
  const service = { createInvitation: async (input: { accountId: string; jurisdictionPath: string[]; expiresAt: string; tokenHash?: string }) => { const id = crypto.randomUUID(); setRows((now) => [{ invitation_id: id, role_id: "coordinator", intended_account_id: input.accountId, jurisdiction_path: input.jurisdictionPath, status: "pending", version: 1, expires_at: input.expiresAt }, ...now]); return id; }, revokeInvitation: async (input: { invitationId: string }) => setRows((now) => now.map((row) => row.invitation_id === input.invitationId ? { ...row, status: "revoked" } : row)) };
  return <InvitePeople {...({ service, snapshot: { invitations: rows, assignments: [] }, workspaceId: "ws", campaign: { id: "cmp-roads", state: "Odisha", district: "Puri" }, role: "coordinator", onChanged: async () => undefined } as unknown as Parameters<typeof InvitePeople>[0])} />;
}
const Screen = { certificates: Certificates, invite: Invite }[query.get("screen") ?? ""] ?? Desk;
createRoot(document.getElementById("root")!).render(<LanguageProvider><div className="app-shell v-shell" data-product="campaign"><aside className="sidebar" /><main className="main"><Screen /></main></div></LanguageProvider>);
