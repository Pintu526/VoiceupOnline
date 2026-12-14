import test from "node:test";
import assert from "node:assert/strict";
import { isPackageBFutureIdentityContract as valid } from "../src/universalIdentity.ts";

const dependent = {
  chosenUserId: "student_01", referrerAccountId: "referrer-1", referrerAssociationPermanent: true,
  referrerApprovalStatus: "pending", profileCompletionStatus: "complete",
  promotionEligible: false, gauPointsEligible: false, certificateDownloadEligible: false
};

test("dependent contract accepts pending, approved and rejected without benefits", () => {
  for (const status of ["pending", "approved", "rejected"]) assert.equal(valid({ ...dependent, referrerApprovalStatus: status }), true);
});
test("chosen IDs cannot bypass a permanent referrer or manual approval", () => {
  for (const override of [{ chosenUserId: "" }, { chosenUserId: "Student_01" }, { chosenUserId: "student@example.test" },
    { referrerAccountId: undefined }, { referrerAccountId: " " }, { referrerAssociationPermanent: false },
    { referrerApprovalStatus: "not_required" }]) assert.equal(valid({ ...dependent, ...override }), false);
});
test("pending, rejected and incomplete dependent profiles cannot grant any benefit", () => {
  for (const state of [{ referrerApprovalStatus: "pending" }, { referrerApprovalStatus: "rejected" },
    { referrerApprovalStatus: "approved", profileCompletionStatus: "incomplete" }]) {
    for (const benefit of ["promotionEligible", "gauPointsEligible", "certificateDownloadEligible"]) {
      assert.equal(valid({ ...dependent, ...state, [benefit]: true }), false);
    }
  }
});
test("approved complete dependent and ordinary account preserve the existing eligibility contract", () => {
  assert.equal(valid({ ...dependent, referrerApprovalStatus: "approved", promotionEligible: true, gauPointsEligible: true, certificateDownloadEligible: true }), true);
  assert.equal(valid({ referrerAssociationPermanent: false, referrerApprovalStatus: "not_required", profileCompletionStatus: "complete",
    promotionEligible: true, gauPointsEligible: true, certificateDownloadEligible: true }), true);
});
