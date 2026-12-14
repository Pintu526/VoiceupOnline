import type {
  RoleManagementPolicy,
  RoleNotificationEvent,
  RoleNotificationKind
} from "./types.ts";

const paidChannels = new Set(["sms", "whatsapp"]);

export function planRoleNotifications(options: {
  policy: RoleManagementPolicy;
  eventId: string;
  kind: RoleNotificationKind;
  recipientAccountId: string;
  language: "en" | "hi" | "or";
  consentedChannels: Array<"email" | "sms" | "whatsapp">;
  createdAt: string;
  applicationId?: string;
  invitationId?: string;
  assignmentId?: string;
}): RoleNotificationEvent[] {
  const subjectId = options.applicationId ?? options.invitationId ?? options.assignmentId;
  if (!subjectId) throw new Error("role_notification_subject_required");
  if (!Number.isFinite(Date.parse(options.createdAt))) throw new Error("role_notification_time_invalid");
  const channels = options.policy.notifications.enabledChannels.filter((channel) => (
    channel === "in_app"
    || (
      options.consentedChannels.includes(channel)
      && (options.policy.notifications.paidChannelsEnabled || !paidChannels.has(channel))
    )
  ));
  if (!channels.includes("in_app")) throw new Error("role_notification_in_app_required");
  return [...new Set(channels)].map((channel) => ({
    id: `${options.eventId}:${channel}`,
    idempotencyKey: `${options.kind}:${subjectId}:${options.recipientAccountId}:${channel}`,
    kind: options.kind,
    recipientAccountId: options.recipientAccountId,
    channel,
    language: options.language,
    createdAt: options.createdAt,
    applicationId: options.applicationId,
    invitationId: options.invitationId,
    assignmentId: options.assignmentId
  }));
}
