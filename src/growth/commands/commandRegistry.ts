import type {
  GrowthCommandDescriptor,
  GrowthCommandEnvironment,
  GrowthCommandExecutionContext,
  GrowthCommandExecutionResult,
  GrowthCommandId
} from "./types";

const descriptors: GrowthCommandDescriptor[] = [
  {
    id: "share_campaign",
    title: "Share Campaign",
    description: "Publish campaign sharing prompts across configured channels.",
    priority: "high",
    expectedImpact: "Boost supporter acquisition velocity",
    estimatedReach: 250,
    difficulty: "easy",
    timeRequiredMinutes: 3,
    undoSupported: false
  },
  {
    id: "launch_mission",
    title: "Launch Mission",
    description: "Start a mission lifecycle and notify eligible supporters.",
    priority: "high",
    expectedImpact: "Increase repeat supporter activity",
    estimatedReach: 150,
    difficulty: "moderate",
    timeRequiredMinutes: 5,
    undoSupported: true
  },
  {
    id: "launch_challenge",
    title: "Launch Challenge",
    description: "Publish a challenge with participation and winner tracking.",
    priority: "high",
    expectedImpact: "Lift referral competition",
    estimatedReach: 180,
    difficulty: "moderate",
    timeRequiredMinutes: 8,
    undoSupported: true
  },
  {
    id: "create_announcement",
    title: "Create Announcement",
    description: "Create a campaign announcement for all supporters.",
    priority: "medium",
    expectedImpact: "Reactivate inactive supporters",
    estimatedReach: 220,
    difficulty: "easy",
    timeRequiredMinutes: 4,
    undoSupported: true
  },
  {
    id: "send_reminder",
    title: "Send Reminder",
    description: "Send reminder notifications to inactive supporters.",
    priority: "high",
    expectedImpact: "Recover campaign momentum",
    estimatedReach: 120,
    difficulty: "easy",
    timeRequiredMinutes: 3,
    undoSupported: false
  },
  {
    id: "congratulate_winners",
    title: "Congratulate Winners",
    description: "Congratulate current top winners publicly.",
    priority: "medium",
    expectedImpact: "Increase community recognition",
    estimatedReach: 80,
    difficulty: "easy",
    timeRequiredMinutes: 2,
    undoSupported: false
  },
  {
    id: "recognize_volunteers",
    title: "Recognize Volunteers",
    description: "Publish recognition for active volunteers.",
    priority: "medium",
    expectedImpact: "Increase volunteer retention",
    estimatedReach: 90,
    difficulty: "easy",
    timeRequiredMinutes: 3,
    undoSupported: false
  },
  {
    id: "generate_qr",
    title: "Generate QR",
    description: "Generate campaign QR assets for online and offline distribution.",
    priority: "low",
    expectedImpact: "Improve scan funnel",
    estimatedReach: 160,
    difficulty: "easy",
    timeRequiredMinutes: 2,
    undoSupported: false
  },
  {
    id: "publish_leaderboard",
    title: "Publish Leaderboard",
    description: "Publish current leaderboard standings.",
    priority: "medium",
    expectedImpact: "Drive competitive participation",
    estimatedReach: 140,
    difficulty: "easy",
    timeRequiredMinutes: 4,
    undoSupported: false
  },
  {
    id: "publish_achievement",
    title: "Publish Achievement",
    description: "Publish latest achievement winners.",
    priority: "medium",
    expectedImpact: "Increase recognition visibility",
    estimatedReach: 120,
    difficulty: "easy",
    timeRequiredMinutes: 3,
    undoSupported: false
  },
  {
    id: "publish_milestone",
    title: "Publish Milestone",
    description: "Announce campaign milestone completion.",
    priority: "high",
    expectedImpact: "Strengthen social proof",
    estimatedReach: 300,
    difficulty: "easy",
    timeRequiredMinutes: 3,
    undoSupported: false
  },
  {
    id: "publish_weekly_summary",
    title: "Publish Weekly Summary",
    description: "Publish weekly campaign summary.",
    priority: "medium",
    expectedImpact: "Maintain supporter transparency",
    estimatedReach: 210,
    difficulty: "easy",
    timeRequiredMinutes: 5,
    undoSupported: false
  },
  {
    id: "reward_supporters",
    title: "Reward Supporters",
    description: "Distribute rewards for qualified supporters.",
    priority: "high",
    expectedImpact: "Improve conversion and retention",
    estimatedReach: 100,
    difficulty: "advanced",
    timeRequiredMinutes: 7,
    undoSupported: true
  },
  {
    id: "export_reports",
    title: "Export Reports",
    description: "Export campaign operations and growth reports.",
    priority: "low",
    expectedImpact: "Improve admin visibility",
    estimatedReach: 1,
    difficulty: "easy",
    timeRequiredMinutes: 4,
    undoSupported: false
  },
  {
    id: "issue_certificates",
    title: "Issue Certificates",
    description: "Issue certificates to qualified supporters.",
    priority: "high",
    expectedImpact: "Increase recognition trust",
    estimatedReach: 75,
    difficulty: "advanced",
    timeRequiredMinutes: 6,
    undoSupported: true
  }
];

export function getCommandDescriptor(commandId: GrowthCommandId): GrowthCommandDescriptor {
  const descriptor = descriptors.find((item) => item.id === commandId);
  if (!descriptor) {
    throw new Error(`Unknown command descriptor: ${commandId}`);
  }
  return descriptor;
}

export function getAllCommandDescriptors(): GrowthCommandDescriptor[] {
  return descriptors;
}

/** The commands the server can carry out and confirm. Every other command needs a provider that is not connected. */
export const SERVER_PERSISTED_ACT_COMMANDS = new Set<GrowthCommandId>([
  "launch_mission",
  "launch_challenge",
  "create_announcement",
  "publish_leaderboard",
  "issue_certificates"
]);

const SERVER_UNDOABLE_ACT_COMMANDS = new Set<GrowthCommandId>([
  "launch_mission",
  "launch_challenge",
  "create_announcement",
  "publish_leaderboard"
]);

function missionStatusFromSchedule(startAt?: string, endAt?: string) {
  const now = Date.now();
  const start = startAt ? new Date(startAt).getTime() : Number.NaN;
  const end = endAt ? new Date(endAt).getTime() : Number.NaN;
  if (Number.isFinite(end) && now > end) return "expired" as const;
  if (Number.isFinite(start) && now < start) return "scheduled" as const;
  return "running" as const;
}

function failedCommandResult(
  timelineTitle: string,
  message: string,
  retryable: boolean
): GrowthCommandExecutionResult {
  return {
    status: "failed",
    message,
    progress: 0,
    eventType: "growth.command.failed",
    timelineTitle,
    timelineDescription: message,
    retryable
  };
}

export async function executeCommand(
  commandId: GrowthCommandId,
  context: GrowthCommandExecutionContext,
  env: GrowthCommandEnvironment
): Promise<GrowthCommandExecutionResult> {
  const descriptor = getCommandDescriptor(commandId);

  if (!SERVER_PERSISTED_ACT_COMMANDS.has(commandId)) {
    return failedCommandResult(
      `${descriptor.title} unavailable`,
      `${descriptor.title} requires an authorized provider or export channel and cannot be simulated.`,
      false
    );
  }

  let commandSummary = `${descriptor.title} confirmed on server.`;
  let commandPayload: Record<string, unknown> = { trigger: context.trigger };

  if (commandId === "launch_mission") {
    const mission = env.configuration.missions[0];
    if (!mission) {
      return failedCommandResult(
        "Mission launch failed",
        "No missions configured in Growth Configuration Studio.",
        false
      );
    }
    const status = missionStatusFromSchedule(undefined, mission.expiresAt);
    commandSummary = `Mission ${mission.name} is now ${status}.`;
    commandPayload = { missionId: mission.id, status };
  } else if (commandId === "launch_challenge") {
    const challenge = env.configuration.challenges[0];
    if (!challenge) {
      return failedCommandResult(
        "Challenge launch failed",
        "No challenges configured in Growth Configuration Studio.",
        false
      );
    }
    const status = missionStatusFromSchedule(challenge.startAt, challenge.endAt);
    commandSummary = `Challenge ${challenge.name} is now ${status}.`;
    commandPayload = { challengeId: challenge.id, status };
  } else if (commandId === "issue_certificates") {
    const template = env.configuration.certificates.templates[0];
    if (!env.configuration.certificates.enabled || !template) {
      return failedCommandResult(
        "Certificate issuance failed",
        "Certificate issuance is disabled or no template is configured.",
        false
      );
    }
    const eligibleCount = env.runtime?.achievements.filter((item) => item.campaignId === env.campaignId).length ?? 0;
    if (eligibleCount === 0) {
      return failedCommandResult(
        "Certificate issuance skipped",
        "No qualified supporters are eligible for certificate issuance.",
        false
      );
    }
    commandSummary = `Certificate issuance persisted for ${eligibleCount.toLocaleString()} qualified supporters.`;
    commandPayload = { templateId: template.id, eligibleCount };
  }

  // R07: Never report success without durable server confirmation.
  if (!env.persistence) {
    return failedCommandResult(
      `${descriptor.title} requires server connection`,
      `Unable to confirm ${descriptor.title}: server execution backend is not connected.`,
      true
    );
  }

  const persisted = await env.persistence.execute({
    workspaceId: env.workspaceId ?? "default",
    campaignId: env.campaignId,
    commandId,
    dedupeKey: context.dedupeKey,
    payload: commandPayload
  });

  if (!persisted.confirmed) {
    return failedCommandResult(
      `${descriptor.title} failed`,
      persisted.message || `Server rejected ${descriptor.title}.`,
      persisted.retryable ?? true
    );
  }

  return {
    status: "success",
    message: commandSummary,
    progress: 100,
    eventType: "growth.command.executed",
    timelineTitle: `${descriptor.title} persisted`,
    timelineDescription: commandSummary,
    retryable: false,
    undoToken: SERVER_UNDOABLE_ACT_COMMANDS.has(commandId) && persisted.executionId
      ? persisted.executionId
      : undefined
  };
}

export async function undoCommand(
  commandId: GrowthCommandId,
  context: GrowthCommandExecutionContext,
  env?: GrowthCommandEnvironment,
  executionId?: string
): Promise<GrowthCommandExecutionResult> {
  if (!SERVER_UNDOABLE_ACT_COMMANDS.has(commandId)) {
    return failedCommandResult(
      "Undo unsupported",
      `Undo is not supported for ${commandId}.`,
      false
    );
  }
  if (!executionId || !env?.persistence) {
    return failedCommandResult(
      "Undo unavailable",
      `Cannot undo ${commandId} without a persisted server execution reference.`,
      false
    );
  }
  const undone = await env.persistence.undo({
    workspaceId: env.workspaceId ?? "default",
    campaignId: env.campaignId,
    commandId,
    executionId
  });
  if (!undone.confirmed) {
    return failedCommandResult(
      "Undo failed",
      undone.message || `Server rejected undo for ${commandId}.`,
      undone.retryable ?? true
    );
  }
  return {
    status: "success",
    message: `Undo persisted for ${commandId}.`,
    progress: 100,
    eventType: "growth.command.undone",
    timelineTitle: "Command undone",
    timelineDescription: `${commandId} was reversed on server by ${context.actor}.`,
    retryable: false
  };
}
