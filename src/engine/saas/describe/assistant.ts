// How a language model may help read a description, whoever provides it. No provider is connected: with none, the fixed rules
// answer alone. A provider only proposes; its answer is checked against the same allowlists, every fact must quote the
// description, what the rules read outright always wins, and nothing chargeable is sent without a yes to its estimated cost.
import { interpretBusiness, descriptionLimit, needKeys, questionKeys, type DescribeContext, type Found, type NeedKey, type Proposal } from "./interpret.ts";
import { pathKey } from "../model.ts";

export interface AssistantRequest { description: string; blueprints: string[]; categories: string[]; needs: string[]; maxOutputTokens: number }
export interface AssistantEstimate { inputTokens: number; outputTokens: number; costMinor: number; currency: string }
export interface AssistantProvider {
  id: string;
  /** True when this only imitates a provider, for tests and demonstrations. */
  simulated: boolean;
  estimate(request: AssistantRequest): AssistantEstimate;
  complete(request: AssistantRequest, signal: AbortSignal): Promise<{ answer: unknown; usage: AssistantEstimate }>;
}
export interface AssistantBudget { maxCalls: number; maxTokens: number; maxCostMinor: number; maxOutputTokens: number; timeoutMs: number }
export type AssistantOutcome = "not-connected" | "used" | "declined" | "over-budget" | "failed" | "rejected";
export interface AssistedProposal { proposal: Proposal; outcome: AssistantOutcome; simulated: boolean; dropped: number }
export const defaultBudget: AssistantBudget = { maxCalls: 5, maxTokens: 20000, maxCostMinor: 0, maxOutputTokens: 800, timeoutMs: 20000 };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const allowed = ["blueprint", "name", "categories", "needs"];

/** Keeps what is allowlisted and quotes the description; undefined when the answer is not the agreed shape at all. */
function check(answer: unknown, request: AssistantRequest): { facts: Pick<Proposal, "blueprint" | "name" | "categories" | "needs">; dropped: number } | undefined {
  if (!isObject(answer) || Object.keys(answer).some((k) => !allowed.includes(k)) || JSON.stringify(answer).length > 20000) return;
  let dropped = 0;
  const text = request.description.toLowerCase();
  const fact = (v: unknown, ok: (s: string) => boolean): Found<string>[] => {
    if (v === undefined) return [];
    if (isObject(v) && typeof v.value === "string" && typeof v.because === "string" && v.because.trim().length > 1 && text.includes(v.because.toLowerCase()) && ok(v.value)) return [{ value: v.value, because: v.because }];
    dropped += 1; return [];
  };
  const many = (v: unknown, ok: (s: string) => boolean) => Array.isArray(v) ? v.slice(0, 50).flatMap((x) => fact(x, ok)) : fact(v, () => false);
  const [blueprint] = fact(answer.blueprint, (s) => request.blueprints.includes(s)), [name] = fact(answer.name, (s) => s.length <= 80 && text.includes(s.toLowerCase()));
  return { facts: { ...(blueprint ? { blueprint } : {}), ...(name ? { name } : {}), categories: many(answer.categories, (s) => request.categories.includes(s)), needs: many(answer.needs, (s) => request.needs.includes(s)) as Found<NeedKey>[] }, dropped };
}

const join = <T extends string>(first: Found<T>[], second: Found<T>[]) => [...first, ...second.filter((x) => !first.some((y) => y.value === x.value))];

export function createAssistant(provider: AssistantProvider | undefined, budget: AssistantBudget = defaultBudget, confirm: (cost: AssistantEstimate) => Promise<boolean> = async () => false) {
  const spent = { calls: 0, tokens: 0, costMinor: 0 };
  return {
    spent: () => ({ ...spent }),
    async propose(description: string, context: DescribeContext): Promise<AssistedProposal> {
      const rules = interpretBusiness(description, context);
      const only = (outcome: AssistantOutcome, dropped = 0): AssistedProposal => ({ proposal: rules, outcome, simulated: provider?.simulated ?? false, dropped });
      if (!provider) return only("not-connected");
      const request: AssistantRequest = { description: description.slice(0, descriptionLimit), blueprints: context.blueprints.map((b) => b.blueprint),
        categories: context.blueprints.flatMap((b) => b.categories.map((c) => `${b.blueprint}:${pathKey(c.path)}`)), needs: [...needKeys], maxOutputTokens: budget.maxOutputTokens };
      const cost = provider.estimate(request), tokens = cost.inputTokens + cost.outputTokens;
      if (![cost.inputTokens, cost.outputTokens, cost.costMinor].every((n) => Number.isFinite(n) && n >= 0) || spent.calls >= budget.maxCalls || spent.tokens + tokens > budget.maxTokens || spent.costMinor + cost.costMinor > budget.maxCostMinor) return only("over-budget");
      if (cost.costMinor > 0 && !await confirm(cost)) return only("declined");
      // Charged at the estimate before the call, so a call that fails or never answers still counts.
      spent.calls += 1; spent.tokens += tokens; spent.costMinor += cost.costMinor;
      const stop = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const { answer, usage } = await Promise.race([provider.complete(request, stop.signal), new Promise<never>((_, no) => { timer = setTimeout(() => { stop.abort(); no(new Error("timeout")); }, budget.timeoutMs); })]);
        spent.tokens += Math.max(0, usage.inputTokens + usage.outputTokens - tokens); spent.costMinor += Math.max(0, usage.costMinor - cost.costMinor);
        const checked = check(answer, request);
        if (!checked) return only("rejected");
        const { facts, dropped } = checked, blueprint = rules.blueprint ?? facts.blueprint;
        const own = facts.categories.filter((c) => c.value.startsWith(`${blueprint?.value}:`)).map((c) => ({ ...c, value: c.value.slice(c.value.indexOf(":") + 1) }));
        // Something the person said they do not want stays out, whatever the provider proposes.
        const wanted = facts.needs.filter((n) => !rules.unwanted.some((u) => u.value === n.value));
        const name = rules.name ?? facts.name;
        return { outcome: "used", simulated: provider.simulated, dropped: dropped + facts.needs.length - wanted.length,
          proposal: { ...rules, source: "assistant", ...(blueprint ? { blueprint } : {}), ...(name ? { name } : {}), categories: join(rules.categories, own), needs: join(rules.needs, wanted), questions: questionKeys.filter((q) => rules.questions.includes(q) && !(q === "industry" && blueprint)) } };
      } catch { return only("failed"); } finally { clearTimeout(timer); }
    }
  };
}
