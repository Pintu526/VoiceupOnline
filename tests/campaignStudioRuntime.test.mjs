import test from "node:test";
import assert from "node:assert/strict";
import {
  applyCampaignStudioRevision,
  createCampaignStudioDraft,
  createCampaignStudioRollback,
  previewCampaignStudioRevision,
  publishCampaignStudioRevision,
  updateCampaignStudioDraft
} from "../src/campaignStudio/runtime.ts";
import { resolveCampaignVerificationPolicy } from "../src/universalIdentity.ts";

function campaign(overrides = {}) {
  return {
    id: "campaign-1",
    title: "Legacy campaign",
    localizedContent: { en: { title: "Legacy campaign" } },
    adminEmail: "owner@example.test",
    adminPasscode: "legacy-secret",
    adminProvisioningStatus: "provisioned",
    maxScansAllowed: 250,
    ...overrides
  };
}

test("Campaign Studio requires a matching preview before publish", () => {
  const draft = createCampaignStudioDraft({ campaign: campaign(), actorId: "admin-1", now: "2026-12-07T00:00:00.000Z" });
  const changed = updateCampaignStudioDraft(draft, {
    localizedContent: { en: { title: "Published title" }, hi: { title: "प्रकाशित शीर्षक" } }
  });
  const preview = previewCampaignStudioRevision(changed, "2026-12-07T00:01:00.000Z");
  assert.throws(() => publishCampaignStudioRevision({
    state: { revisions: [] },
    draft: changed,
    preview: { ...preview, checksum: "stale" },
    actorId: "admin-1"
  }), /campaign_studio_preview_stale/);
  const state = publishCampaignStudioRevision({
    state: { revisions: [] }, draft: changed, preview, actorId: "admin-1", now: "2026-12-07T00:02:00.000Z"
  });
  assert.equal(state.revisions[0].status, "published");
  assert.equal(state.activeRevisionId, changed.id);
});

test("publishing preserves paper and authentication contracts", () => {
  const legacy = campaign();
  const draft = createCampaignStudioDraft({ campaign: legacy, actorId: "admin-1" });
  const preview = previewCampaignStudioRevision(draft);
  const state = publishCampaignStudioRevision({ state: { revisions: [] }, draft, preview, actorId: "admin-1" });
  const applied = applyCampaignStudioRevision(legacy, state.revisions[0]);
  assert.equal(applied.adminEmail, legacy.adminEmail);
  assert.equal(applied.adminPasscode, legacy.adminPasscode);
  assert.equal(applied.adminProvisioningStatus, legacy.adminProvisioningStatus);
  assert.equal(applied.maxScansAllowed, legacy.maxScansAllowed);
  assert.equal(applied.studioPolicy.signing.collectLocationAtSigning, false);
});

test("location collection remains configurable and publishing rejects snapshot edits after preview", () => {
  const base = campaign();
  const original = createCampaignStudioDraft({ campaign: base, actorId: "admin-1" });
  const policy = original.snapshot.policy;
  const draft = updateCampaignStudioDraft(original, {
    policy: { ...policy, signing: { ...policy.signing, collectLocationAtSigning: true } }
  });
  const preview = previewCampaignStudioRevision(draft);
  const options = { state: { revisions: [] }, draft, preview, actorId: "admin-1" };
  const invalidPreview = structuredClone(preview);
  invalidPreview.snapshot.policy.signing.collectLocationAtSigning = false;
  assert.throws(
    () => publishCampaignStudioRevision({ ...options, preview: invalidPreview }),
    /campaign_studio_preview_stale/
  );
  const state = publishCampaignStudioRevision(options);
  assert.equal(applyCampaignStudioRevision(base, state.revisions[0]).studioPolicy.signing.collectLocationAtSigning, true);
});

test("rollback creates a new auditable draft without mutating history", () => {
  const base = campaign();
  const firstDraft = createCampaignStudioDraft({ campaign: base, actorId: "admin-1" });
  const firstState = publishCampaignStudioRevision({
    state: { revisions: [] },
    draft: firstDraft,
    preview: previewCampaignStudioRevision(firstDraft),
    actorId: "admin-1"
  });
  const secondDraft = createCampaignStudioDraft({ campaign: base, state: firstState, actorId: "admin-2" });
  const secondState = publishCampaignStudioRevision({
    state: firstState,
    draft: updateCampaignStudioDraft(secondDraft, { localizedContent: { en: { title: "Second" } } }),
    preview: previewCampaignStudioRevision(updateCampaignStudioDraft(secondDraft, { localizedContent: { en: { title: "Second" } } })),
    actorId: "admin-2"
  });
  const rollback = createCampaignStudioRollback({
    campaign: base,
    state: secondState,
    targetRevisionId: firstState.activeRevisionId,
    actorId: "admin-3"
  });
  assert.equal(rollback.status, "draft");
  assert.equal(rollback.rollbackOfRevisionId, firstState.activeRevisionId);
  assert.equal(secondState.revisions.length, 2);
});

test("Campaign Studio signing policy overrides legacy verification flags", () => {
  const draft = createCampaignStudioDraft({ campaign: campaign({ screenOtpEnabled: false, smsOtpEnabled: false }), actorId: "admin-1" });
  assert.deepEqual(resolveCampaignVerificationPolicy({
    screenOtpEnabled: false,
    smsOtpEnabled: false,
    studioPolicy: draft.snapshot.policy
  }), {
    screenEnabled: true,
    smsEnabled: false,
    direct: false,
    selectableMethods: ["screen_otp"],
    legacyScreenFallback: false
  });
});

test("Campaign Studio state cannot mix campaign revision histories", () => {
  const firstCampaign = campaign();
  const firstDraft = createCampaignStudioDraft({ campaign: firstCampaign, actorId: "admin-1" });
  const firstState = publishCampaignStudioRevision({
    state: { revisions: [] },
    draft: firstDraft,
    preview: previewCampaignStudioRevision(firstDraft),
    actorId: "admin-1"
  });
  const otherCampaign = campaign({ id: "campaign-2", title: "Other campaign" });

  assert.throws(() => createCampaignStudioDraft({
    campaign: otherCampaign,
    state: firstState,
    actorId: "admin-2"
  }), /campaign_studio_state_scope_mismatch/);

  const otherDraft = createCampaignStudioDraft({ campaign: otherCampaign, actorId: "admin-2" });
  assert.throws(() => publishCampaignStudioRevision({
    state: firstState,
    draft: otherDraft,
    preview: previewCampaignStudioRevision(otherDraft),
    actorId: "admin-2"
  }), /campaign_studio_state_scope_mismatch/);
});

test("Campaign Studio rejects a dangling or non-published active revision", () => {
  const base = campaign();
  const draft = createCampaignStudioDraft({ campaign: base, actorId: "admin-1" });
  assert.throws(() => createCampaignStudioDraft({
    campaign: base,
    state: { revisions: [draft], activeRevisionId: draft.id },
    actorId: "admin-2"
  }), /campaign_studio_active_revision_invalid/);
  assert.throws(() => publishCampaignStudioRevision({
    state: { revisions: [], activeRevisionId: "missing" },
    draft,
    preview: previewCampaignStudioRevision(draft),
    actorId: "admin-1"
  }), /campaign_studio_active_revision_invalid/);
});

test("Campaign Studio rejects tampered revision identity and snapshot content", () => {
  const base = campaign();
  const draft = createCampaignStudioDraft({ campaign: base, actorId: "admin-1" });
  const tamperedSnapshot = structuredClone(draft);
  tamperedSnapshot.snapshot.localizedContent.en.title = "Tampered after checksum";
  assert.throws(
    () => previewCampaignStudioRevision(tamperedSnapshot),
    /campaign_studio_revision_integrity_invalid/
  );

  const tamperedId = { ...draft, id: "campaign-1:studio:999:forged" };
  assert.throws(
    () => updateCampaignStudioDraft(tamperedId, { localizedContent: { en: { title: "Changed" } } }),
    /campaign_studio_revision_integrity_invalid/
  );

  const published = publishCampaignStudioRevision({
    state: { revisions: [] },
    draft,
    preview: previewCampaignStudioRevision(draft),
    actorId: "admin-1"
  }).revisions[0];
  const tamperedPublished = structuredClone(published);
  tamperedPublished.snapshot.localizedContent.en.title = "Tampered published content";
  assert.throws(
    () => applyCampaignStudioRevision(base, tamperedPublished),
    /campaign_studio_revision_integrity_invalid/
  );
});

test("Campaign Studio rejects duplicate and colliding revision history", () => {
  const base = campaign();
  const firstDraft = createCampaignStudioDraft({ campaign: base, actorId: "admin-1" });
  const firstState = publishCampaignStudioRevision({
    state: { revisions: [] },
    draft: firstDraft,
    preview: previewCampaignStudioRevision(firstDraft),
    actorId: "admin-1"
  });

  assert.throws(() => createCampaignStudioDraft({
    campaign: base,
    state: { revisions: [firstState.revisions[0], structuredClone(firstState.revisions[0])] },
    actorId: "admin-2"
  }), /campaign_studio_revision_history_invalid/);

  const collidingDraft = createCampaignStudioDraft({ campaign: base, actorId: "admin-2" });
  assert.throws(() => publishCampaignStudioRevision({
    state: firstState,
    draft: collidingDraft,
    preview: previewCampaignStudioRevision(collidingDraft),
    actorId: "admin-2"
  }), /campaign_studio_revision_collision/);
});
