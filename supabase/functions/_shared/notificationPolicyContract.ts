export const notificationChannels = [
  "email",
  "sms",
  "whatsapp"
] as const;

export type NotificationChannel =
  typeof notificationChannels[number];

export const notificationEventRegistry = {
  "campaign.published": {
    audience: "administrators",
    templateKey: "campaign_published_v1",
    channels: ["email"]
  },
  "campaign.paused": {
    audience: "administrators",
    templateKey: "campaign_paused_v1",
    channels: ["email"]
  },
  "campaign.resumed": {
    audience: "administrators",
    templateKey: "campaign_resumed_v1",
    channels: ["email"]
  },
  "campaign.closed": {
    audience: "administrators",
    templateKey: "campaign_closed_v1",
    channels: ["email"]
  }
} as const;

export type NotificationEvent =
  keyof typeof notificationEventRegistry;

export const notificationDeliveryEnabled = false;

export function validateNotificationPolicy(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("notification_invalid_policy");
  }

  const value = input as Record<string, unknown>;

  const allowedKeys = new Set([
    "eventType",
    "channel",
    "enabled",
    "expectedRevision"
  ]);

  if (Object.keys(value).some(key => !allowedKeys.has(key))) {
    throw new Error("notification_unknown_policy_field");
  }

  if (
    typeof value.eventType !== "string" ||
    !Object.prototype.hasOwnProperty.call(
      notificationEventRegistry,
      value.eventType
    )
  ) {
    throw new Error("notification_unsupported_event");
  }

  const eventType = value.eventType as NotificationEvent;
  const definition = notificationEventRegistry[eventType];

  if (
    typeof value.channel !== "string" ||
    !(definition.channels as readonly string[]).includes(value.channel)
  ) {
    throw new Error("notification_unsupported_channel");
  }

  if (typeof value.enabled !== "boolean") {
    throw new Error("notification_invalid_enabled");
  }

  if (
    typeof value.expectedRevision !== "number" ||
    !Number.isSafeInteger(value.expectedRevision) ||
    value.expectedRevision < 0
  ) {
    throw new Error("notification_invalid_revision");
  }

  return {
    eventType,
    channel: value.channel as NotificationChannel,
    enabled: value.enabled,
    expectedRevision: value.expectedRevision,
    templateKey: definition.templateKey,
    configuration: {}
  };
}