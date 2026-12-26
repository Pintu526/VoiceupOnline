import assert from "node:assert/strict";
import test from "node:test";
import { getCampaignMetrics } from "../src/lib.ts";
import { campaignFigures, goalReached, signatureGoal } from "../src/metrics/campaignFigures.ts";
import { aggregateExecutive, campaignTarget, INDIA, reportingRange } from "../src/pages/app/executiveIntelligence.ts";
import { executiveSignatureMetrics } from "../src/pages/app/executiveMetrics.ts";

const now = Date.parse("2026-12-25T20:00:00Z"); // 1:30 at night on 26 December in India
const kinds = ["online", "field", "scan"], states = ["verified", "verified", "pending", "duplicate", "rejected"];
const signers = Array.from({ length: 120 }, (_, i) => ({ id: `s${i}`, campaignId: i % 11 ? "c" : "other", name: "Sample", source: kinds[i % 3], status: states[i % 5], otpVerified: i % 2 === 0,
  referredBy: i % 4 ? undefined : "x", signedAt: new Date(now - i * 3 * 3600e3).toISOString() }));
const f = campaignFigures(signers, "c", now), campaign = { id: "c", goal: 1000, maxSignersAllowed: 0, startDate: "2026-12-01", endDate: "2026-12-31" };

test("the parts of the figures always add up to the whole", () => {
  assert.equal(f.verified + f.waiting + f.twice + f.refused, f.all);
  assert.equal(f.online + f.team + f.paper + f.other, f.all);
  assert.equal(f.verifiedOnline + f.verifiedTeam + f.verifiedPaper + f.verifiedOther, f.verified);
  assert.ok(f.verifiedTeam > 0, "field team signatures are part of the example");
});
test("Command Center, the shell, the public page and the shared figures give the same totals", () => {
  const range = reportingRange("lifetime", now, "", "", INDIA);
  const cc = aggregateExecutive({ campaignId: "c", workspaceId: "", region: "", range, now, signers, offset: INDIA });
  assert.deepEqual([cc.count, cc.status.verified, cc.status.pending, cc.status.duplicate, cc.status.rejected], [f.all, f.verified, f.waiting, f.twice, f.refused]);
  assert.deepEqual([cc.source.online, cc.source.field, cc.source.scan], [f.online, f.team, f.paper]);
  const shell = getCampaignMetrics(campaign, signers), strip = executiveSignatureMetrics(signers, "c", 30, now, INDIA);
  assert.deepEqual([shell.total, shell.verified, shell.online, shell.scanned], [f.all, f.verified, f.online, f.paper]);
  assert.deepEqual([strip.total, strip.verified, strip.field], [f.all, f.verified, f.team + f.paper]);
  assert.equal(shell.progress, goalReached(f.verified, signatureGoal(campaign)));
  assert.equal(cc.goalVerified, f.verified);
});
test("periods begin at midnight in India on every screen", () => {
  const today = reportingRange("today", now, "", "", INDIA);
  assert.equal(new Date(today.start).toISOString(), "2026-12-25T18:30:00.000Z");
  const count = (period, from, through) => aggregateExecutive({ campaignId: "c", workspaceId: "", region: "", range: reportingRange(period, now, from, through, INDIA), now, signers, offset: INDIA });
  assert.equal(count("today").count, f.today);
  const week = count("custom", "2026-12-20", "2026-12-26");
  assert.equal(week.count, f.week);
  assert.equal(week.trend.reduce((sum, day) => sum + day.value, 0), f.week, "the chart adds up to its period");
  assert.equal(count("custom", "2026-12-13", "2026-12-19").count, f.weekBefore);
});
test("a forecast is worked out from verified signatures only", () => {
  const target = campaignTarget(campaign, f.verified, now, INDIA);
  assert.ok(target.projection > f.verified); assert.equal(target.remaining, 1000 - f.verified);
});
