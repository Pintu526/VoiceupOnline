// A business, its first plan, its first marketplace, the owner's seat and a ready design, one after another through the ordinary functions.
// What is done is remembered, so pressing again goes on where it stopped and nothing is made twice.
import type { PlanInput, Right } from "../client";
import type { Category } from "../client";
import type { RestoreResult } from "../data/exchange";
import type { Saas } from "../shared";
export const makeSteps = ["business", "plan", "market", "owner", "look"] as const;
export type MakeStep = typeof makeSteps[number];
export interface MakeInput { blueprint: string; name: string; businessSlug: string; workspaceId: string; enginePlanId: string; color: string; categories?: Category[]; plan: PlanInput; market: { name: string; slug: string; rights: Right[] }; design?: string }
export interface Made { businessId?: string; planId?: string; installationId?: string; slug?: string; owner?: boolean; look?: "done" | "skipped" | "failed" }
export async function makeAll(saas: Saas, x: MakeInput, made: Made, key: string, onStep: (step: MakeStep) => void): Promise<Made> {
  if (!made.businessId) { onStep("business"); made.businessId = (await saas.client.createBusiness({ blueprint: x.blueprint, name: x.name, slug: x.businessSlug, workspaceId: x.workspaceId, planId: x.enginePlanId, branding: { color: x.color }, ...(x.categories ? { categories: x.categories } : {}) }, `${key}-b`)).businessId; }
  if (!made.planId) { onStep("plan"); made.planId = (await saas.client.createPlan({ type: "saas_business", id: made.businessId }, x.plan)).planId; }
  if (!made.installationId) {
    onStep("market"); const email = (await saas.supabase.auth.getSession()).data.session?.user.email; if (!email) throw new Error("signed out");
    const m = await saas.client.provision(made.businessId, { name: x.market.name, slug: x.market.slug, ownerEmail: email, planId: made.planId, start: "active", rights: x.market.rights, branding: { color: x.color } }, `${key}-${x.market.slug}`.slice(0, 120)); made.installationId = m.installationId; made.slug = m.slug;
  }
  if (!made.owner) { onStep("owner"); const mine = (await saas.client.invitations()).find((i) => i.marketplace === x.market.name && i.business === x.name); if (mine) await saas.client.acceptInvitation(mine.invitationId); made.owner = true; }
  if (!made.look) {
    onStep("look"); if (!x.design) made.look = "skipped";
    else try { // A picture that does not load is no reason to lose the marketplace.
      const { readyDesigns, designSections } = await import("../look/designs"), d = readyDesigns.find((y) => y.key === x.design); if (!d) throw new Error("design");
      const sections = await designSections(d, async (file) => { const r = await fetch(file); if (!r.ok) throw new Error("picture"); return new Uint8Array(await r.arrayBuffer()); });
      const { data, error } = await saas.supabase.rpc("voiceup_engine_market_restore", { p_installation_id: made.installationId, p_trial: false, p_sections: sections }); if (error || (data as RestoreResult).rows.some((r) => r.result === "refused")) throw new Error("restore"); made.look = "done";
    } catch { made.look = "failed"; }
  }
  return made;
}
