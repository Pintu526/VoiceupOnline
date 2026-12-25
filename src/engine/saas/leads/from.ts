// The word in a shared link (?from=whatsapp, or utm_source and utm_campaign). It lives until the tab is closed, is counted once, and goes with an order. No person is behind it.
import { useEffect } from "react";
import type { Commerce } from "../commerce/parts";
import { useRpc } from "../catalogue/use";
const key = (inst: string) => `voiceup-from-${inst}`;
const kept = (inst: string): { source: string; campaign: string } | undefined => { try { const x = JSON.parse(sessionStorage.getItem(key(inst)) ?? "null") as unknown; return x && typeof x === "object" && typeof (x as { source?: unknown }).source === "string" ? { source: (x as { source: string }).source, campaign: String((x as { campaign?: unknown }).campaign ?? "") } : undefined; } catch { return undefined; } };
export function useCameFrom(c: Commerce) {
  const rpc = useRpc(c);
  useEffect(() => { const q = new URLSearchParams(location.search), source = (q.get("from") ?? q.get("utm_source") ?? "").trim().slice(0, 80), campaign = (q.get("utm_campaign") ?? "").trim().slice(0, 80); if (!source || kept(c.inst)?.source === source) return; try { sessionStorage.setItem(key(c.inst), JSON.stringify({ source, campaign })); } catch { return; } void rpc("market_came_from", { p_installation_id: c.inst, p_source: source, p_campaign: campaign }).catch(() => undefined); }, [c.inst, rpc]);
  return (orders: string[]) => { const x = kept(c.inst); if (x && orders.length) void rpc("market_order_from", { p_order_ids: orders, p_source: x.source, p_campaign: x.campaign }).catch(() => undefined); };
}
