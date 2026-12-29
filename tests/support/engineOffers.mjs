// A seller answers the open offer of a marketplace, as the person the membership belongs to.
export async function answerOffer(seller, installationId, accept = true, reason = null) {
  const open = (await seller.rpc("voiceup_engine_seller_offers", { p_installation_id: installationId })).find((o) => o.mine && o.state === "open");
  if (!open) throw new Error("no open offer");
  return seller.rpc("voiceup_engine_seller_answer", { p_offer_id: open.offerId, p_accept: accept, p_reason: reason });
}
