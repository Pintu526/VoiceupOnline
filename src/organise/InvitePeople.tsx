import { useMemo, useState } from "react";
import type { Campaign } from "../types";
import type { RoleManagementSnapshot, createSupabaseRoleManagementService } from "../businessOs/roles/supabaseRoleService";
import { useTranslation } from "../i18n/useTranslation";
import { phrase } from "../i18n/phrases";
import { areasOf, hashOf, invitationAddress, newToken, stateOf, validAccountId, type InvitationState } from "./invitation.ts";

type Service = ReturnType<typeof createSupabaseRoleManagementService>;
const stateWords: Record<InvitationState, string> = { waiting: "waiting for an answer", accepted: "accepted", used: "asked for the role", over: "too late", taken_back: "taken back" };
const short = (id: unknown) => `${String(id ?? "").slice(0, 8)}…`;

/** For whoever may decide on roles: invite a person, see what became of it, take an invitation back. */
export function InvitePeople({ service, snapshot, workspaceId, campaign, role, onChanged }: { service: Service; snapshot: RoleManagementSnapshot; workspaceId: string; campaign: Campaign; role: "volunteer" | "coordinator"; onChanged: () => Promise<void> }) {
  const { language } = useTranslation(), say = (english: string) => phrase(language, english), locale = `${language}-IN`;
  const areas = useMemo(() => areasOf(campaign), [campaign]), volunteers = snapshot.assignments.filter((row) => row.role_id === "volunteer" && row.status === "active");
  const [who, setWho] = useState(""), [account, setAccount] = useState(""), [area, setArea] = useState(String(Math.max(0, areas.length - 1))), [days, setDays] = useState("14"), [link, setLink] = useState(""), [copied, setCopied] = useState(false), [told, setTold] = useState<{ kind: "ok" | "error"; text: string }>(), [busy, setBusy] = useState(false);
  const chosen = role === "coordinator" && who ? who : account.trim(), rows = snapshot.invitations.filter((row) => row.role_id === role), when = (at: unknown) => new Date(String(at)).toLocaleDateString(locale, { dateStyle: "medium", timeZone: "Asia/Kolkata" });
  async function send() {
    if (!validAccountId(chosen)) { setTold({ kind: "error", text: "This is not an account number. It looks like 1a2b3c4d-…." }); return; }
    setBusy(true); setTold(undefined); setLink("");
    try {
      const token = newToken(), path = areas[Number(area)] ?? areas[0];
      const id = await service.createInvitation({ workspaceId, campaignId: campaign.id, roleId: role, accountId: chosen.toLowerCase(), jurisdictionId: path[0], jurisdictionPath: path, tokenHash: await hashOf(token), expiresAt: new Date(Date.now() + Number(days) * 864e5).toISOString(), operationId: crypto.randomUUID() });
      setLink(invitationAddress(location.origin, { id, token, workspaceId, campaignId: campaign.id })); setWho(""); setAccount(""); await onChanged();
    } catch { setTold({ kind: "error", text: "The invitation was not made. You may not have the right for this role or area, or the person already has an open invitation." }); } finally { setBusy(false); }
  }
  async function back(row: Record<string, unknown>) {
    setBusy(true); setTold(undefined);
    try { await service.revokeInvitation({ invitationId: String(row.invitation_id), expectedVersion: Number(row.version ?? 1), reason: "Taken back by the team", operationId: crypto.randomUUID() }); setLink(""); setTold({ kind: "ok", text: "The invitation was taken back." }); await onChanged(); }
    catch { setTold({ kind: "error", text: "The invitation could not be taken back. Try again." }); } finally { setBusy(false); }
  }
  return <section className="v-invite"><h3>{say("Invitations")}</h3>
    <details className="v-how" open={Boolean(link) || undefined}><summary>{say("Invite somebody")}</summary><p>{say("Invited people can ask for the role without collecting supporters first. Somebody in the team still decides.")}</p>
      <form className="form-grid" onSubmit={(event) => { event.preventDefault(); void send(); }}>
        {role === "coordinator" && volunteers.length > 0 && <label>{say("Who")}<select value={who} onChange={(event) => setWho(event.target.value)}><option value="">{say("Somebody else")}</option>{volunteers.map((row) => <option key={String(row.assignment_id)} value={String(row.account_id)}>{say("Volunteer in")} {(Array.isArray(row.jurisdiction_path) ? row.jurisdiction_path : [row.jurisdiction_id]).slice(-1).join("")} ({short(row.account_id)})</option>)}</select></label>}
        {!who && <label>{say("Their VoiceUp account number")}<input required value={account} maxLength={40} autoComplete="off" spellCheck={false} onChange={(event) => setAccount(event.target.value)} /><small>{say("They find it on their account page and can copy it to you.")}</small></label>}
        <label>{say("For which area")}<select value={area} onChange={(event) => setArea(event.target.value)}>{areas.map((path, at) => <option key={path.join("/")} value={at}>{path.slice().reverse().join(", ")}</option>)}</select></label>
        <label>{say("Valid for")}<select value={days} onChange={(event) => setDays(event.target.value)}>{["7", "14", "30"].map((n) => <option key={n} value={n}>{say("{n} days").replace("{n}", Number(n).toLocaleString(locale))}</option>)}</select></label>
        <div className="wide"><button type="submit" className="primary-button" disabled={busy}>{say("Make the invitation")}</button></div>
      </form>
      {link && <div className="v-kept" role="status"><div><strong>{say("The invitation is ready. Send this link to the person yourself; it works only for their account.")}</strong><p><code>{link}</code></p><p>{say("The link is shown only now. If it is lost, take the invitation back and make a new one.")}</p></div><button type="button" className="primary-button" onClick={() => void navigator.clipboard.writeText(link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); })}>{say(copied ? "Copied" : "Copy the link")}</button></div>}
    </details>
    {told && <p className={told.kind === "ok" ? "success-message" : "error-message"} role={told.kind === "ok" ? "status" : "alert"}>{say(told.text)}</p>}
    {rows.length ? <ul className="v-lines">{rows.map((row) => { const state = stateOf(row); return <li key={String(row.invitation_id)}><div><strong>{(Array.isArray(row.jurisdiction_path) ? row.jurisdiction_path : [row.jurisdiction_id]).slice().reverse().join(", ")}</strong><span>{short(row.intended_account_id)} · {say(stateWords[state])}{state === "waiting" && ` · ${say("until {date}").replace("{date}", when(row.expires_at))}`}</span></div>{/* One that ran out still stands in the way of a new one until it is taken back. */ ["pending", "accepted"].includes(String(row.status)) && state !== "used" && <button type="button" className="secondary-button" disabled={busy} aria-label={`${say("Take it back")}: ${short(row.intended_account_id)}`} onClick={() => void back(row)}>{say("Take it back")}</button>}</li>; })}</ul> : <p>{say("Nobody has been invited yet.")}</p>}
  </section>;
}
