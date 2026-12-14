import {
  coordinatorGeographyLevels,
  coordinatorRoles,
  coordinatorStatuses
} from "./types.ts";
import type {
  Coordinator,
  CoordinatorActivity,
  CoordinatorCampaignLink,
  CoordinatorDashboardMetrics,
  CoordinatorGeography,
  CoordinatorNetworkSnapshot,
  CoordinatorReferral,
  CoordinatorTreeNode
} from "./types.ts";

const commandCenterListLimit = 5;

export const coordinatorLifecycleStages = [
  "draft",
  "invite_ready",
  "mobile_verified",
  "active",
  "transferred",
  "suspended",
  "reactivated",
  "archived"
] as const;

export type CoordinatorLifecycleStage = (typeof coordinatorLifecycleStages)[number];
export type CoordinatorLifecycleAction = "verify_mobile" | "activate" | "transfer" | "suspend" | "reactivate" | "archive";

function timestamp(value: string): number {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function buildCoordinatorTree(coordinators: Coordinator[]): CoordinatorTreeNode[] {
  const nodes = new Map(coordinators.map((coordinator) => [
    coordinator.id,
    { coordinator, children: [] as CoordinatorTreeNode[] }
  ]));
  const cyclicCoordinatorIds = new Set<string>();
  for (const node of nodes.values()) {
    const path = new Set<string>();
    let current: CoordinatorTreeNode | undefined = node;
    while (current) {
      const currentId = current.coordinator.id;
      if (path.has(currentId)) {
        for (const coordinatorId of path) cyclicCoordinatorIds.add(coordinatorId);
        break;
      }
      path.add(currentId);
      const parentId: string | undefined = current.coordinator.reportsToCoordinatorId;
      current = parentId ? nodes.get(parentId) : undefined;
    }
  }
  const roots: CoordinatorTreeNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.coordinator.reportsToCoordinatorId
      ? nodes.get(node.coordinator.reportsToCoordinatorId)
      : undefined;
    if (
      parent
      && parent.coordinator.id !== node.coordinator.id
      && !cyclicCoordinatorIds.has(node.coordinator.id)
      && !cyclicCoordinatorIds.has(parent.coordinator.id)
    ) parent.children.push(node);
    else roots.push(node);
  }
  const sortNodes = (items: CoordinatorTreeNode[]) => {
    items.sort((left, right) => left.coordinator.fullName.localeCompare(right.coordinator.fullName));
    items.forEach((item) => sortNodes(item.children));
  };
  sortNodes(roots);
  return roots;
}

export function coordinatorGeographyLabel(
  coordinator: Coordinator,
  geographies: CoordinatorGeography[]
): string {
  const geography = geographies.find((item) => item.id === coordinator.geographyId);
  return geography?.path.join(" › ") ?? "";
}

export function getCoordinatorDashboardMetrics(
  coordinators: Coordinator[],
  campaignLinks: CoordinatorCampaignLink[],
  referrals: CoordinatorReferral[]
): CoordinatorDashboardMetrics {
  const coordinatorIds = new Set(coordinators.map((item) => item.id));
  return {
    total: coordinators.length,
    active: coordinators.filter((item) => item.status === "active").length,
    mobileVerified: coordinators.filter((item) => Boolean(item.mobileVerifiedAt)).length,
    linkedToCampaign: new Set(
      campaignLinks
        .filter((item) => coordinatorIds.has(item.coordinatorId))
        .map((item) => item.coordinatorId)
    ).size,
    geographyCoverage: new Set(coordinators.map((item) => item.geographyId).filter(Boolean)).size,
    referralLinks: referrals.filter((item) => (
      item.status === "accepted"
      && coordinatorIds.has(item.inviterCoordinatorId)
      && coordinatorIds.has(item.referredCoordinatorId)
    )).length
  };
}

export function getCoordinatorCommandCenter(snapshot: CoordinatorNetworkSnapshot) {
  const metrics = getCoordinatorDashboardMetrics(
    snapshot.coordinators,
    snapshot.campaignLinks,
    snapshot.referrals
  );
  const percentage = (count: number) => metrics.total > 0 ? Math.round((count / metrics.total) * 100) : 0;
  const statusCounts = new Map(coordinatorStatuses.map((status) => [status, 0]));
  const roleCounts = new Map(coordinatorRoles.map((role) => [role, 0]));
  for (const coordinator of snapshot.coordinators) {
    statusCounts.set(coordinator.status, (statusCounts.get(coordinator.status) ?? 0) + 1);
    roleCounts.set(coordinator.role, (roleCounts.get(coordinator.role) ?? 0) + 1);
  }
  const statusDistribution = coordinatorStatuses.map((status) => {
    const count = statusCounts.get(status) ?? 0;
    return { status, count, percentage: percentage(count) };
  });
  const roleDistribution = coordinatorRoles.map((role) => {
    const count = roleCounts.get(role) ?? 0;
    return { role, count, percentage: percentage(count) };
  });

  const geographyById = new Map(snapshot.geographies.map((geography) => [geography.id, geography]));
  const coveredGeographyIds = new Set<string>();
  for (const coordinator of snapshot.coordinators) {
    const visited = new Set<string>();
    let geography = geographyById.get(coordinator.geographyId);
    while (geography && !visited.has(geography.id)) {
      coveredGeographyIds.add(geography.id);
      visited.add(geography.id);
      geography = geography.parentId ? geographyById.get(geography.parentId) : undefined;
    }
  }
  const coverageByLevel = coordinatorGeographyLevels.flatMap((level) => {
    const known = snapshot.geographies.filter((geography) => geography.level === level);
    if (known.length === 0) return [];
    return [{
      level,
      known: known.length,
      covered: known.filter((geography) => coveredGeographyIds.has(geography.id)).length,
      coordinators: snapshot.coordinators.filter((coordinator) => geographyById.get(coordinator.geographyId)?.level === level).length
    }];
  });
  const coverageGaps = snapshot.geographies
    .filter((geography) => !coveredGeographyIds.has(geography.id))
    .sort((left, right) => left.path.join("/").localeCompare(right.path.join("/")));

  const recentActivity = [...snapshot.activity]
    .sort((left, right) => timestamp(right.createdAt) - timestamp(left.createdAt))
    .slice(0, commandCenterListLimit);
  const recentlyAdded = [...snapshot.coordinators]
    .sort((left, right) => timestamp(right.createdAt) - timestamp(left.createdAt))
    .slice(0, commandCenterListLimit);
  const recentStatusChanges: CoordinatorActivity[] = snapshot.activity
    .filter((activity) => activity.action === "coordinator.status_changed")
    .sort((left, right) => timestamp(right.createdAt) - timestamp(left.createdAt))
    .slice(0, commandCenterListLimit);
  const archivedCoordinatorIds = new Set(
    snapshot.activity
      .filter((activity) => activity.action === "coordinator.deleted" && activity.coordinatorId)
      .map((activity) => activity.coordinatorId as string)
  );

  return {
    metrics,
    statusDistribution,
    roleDistribution,
    coverage: {
      known: snapshot.geographies.length,
      covered: coveredGeographyIds.size,
      byLevel: coverageByLevel,
      gaps: coverageGaps
    },
    recentActivity,
    recentlyAdded,
    recentStatusChanges,
    lifecycle: {
      active: metrics.active,
      suspended: statusCounts.get("suspended") ?? 0,
      verified: metrics.mobileVerified,
      pending: statusCounts.get("invited") ?? 0,
      archived: archivedCoordinatorIds.size
    }
  };
}

function statusStage(status: unknown): CoordinatorLifecycleStage | "inactive" | undefined {
  return status === "invited"
    ? "invite_ready"
    : status === "active"
      ? "active"
      : status === "suspended"
        ? "suspended"
        : status === "inactive"
          ? "inactive"
          : undefined;
}

export function getCoordinatorLifecycle(
  snapshot: CoordinatorNetworkSnapshot,
  coordinatorId: string
) {
  const coordinator = snapshot.coordinators.find((item) => item.id === coordinatorId);
  if (!coordinator) return null;
  const activity = snapshot.activity
    .filter((entry) => entry.coordinatorId === coordinatorId)
    .sort((left, right) => timestamp(left.createdAt) - timestamp(right.createdAt));
  const statusChanges = activity.filter((entry) => entry.action === "coordinator.status_changed");
  const activation = statusChanges.find((entry) => entry.metadata.to === "active");
  const suspension = [...statusChanges].reverse().find((entry) => entry.metadata.to === "suspended");
  const reactivation = [...statusChanges].reverse().find(
    (entry) => entry.metadata.from === "suspended" && entry.metadata.to === "active"
  );
  const archived = [...activity].reverse().find((entry) => entry.action === "coordinator.deleted");
  const latestStatusChange = statusChanges[statusChanges.length - 1];
  const currentStage: CoordinatorLifecycleStage | "inactive" = archived
    ? "archived"
    : coordinator.status === "active" && reactivation
      ? "reactivated"
      : coordinator.status === "invited" && coordinator.mobileVerifiedAt
        ? "mobile_verified"
        : statusStage(coordinator.status) ?? "inactive";
  const previousStage = latestStatusChange
    ? statusStage(latestStatusChange.metadata.from)
    : currentStage === "mobile_verified"
      ? "invite_ready"
      : currentStage === "invite_ready"
        ? "draft"
        : undefined;

  const validActions: CoordinatorLifecycleAction[] = coordinator.status === "invited"
    ? coordinator.mobileVerifiedAt ? ["activate", "archive"] : ["verify_mobile", "archive"]
    : coordinator.status === "active"
      ? ["transfer", "suspend", "archive"]
      : coordinator.status === "suspended"
        ? ["reactivate", "archive"]
        : coordinator.mobileVerifiedAt
          ? ["reactivate", "archive"]
          : ["verify_mobile", "archive"];
  const actions = snapshot.canManage ? validActions : [];

  const completed = new Set<CoordinatorLifecycleStage>(["draft", "invite_ready"]);
  if (coordinator.mobileVerifiedAt) completed.add("mobile_verified");
  if (activation || coordinator.status === "active") completed.add("active");
  if (suspension || coordinator.status === "suspended") completed.add("suspended");
  if (reactivation) completed.add("reactivated");
  if (archived) completed.add("archived");

  return {
    currentStage,
    previousStage,
    actions,
    milestones: coordinatorLifecycleStages.map((stage) => ({
      stage,
      completed: completed.has(stage),
      current: stage === currentStage
    })),
    dates: {
      created: coordinator.createdAt,
      verified: coordinator.mobileVerifiedAt,
      activated: activation?.createdAt,
      suspended: suspension?.createdAt,
      reactivated: reactivation?.createdAt,
      archived: archived?.createdAt,
      updated: coordinator.updatedAt
    }
  };
}

export function getCoordinatorProfileWorkspace(
  snapshot: CoordinatorNetworkSnapshot,
  coordinatorId: string
) {
  const coordinatorById = new Map(snapshot.coordinators.map((coordinator) => [coordinator.id, coordinator]));
  const geographyById = new Map(snapshot.geographies.map((geography) => [geography.id, geography]));
  const coordinator = coordinatorById.get(coordinatorId);
  if (!coordinator) return null;

  const geographyChain: CoordinatorGeography[] = [];
  const visitedGeographies = new Set<string>();
  let geography = geographyById.get(coordinator.geographyId);
  while (geography && !visitedGeographies.has(geography.id)) {
    geographyChain.unshift(geography);
    visitedGeographies.add(geography.id);
    geography = geography.parentId ? geographyById.get(geography.parentId) : undefined;
  }

  const reportingChain: Coordinator[] = [];
  const visitedCoordinators = new Set([coordinator.id]);
  let manager = coordinator.reportsToCoordinatorId
    ? coordinatorById.get(coordinator.reportsToCoordinatorId)
    : undefined;
  while (manager && !visitedCoordinators.has(manager.id)) {
    reportingChain.unshift(manager);
    visitedCoordinators.add(manager.id);
    manager = manager.reportsToCoordinatorId
      ? coordinatorById.get(manager.reportsToCoordinatorId)
      : undefined;
  }

  const directReports = snapshot.coordinators
    .filter((candidate) => candidate.reportsToCoordinatorId === coordinator.id)
    .sort((left, right) => left.fullName.localeCompare(right.fullName));
  const campaignLinks = snapshot.campaignLinks
    .filter((link) => link.coordinatorId === coordinator.id)
    .sort((left, right) => timestamp(right.assignedAt) - timestamp(left.assignedAt));
  const activity = snapshot.activity
    .filter((entry) => entry.coordinatorId === coordinator.id)
    .sort((left, right) => timestamp(right.createdAt) - timestamp(left.createdAt));
  const timeline = [
    ...activity.map((entry) => ({
      kind: "audit" as const,
      id: `audit-${entry.id}`,
      createdAt: entry.createdAt,
      activity: entry
    })),
    ...campaignLinks.map((link) => ({
      kind: "assignment" as const,
      id: `assignment-${link.campaignId}-${link.assignedAt}`,
      createdAt: link.assignedAt,
      campaignLink: link
    }))
  ].sort((left, right) => timestamp(right.createdAt) - timestamp(left.createdAt));

  return {
    coordinator,
    manager: coordinator.reportsToCoordinatorId
      ? coordinatorById.get(coordinator.reportsToCoordinatorId)
      : undefined,
    reportingChain,
    directReports,
    geography: geographyById.get(coordinator.geographyId),
    geographyChain,
    campaignLinks,
    activity,
    timeline,
    lastActivityAt: timeline[0]?.createdAt,
    scorecard: {
      assignments: campaignLinks.length,
      activityEvents: activity.length,
      coverageLevels: geographyChain.length,
      directReports: directReports.length,
      mobileVerified: Boolean(coordinator.mobileVerifiedAt)
    }
  };
}

export function coordinatorMatchesSearch(
  coordinator: Coordinator,
  geographyLabel: string,
  search: string
): boolean {
  const query = search.trim().toLocaleLowerCase("en-IN");
  if (!query) return true;
  return [
    coordinator.fullName,
    coordinator.phone,
    coordinator.email ?? "",
    coordinator.referralCode,
    coordinator.role,
    coordinator.status,
    geographyLabel
  ].some((value) => value.toLocaleLowerCase("en-IN").includes(query));
}
