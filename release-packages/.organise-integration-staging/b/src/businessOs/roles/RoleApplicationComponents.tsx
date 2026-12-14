import { useState, type FormEvent } from "react";
import { getRoleManagementCopy, type RoleLocale } from "./localization.ts";
import type { RoleApplication } from "./types.ts";

export function RoleApplicantStatus(props: {
  application: RoleApplication;
  locale: RoleLocale;
  onWithdraw?: (applicationId: string) => void;
}) {
  const copy = getRoleManagementCopy(props.locale);
  const canWithdraw = ["submitted", "under_review", "more_information_required"].includes(
    props.application.status
  );
  return <section aria-labelledby={`role-application-${props.application.id}`}>
    <h2 id={`role-application-${props.application.id}`}>{copy.applicationStatus}</h2>
    <p aria-live="polite">{copy[props.application.status]}</p>
    {canWithdraw && props.onWithdraw
      ? <button type="button" onClick={() => props.onWithdraw?.(props.application.id)}>{copy.withdraw}</button>
      : null}
  </section>;
}

export function RoleReviewerDecision(props: {
  application: RoleApplication;
  locale: RoleLocale;
  onDecision: (
    applicationId: string,
    decision: "more_information_required" | "approved" | "rejected",
    reason: string
  ) => void;
}) {
  const copy = getRoleManagementCopy(props.locale);
  const [reason, setReason] = useState("");
  const submit = (decision: "more_information_required" | "approved" | "rejected") => (
    event: FormEvent<HTMLFormElement>
  ) => {
    event.preventDefault();
    if (reason.trim()) props.onDecision(props.application.id, decision, reason.trim());
  };
  return <section aria-labelledby={`role-review-${props.application.id}`}>
    <h2 id={`role-review-${props.application.id}`}>{copy.reviewerDecision}</h2>
    <label>
      {copy.reason}
      <textarea required value={reason} onChange={(event) => setReason(event.currentTarget.value)} />
    </label>
    <form onSubmit={submit("more_information_required")}>
      <button type="submit" disabled={!reason.trim()}>{copy.requestInformation}</button>
    </form>
    <form onSubmit={submit("approved")}>
      <button type="submit" disabled={!reason.trim()}>{copy.approve}</button>
    </form>
    <form onSubmit={submit("rejected")}>
      <button type="submit" disabled={!reason.trim()}>{copy.reject}</button>
    </form>
  </section>;
}
