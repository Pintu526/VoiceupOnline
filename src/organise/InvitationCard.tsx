import { useEffect, useState } from "react";
import type { RoleManagementSnapshot, createSupabaseRoleManagementService } from "../businessOs/roles/supabaseRoleService";
import { useTranslation } from "../i18n/useTranslation";
import { phrase } from "../i18n/phrases";
import { hashOf, stateOf, type InvitationLink } from "./invitation.ts";

type Service = ReturnType<typeof createSupabaseRoleManagementService>;
/** On the account page of the invited person: accept, then ask for the role. The server checks the account, the secret and the time. */
export function InvitationCard({ link, service, onDone, onSent }: { link: InvitationLink; service: Service; onDone: () => void; /** The link has done its work; the card stays so that the answer can be read. */ onSent: () => void }) {
  const { language } = useTranslation(), say = (english: string) => phrase(language, english);
  const [snapshot, setSnapshot] = useState<RoleManagementSnapshot>(), [failed, setFailed] = useState(""), [note, setNote] = useState(""), [busy, setBusy] = useState(false), [sent, setSent] = useState(false);
  const load = () => service.loadSnapshot(link.workspaceId, link.campaignId).then((next) => { setSnapshot(next); setFailed(""); }).catch((error: unknown) => setFailed(/forbidden|scope/i.test(String(error)) ? "This invitation is for another account. Sign in with the account it was made for." : "This did not work just now. Try again."));
  useEffect(() => { void load(); }, [link.id]);
  const row = snapshot?.invitations.find((item) => item.invitation_id === link.id), state = row && stateOf(row), path = Array.isArray(row?.jurisdiction_path) ? row.jurisdiction_path.map(String) : [];
  const run = async (work: () => Promise<void>) => { setBusy(true); setNote(""); try { await work(); } catch (error) { setNote(/stale|40001/i.test(String(error)) ? "This did not work just now. Try again." : /acceptance_invalid|not_found/i.test(String(error)) ? "This invitation is over or was taken back. Ask the person who invited you for a new one." : "This did not work just now. Try again."); await load(); } finally { setBusy(false); } };
  const accept = () => run(async () => { await service.acceptInvitation({ invitationId: link.id, tokenHash: await hashOf(link.token), expectedVersion: Number(row?.version ?? 1), operationId: crypto.randomUUID() }); await load(); });
  const ask = () => run(async () => {
    const result = await service.computeEligibilitySnapshot({ workspaceId: link.workspaceId, campaignId: link.campaignId, roleId: row?.role_id === "coordinator" ? "coordinator" : "volunteer", jurisdictionId: String(row?.jurisdiction_id), jurisdictionPath: path, invitationId: link.id });
    if (!result.eligible) { setNote("Fill in your details below first. Then ask for the role again."); return; }
    await service.submitApplication({ eligibilitySnapshotId: result.eligibilitySnapshotId, invitationId: link.id, operationId: crypto.randomUUID() }); setSent(true); onSent();
  });
  if (failed || (snapshot && !row)) return <section className="v-invited" role="alert"><p>{say(failed || "This invitation is over or was taken back. Ask the person who invited you for a new one.")}</p><div className="v-run-ways"><button type="button" className="secondary-button" onClick={() => void load()}>{say("Try again")}</button><button type="button" className="secondary-button" onClick={onDone}>{say("Close")}</button></div></section>;
  if (!row) return <section className="v-invited" role="status"><p>{say("Opening your invitation…")}</p></section>;
  return <section className="v-invited"><h2>{say(row.role_id === "coordinator" ? "You are invited to be a coordinator" : "You are invited to help as a volunteer")}</h2><p>{say("Area:")} <strong>{path.slice().reverse().join(", ")}</strong></p>
    {sent || state === "used" ? <><p role="status">{say("Your request was sent. You hear here what the team decides.")}</p><button type="button" className="secondary-button" onClick={onDone}>{say("Close")}</button></>
      : state === "waiting" ? <><p>{say("Answer by")} {new Date(String(row.expires_at)).toLocaleDateString(`${language}-IN`, { day: "numeric", month: "long", timeZone: "Asia/Kolkata" })}</p><div className="v-run-ways"><button type="button" className="primary-button" disabled={busy} onClick={() => void accept()}>{say("Accept")}</button><button type="button" className="secondary-button" onClick={onDone}>{say("Not now")}</button></div></>
      : state === "accepted" ? <><p role="status">{say("Accepted. One more step: ask for the role, then somebody in the team decides.")}</p><button type="button" className="primary-button" disabled={busy} onClick={() => void ask()}>{say("Ask for the role")}</button></>
      : <p>{say("This invitation is over or was taken back. Ask the person who invited you for a new one.")}</p>}
    {note && <p className="error-message" role="alert">{say(note)}</p>}</section>;
}
