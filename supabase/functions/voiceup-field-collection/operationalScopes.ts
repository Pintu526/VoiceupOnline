interface Scope {
  workspaceId: string;
  campaignId: string;
}

interface Authorization {
  authorized?: boolean;
  actorUserId?: string;
  workspaceId?: string;
  campaignId?: string;
  operationalRole?: string;
}

const operationalRoles = new Set(["campaign_admin", "coordinator", "reviewer", "collector", "volunteer"]);
const maxParallelChecks = 8;

export async function verifyOperationalScopes(
  scopes: readonly Scope[],
  actorUserId: string,
  authorize: (scope: Scope) => Promise<Authorization | null>
): Promise<Array<Scope & { operationalRole: string }>> {
  const unique = [...new Map(scopes.map((scope) => [
    JSON.stringify([scope.workspaceId, scope.campaignId]), scope
  ])).values()];
  const result: Array<Scope & { operationalRole: string }> = [];
  for (let i = 0; i < unique.length; i += maxParallelChecks) {
    const batch = await Promise.all(unique.slice(i, i + maxParallelChecks).map(async (scope) => {
      const verdict = await authorize(scope);
      const role = verdict?.operationalRole;
      if (verdict?.authorized !== true || verdict.actorUserId !== actorUserId
        || verdict.workspaceId !== scope.workspaceId || verdict.campaignId !== scope.campaignId
        || !role || !operationalRoles.has(role)) return null;
      return { ...scope, operationalRole: role };
    }));
    for (const scope of batch) if (scope) result.push(scope);
  }
  return result;
}
