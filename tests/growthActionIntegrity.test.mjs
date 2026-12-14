import test from "node:test";
import assert from "node:assert/strict";
import {
  buildGrowthActionCenterModel,
  createCommandEnvironment,
  executeGrowthCommand,
  undoGrowthCommand
} from "../src/growth/commands/commandService.ts";

test("Action Center does not invent urgent or evidence-based recommendations for an empty campaign", () => {
  const env = createCommandEnvironment({ campaignId: "campaign-empty" });
  const model = buildGrowthActionCenterModel({ env });

  assert.deepEqual(model.urgentActions, []);
  assert.equal(model.recommendedActions.some((action) => action.trigger === "recommendation"), false);
  assert.equal(model.recommendedActions.every((action) => action.reason === "Available command"), true);
});

test("Growth command execution and undo reject cross-campaign or anonymous contexts", async () => {
  const env = createCommandEnvironment({ campaignId: "campaign-1" });
  const crossCampaign = {
    campaignId: "campaign-2",
    actor: "admin-1",
    trigger: "manual",
    dedupeKey: "campaign-2:share_campaign:manual:1"
  };
  await assert.rejects(
    executeGrowthCommand({ commandId: "share_campaign", context: crossCampaign, env }),
    /growth_command_campaign_scope_mismatch/
  );
  await assert.rejects(
    undoGrowthCommand({ commandId: "share_campaign", context: crossCampaign, env }),
    /growth_command_campaign_scope_mismatch/
  );
  await assert.rejects(
    executeGrowthCommand({
      commandId: "share_campaign",
      context: {
        campaignId: "campaign-1",
        actor: "   ",
        trigger: "manual",
        dedupeKey: "campaign-1:share_campaign:manual:1"
      },
      env
    }),
    /growth_command_actor_required/
  );
});
