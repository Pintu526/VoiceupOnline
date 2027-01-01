// What a licensed marketplace offers its buyers, sellers and owner. Used by the runtime for installations that belong to a
// SaaS business; every list and action is authorised and limited by the database.
import { Trouble } from "./ready/Ready";
import { faultSentence } from "../platform/fault";
import { signInHref } from "../platform/signIn";
import { BillingDesk, MyAgreements } from "./billing/Billing";
import { translateBilling } from "./billing/copy";
import { WhoPays } from "./money/WhoPays";
import { OfferLine, OfferRecord, OfferToMe } from "./offers/Offers";
import { translateOffer } from "./offers/copy";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode, useSyncExternalStore } from "react";
import { BadgeCheck, Search, ShoppingBasket } from "lucide-react";
import { Button, Modal } from "../../businessOs/design/Primitives";
import type { Locale } from "../ui/copy";
import { toEngineError } from "../platform/commands";
import type { Browse, Category, ManagedListing, MarketplaceLicence, Order, Participant, Path, PlanInput, PublicListing, Requirement, Right } from "./client";
import { explain, translateSaas, type SaasKey, type SaasTranslate } from "./copy";
import { blankPlan, categoryName, combineRights, formatDate, formatMoney, formatNumber, moneyInput, parseMoney, pathKey, planInput, splitRights, territoryName, type PlanForm } from "./model";
import { RightsEditor, TerritoryPicker, type RightsValue } from "./RightsEditor";
import { LengthField } from "./LengthField";
import { planPrice, renews, translateLength } from "./length";
import { goodsOf, ownerLine, rightsToday, startingRights, termsWords, translateTerms, type Terms } from "./terms";
import { Message, RightsList, StateTag, useAction, useRequestKey, useSaas, type Saas } from "./shared";
import { BasketView, Notices, ProductView, SavedItems } from "./commerce/Shop";
import { OrderView } from "./commerce/OrderView";
import { CalendarTool, CasesTool, CouponTool, DeliveryTool, ImportListings, MoneyTool, OfferEditor, ReportTool, ReviewTool } from "./commerce/Tools";
import { Stars, Tabs, useCommerce, useLoad, useRun, type Commerce } from "./commerce/parts";
import { AutomationTool, MyWork } from "./automation/Automations";
import { CodSetup, PaymentSetup } from "./pay/Pay";
import { translateData } from "./data/copy";
import { DataTool } from "./data/DataTool";
import { translateAutomation } from "./automation/copy";
import { AnswerList, FieldInputs, FormTool, formRpc, ListingAnswers, useFields } from "./forms/Forms";
import { translateForms } from "./forms/copy";
import { BuyingDesk, PriceHistory, SupplierAgreements } from "./buying/Buying";
import { StockTool } from "./stock/Stock";
import { translateStock } from "./stock/copy";
import { ConnectTool, PolicyGate, PolicyTool, PrivacyBox } from "./policy/Policies";
import { translatePolicy } from "./policy/copy";
import { Compare, Corrected, finerFilter, MoreFilters, nothingFiner, ProductCard, Recent, SavedSearches, Suggestions, useRecent } from "./catalogue/Find";
import { LinkProduct, ProductTool } from "./catalogue/Products";
import { useRpc, useRpcLoad } from "./catalogue/use";
import { translateCatalogue } from "./catalogue/copy";
import { MyPlans, MyRepeats, PlanTool, WaysToSell } from "./ways/Ways";
import { translateWays } from "./ways/copy";
import { HelpBox, HelpDesk } from "./help/Help";
import { translateHelp } from "./help/copy";
import { AddressBook, ShippingTool } from "./shipping/Shipping";
import { Site } from "./pages/PageView";
import { translatePages } from "./pages/copy";
import { CardPicture, CheckedMark, ListingFiles, NewPictures, useCards, useNewPictures, WaitingFiles } from "./media/Media";
import { translateMedia } from "./media/copy";
import { About, AlsoPicker, GroupTool, JoinGroup, MyDuties, PlaceRules, PriceWhy, PricingTool, RateTool, StaffTool, useAlso, useLivePrices } from "./places/Places";
import { translatePlaces } from "./places/copy";
import { AskShop, HelperTool, WriteHelp } from "./helper/Helper";
import { MessageBox, MessageTool } from "./helper/Messages";
import { arranged, Arranged, LayoutTool, useLayout } from "./helper/Together";
import type { Words } from "../ai/writing";
import { CounterTool, forDuties, TeamInvites, TeamTool, useTeam, WaitForTime } from "./team/Team";
import { ArticleTool, DeskBox, HelpPages, NoteTool, ServiceBanner } from "./team/Support";
import { translateTeam } from "./team/copy";
import { CaseRules, IdeaBox, LeadTool, ReviewChecks, SourceTool, TimesTool } from "./leads/Leads";
import { useReturned } from "./returned";
import { useCameFrom } from "./leads/from";
import { BasketTool, RepeatRequest, RuleTool, WantedNow, WordFlags } from "./rules/Rules";
import "./helper/helper.css";
import { Arrival, ChoiceBox, ForYou, GrowTool, Promoted, RewardBox } from "./growth/Growth";
import { translateGrowth } from "./growth/copy";
import { DropSetting, ResellTool, SupplyTool } from "./supply/Supply";
import { translateSupply } from "./supply/copy";
import { ExtraLine, FindSeller, MyPapers, RequestExtras, SellerPage, SellerTool, SellPrivately, Talks, useExtras } from "./trust/Trust";
import { translateTrust } from "./trust/copy";
import { MyPacks, NeedNow, ReadyTool, WaysTool } from "./services/Services";
import { AdviceBox, CopyGoods, CustomerTool, MakerClaim, MakerClaims, PartsTool, StatementTool, StockAhead } from "./customers/Customers";
import { translateCustomers } from "./customers/copy";
import { FigureTool, HealthTool, ManyTool, SpeakButton, useCounted } from "./insight/Insight";
import { DesignPicker, LookTool } from "./look/Look";
import { checkAnswers, say, type Answers, type Field } from "../forms/model";
import "./saas.css";

// Tools only an owner opens arrive when their tab is opened, so buyers and sellers never download them.
const PageTool = lazy(() => import("./pages/PageStudio").then((m) => ({ default: m.PageTool }))), CollectionTool = lazy(() => import("./pages/Collections").then((m) => ({ default: m.CollectionTool }))), GrowthDesk = lazy(() => import("./growth/Growth").then((m) => ({ default: m.GrowthDesk })));
import "./commerce/commerce.css";
import "./automation/automation.css";

interface AreaProps { installationId: string; slug: string; base: string; locale: Locale }

/** Loads once and again on demand; the previous answer stays visible while reloading. */
function useLoaded<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<{ code: string; detail?: string }>();
  const reload = useCallback(async () => { try { setData(await load()); setError(undefined); } catch (e) { setError(toEngineError(e)); } }, deps);
  useEffect(() => { void reload(); }, [reload]); useReturned(reload);
  return { data, error, reload };
}
function Loaded<T>({ value, t, children }: { value: { data?: T; error?: { code: string; detail?: string }; reload?: () => Promise<void> }; t: SaasTranslate; children: (data: T) => ReactNode }) {
  if (value.error && value.data === undefined) return faultSentence(value.error.code) || value.error.code === "internal_error" ? <Trouble code={value.error.code} locale={document.documentElement.lang as Locale} again={value.reload} /> : <p role="alert">{explain(value.error, t)}</p>;
  return value.data === undefined ? <p role="status">{t("loading")}</p> : <>{children(value.data)}</>;
}
const leafCategories = (categories: Category[]) => categories.filter((c) => c.path.length > 0);
function CategorySelect({ categories, value, onChange, label, locale, t, all = false }: { categories: Category[]; value: Path; onChange: (path: Path) => void; label: string; locale: Locale; t: SaasTranslate; all?: boolean }) {
  return <label>{label}<select required={!all} value={pathKey(value)} onChange={(e) => onChange(e.target.value ? e.target.value.split("/") : [])}><option value="">{all ? t("allCategories") : "–"}</option>
    {leafCategories(categories).map((c) => <option key={pathKey(c.path)} value={pathKey(c.path)}>{categoryName(categories, c.path, locale, "")}</option>)}</select></label>;
}

// ---------------------------------------------------------------- buyers

/** The first place this marketplace may sell to, so that a form starts with one that will be accepted. */
function useArea(c: Commerce) { return useRpcLoad<Path[]>(c, "market_areas", { p_installation_id: c.inst }).data?.[0]; }
/** The buyer's place, kept on this device so it is chosen once. */
function usePlace() {
  const [place, set] = useState<Path>(() => { try { const v: unknown = JSON.parse(localStorage.getItem("voiceup-engine-place") ?? "[]"); return Array.isArray(v) && v.length <= 7 && v.every((x) => typeof x === "string") ? v as Path : []; } catch { return []; } });
  return [place, (next: Path) => { set(next); try { localStorage.setItem("voiceup-engine-place", JSON.stringify(next)); } catch { /* storage may be off; the choice still holds for this visit */ } }] as const;
}
type Showing = { item?: string; basket?: boolean; product?: string; seller?: string };
const readShowing = (): Showing => { const q = new URLSearchParams(location.search), item = q.get("item"), product = q.get("product"), seller = q.get("seller"); return seller && /^[0-9a-f-]{36}$/.test(seller) ? { seller } : product && /^[0-9a-f-]{36}$/.test(product) ? { product } : item && /^[0-9a-f-]{36}$/.test(item) ? { item } : q.has("basket") ? { basket: true } : {}; };
/** An item or the basket has its own address, so Back works and a link can be shared. */
function useShowing() {
  const [showing, set] = useState(readShowing);
  useEffect(() => { const back = () => set(readShowing()); addEventListener("popstate", back); return () => removeEventListener("popstate", back); }, []);
  return [showing, (next: Showing) => { const q = new URLSearchParams(location.search); q.delete("item"); q.delete("basket"); q.delete("product"); q.delete("seller"); if (next.seller) q.set("seller", next.seller); if (next.product) q.set("product", next.product); if (next.item) q.set("item", next.item); if (next.basket) q.set("basket", ""); history.pushState(null, "", `${location.pathname}${q.size ? `?${q}` : ""}`); set(next); scrollTo({ top: 0 }); }] as const;
}

const useNarrow = () => useSyncExternalStore((on) => { const m = matchMedia("(max-width: 700px)"); m.addEventListener("change", on); return () => m.removeEventListener("change", on); }, () => matchMedia("(max-width: 700px)").matches);
/** No goods to show: either the choices leave nothing, or the shop is new. Both say what to do next. */
function EmptyShelf({ narrowed, clear, base, k }: { narrowed: boolean; clear: () => void; base: string; k: ReturnType<typeof translateCatalogue> }) {
  return <div className="es-empty-shelf"><h3>{k(narrowed ? "shelfNone" : "shelfNew")}</h3><p>{k(narrowed ? "shelfNoneHelp" : "shelfNewHelp")}</p><div className="es-actions">{narrowed ? <Button variant="primary" onClick={clear}>{k("shelfClear")}</Button> : <a className="vu-button" data-variant="primary" href={`${base}/seller`}>{k("shelfSell")}</a>}</div></div>;
}
/** The public side: the owner's own pages around the shop, or only the shop. */
export function PublicSite({ name, tagline, page, ...area }: AreaProps & { name: string; tagline?: string | null; page?: string }) {
  return <Site {...area} name={name} tagline={tagline} page={page} shop={(onDetail, designed) => <Storefront {...area} onDetail={onDetail} designed={designed} />} />;
}
export function Storefront({ installationId, slug, base, locale, onDetail, designed }: AreaProps & { onDetail?: (open: boolean) => void; designed?: boolean }) {
  const t = useMemo(() => translateSaas(locale), [locale]);
  const saas = useSaas();
  if (!saas) return null;
  return <Shop saas={saas} installationId={installationId} slug={slug} base={base} locale={locale} t={t} onDetail={onDetail} designed={designed} />;
}
function Shop({ saas, installationId, slug, base, locale, t, onDetail, designed }: AreaProps & { saas: Saas; t: SaasTranslate; onDetail?: (open: boolean) => void; designed?: boolean }) {
  const c = useCommerce(saas, installationId, locale);
  const area = useArea(c), [kept, setPlace] = usePlace(), place = kept.length ? kept : area ?? kept;
  const [showing, show] = useShowing(), detail = Boolean(showing.item || showing.basket || showing.product || showing.seller);
  useEffect(() => { onDetail?.(detail); }, [detail]);
  useCounted(c); useCameFrom(c); const [count, setCount] = useState(0);
  const [filter, setFilter] = useState<{ q: string; category: Path; territory: Path; sort: string; offset: number; minRating: string; available: boolean; certified: boolean }>({ q: "", category: [], territory: [], sort: "", offset: 0, minRating: "", available: false, certified: false });
  const [finer, setFiner] = useState(nothingFiner), [picked, setPicked] = useState<string[]>([]), [comparing, setComparing] = useState(false), recent = useRecent(installationId), k = translateCatalogue(locale);
  const [page, setPage] = useState<Browse>();
  const cards = useCards((page?.listings ?? []).map((l) => l.listingId), c), wm = translateMedia(locale), prices = useLivePrices((page?.listings ?? []).map((l) => l.listingId), place, c), also = useAlso(c);
  const [error, setError] = useState<string>();
  const [signedIn, setSignedIn] = useState(false), [mine, setMine] = useState<Record<string, number>>({}), [putting, setPutting] = useState("");
  const [, named] = useState(0);
  const recount = useCallback(() => { void c.api.basket(installationId).then((b) => { setCount(b.lines.length); setMine(Object.fromEntries(b.lines.map((l) => [l.listingId, l.quantity]))); }).catch(() => { setCount(0); setMine({}); }); }, [c, installationId]);
  // One press buys what needs no choice. Whatever does (options, a time, a minimum) opens the article instead.
  const buy = (l: { listingId: string; options?: number; bookable?: boolean }) => {
    if (mine[l.listingId]) { show({ basket: true }); return; }
    if (!signedIn || l.bookable || (l.options ?? 0) > 1) { show({ item: l.listingId }); return; }
    setPutting(l.listingId);
    void c.api.setBasket(l.listingId, null, 1).then(recount).catch(() => show({ item: l.listingId })).finally(() => setPutting(""));
  };
  useEffect(() => { if (signedIn) recount(); }, [signedIn, recount, showing]);
  useEffect(() => { void saas.userId().then((id) => setSignedIn(Boolean(id))).catch(() => undefined); }, [saas]);
  const asked = useMemo(() => ({ ...(filter.q.trim() ? { q: filter.q.trim() } : {}), ...(filter.category.length ? { category: filter.category } : {}), ...(filter.territory.length ? { territory: filter.territory } : {}), ...(filter.minRating ? { minRating: filter.minRating } : {}), ...(filter.available ? { available: "true" } : {}), ...(filter.certified ? { certified: "true" } : {}), ...finerFilter(finer) }), [filter, finer]);
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      void saas.client.browse(slug, { ...asked, ...(filter.sort ? { sort: filter.sort } : {}), offset: filter.offset })
        .then(async (next) => {
          if (!current) return;
          setError(undefined);
          setPage((old) => filter.offset && old ? { ...next, listings: [...old.listings, ...next.listings] } : next);
          if (signedIn) { await saas.book.resolve(next.listings.map((l) => l.territory)); if (current) named((n) => n + 1); }
        }).catch((e) => { if (current) setError(explain(toEngineError(e), t)); });
    }, filter.q ? 250 : 0);
    return () => { current = false; clearTimeout(timer); };
  }, [saas, slug, filter, asked, t, signedIn]);
  // The choices stand beside the goods where there is room; on a phone they open when asked for.
  const [keepAsk] = useState(() => ({ open: false, question: "" })), [wide] = useState(() => matchMedia("(min-width: 62rem)").matches), phone = useNarrow(), narrowed = [filter.minRating, filter.available, filter.certified, filter.territory.length, designed && filter.category.length > 1].filter(Boolean).length;
  const set = (next: Partial<typeof filter>) => setFilter({ ...filter, offset: 0, ...next });
  const bar = signedIn && <div className="ec-bar"><Button variant="outline" onClick={() => show({ basket: true })}><ShoppingBasket size={18} aria-hidden="true" />{c.t("basket")}{count > 0 && ` (${formatNumber(count, locale)})`}</Button></div>;
  // On a phone the goods come first; what the shop would like to show follows them.
  const offers = <><Promoted onOpen={(item) => show({ item })} c={c} />{!filter.q && !filter.category.length && <WantedNow onOpen={(item) => show({ item })} c={c} />}{signedIn && <ForYou onOpen={(item) => show({ item })} c={c} />}</>;
  const asking = signedIn && <AskShop keep={keepAsk} categories={page?.categories ?? []} onSearch={(x) => { setFiner({ ...finer, max: x.maxPriceMinor ? String(x.maxPriceMinor / 100) : "" }); set({ q: x.q, category: x.category ?? [], available: x.available ?? false }); }} c={c} />;
  const sorting = <label>{t("sort")}<select value={filter.sort} onChange={(e) => set({ sort: e.target.value })}><option value="">{filter.q.trim() ? k("best") : t("newest")}</option><option value="popular">{k("popular")}</option><option value="price-asc">{t("priceLow")}</option><option value="price-desc">{t("priceHigh")}</option><option value="rating">{c.t("bestRated")}</option></select></label>, found = page && <p role="status" className="es-help">{formatNumber(page.total, locale)} {t("results")}</p>;
  if (showing.product) return <div className="es-store">{bar}<ProductCard key={showing.product} id={showing.product} onOpen={(item) => show({ item })} onBack={() => show({})} c={c} /></div>;
  if (showing.seller) return <div className="es-store">{bar}<SellerPage key={showing.seller} id={showing.seller} onBack={() => show({})} onOpen={(item) => show({ item })} c={c} /></div>;
  if (showing.item) return <div className="es-store">{bar}<ProductView key={showing.item} id={showing.item} signedIn={signedIn} place={place} onPlace={setPlace} onBack={() => show({})} onBasket={() => show({ basket: true })} onOpen={(item) => show({ item })} onSeller={(seller) => show({ seller })} c={c} /></div>;
  if (showing.basket && signedIn) return <div className="es-store"><PolicyGate to="order" c={c} /><BasketView place={place} onPlace={setPlace} onBack={() => show({})} base={base} onChanged={recount} c={c} /></div>;
  return <div className="es-store"><ServiceBanner c={c} /><Arrival signedIn={signedIn} c={c} />{!phone && offers}
    <div className="es-find">
      <div className="es-filters" role="search"><label className="es-search"><span>{t("search")}</span><span><Search size={18} aria-hidden="true" /><input type="search" list="engine-words" placeholder={t("search")} value={filter.q} maxLength={100} onChange={(e) => set({ q: e.target.value })} /><SpeakButton locale={locale} onWords={(q) => set({ q })} /></span></label><Suggestions id="engine-words" slug={slug} text={filter.q} c={c} />{bar}</div>
      {!phone && asking}
    </div>
    {(page?.categories.filter((x) => x.path.length === 1).length ?? 0) > 1 && <ul className="ek-kinds" aria-label={t("category")}>{page!.categories.filter((x) => x.path.length === 1).map((x) => { const on = pathKey(filter.category.slice(0, 1)) === pathKey(x.path); return <li key={pathKey(x.path)}><button type="button" aria-pressed={on} onClick={() => set({ category: on ? [] : x.path })}>{categoryName(page!.categories, x.path, locale, "")}</button></li>; })}</ul>}
    <div className="es-shelves"><details className="es-narrow" open={wide || undefined}><summary>{phone ? k("narrowSort") : k("narrow")}{narrowed > 0 && <span className="es-tag" data-state="active">{formatNumber(narrowed, locale)}</span>}{phone && found}</summary>
      <form className="es-filters" onSubmit={(e) => e.preventDefault()}>{phone && sorting}
        {(!designed || page?.categories.some((x) => x.path.length > 1)) && <CategorySelect categories={page?.categories ?? []} value={filter.category} onChange={(category) => set({ category })} label={t("category")} locale={locale} t={t} all />}
        <label className="es-check"><input type="checkbox" checked={filter.available} onChange={(e) => set({ available: e.target.checked })} />{c.t("onlyAvailable")}</label>
        <label className="es-check"><input type="checkbox" checked={filter.certified} onChange={(e) => set({ certified: e.target.checked })} />{wm("onlyChecked")}</label>
        <label>{c.t("minRating")}<select value={filter.minRating} onChange={(e) => set({ minRating: e.target.value })}><option value="">{c.t("anyRating")}</option>{[4, 3].map((n) => <option key={n} value={n}>{c.t("ratingUp", { n: formatNumber(n, locale) })}</option>)}</select></label>
        {signedIn && <TerritoryPicker value={filter.territory} onChange={(territory) => set({ territory })} book={saas.book} locale={locale} t={t} allowWorldwide label={t("deliverTo")} />}
      </form>
      <MoreFilters slug={slug} filter={asked} value={finer} onChange={(f) => { setFiner(f); setFilter({ ...filter, offset: 0 }); }} c={c} />
      {signedIn && <SavedSearches filter={asked} name={filter.q.trim()} onUse={(f) => { setFilter({ q: String(f.q ?? ""), category: (f.category as Path) ?? [], territory: (f.territory as Path) ?? [], sort: "", offset: 0, minRating: String(f.minRating ?? ""), available: f.available === "true", certified: f.certified === "true" }); setFiner({ ...nothingFiner, brand: String(f.brand ?? ""), seller: String(f.seller ?? ""), condition: String(f.condition ?? ""), fields: (f.fields as typeof finer.fields) ?? {}, min: f.minPriceMinor ? String(Number(f.minPriceMinor) / 100) : "", max: f.maxPriceMinor ? String(Number(f.maxPriceMinor) / 100) : "" }); }} c={c} />}
    </details>
    <div className="es-results">
    {picked.length > 1 && !comparing && <div className="ec-bar"><Button variant="primary" onClick={() => setComparing(true)}>{k("comparing", { n: formatNumber(picked.length, locale) })}</Button></div>}{comparing && picked.length > 0 && <Compare ids={picked} onClose={() => { setComparing(false); setPicked([]); }} onOpen={(item) => show({ item })} c={c} />}
    {error && <p role="alert">{error}</p>}
    {page && <><Corrected groups={page.corrected} c={c} />{!phone && <div className="es-count">{found}{sorting}</div>}
      {!page.listings.length ? <EmptyShelf narrowed={Object.keys(asked).length > 0} clear={() => { setFilter({ q: "", category: [], territory: [], sort: filter.sort, offset: 0, minRating: "", available: false, certified: false }); setFiner(nothingFiner); }} base={base} k={k} /> : <ul className="es-listings">{page.listings.map((x) => ({ ...x, title: cards.get(x.listingId)?.title ?? x.title, description: cards.get(x.listingId)?.description ?? x.description })).map((l) => <li key={l.listingId}><CardPicture card={cards.get(l.listingId)} title={l.title} />
        <small>{categoryName(page.categories, l.category, locale, "")}</small><h3>{l.title}</h3>{!phone && l.description && <p>{l.description}</p>}
        <strong className="es-price">{(l.options ?? 0) > 1 && <small>{c.t("from")} </small>}{formatMoney(prices.get(l.listingId)?.unitMinor ?? l.priceMinor, l.currency, locale)}{(prices.get(l.listingId)?.wasMinor ?? 0) > (prices.get(l.listingId)?.unitMinor ?? 0) && <s>{formatMoney(prices.get(l.listingId)!.wasMinor, l.currency, locale)}</s>}</strong><About minor={prices.get(l.listingId)?.unitMinor ?? l.priceMinor} currency={l.currency} also={also} c={c} /><PriceWhy price={prices.get(l.listingId)} c={c} /><Stars rating={l.rating ?? null} count={l.reviews} c={c} />
        <p className="es-help">{t("soldBy")} {l.seller}{l.verified && <span className="es-verified"><BadgeCheck size={15} aria-hidden="true" />{t("verified")}</span>}{cards.get(l.listingId)?.checked && <CheckedMark c={c} />}</p>
        {!l.available && <span className="es-tag">{t("outOfStock")}</span>}{l.productId && (l.offers ?? 0) > 1 && <Button onClick={() => show({ product: l.productId! })}>{k("offers", { n: formatNumber(l.offers ?? 0, locale) })}</Button>}
        {!phone && !page.off?.includes("compare") && <label className="es-check"><input type="checkbox" checked={picked.includes(l.listingId)} disabled={picked.length >= 4 && !picked.includes(l.listingId)} aria-label={`${k("compare")}: ${l.title}`} onChange={(e) => setPicked(e.target.checked ? [...picked, l.listingId] : picked.filter((x) => x !== l.listingId))} />{k("compare")}</label>}
        <a className="vu-button" data-variant="primary" href={`?item=${l.listingId}`} aria-label={`${c.t(l.bookable ? "book" : "view")}: ${l.title}`} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); recent.put({ id: l.listingId, title: l.title }, (x, y) => x.id === y.id); show({ item: l.listingId }); }}>{c.t(l.bookable ? "book" : "view")}</a>
        {l.available && !l.bookable && <Button className="es-buy" variant={mine[l.listingId] ? "outline" : "primary"} busy={putting === l.listingId} aria-label={`${k(mine[l.listingId] ? "inBasket" : "buy")}: ${l.title}`} onClick={() => buy(l)}>{k(mine[l.listingId] ? "inBasket" : "buy")}</Button>}
      </li>)}</ul>}
      {page.listings.length < page.total && <Button variant="outline" onClick={() => setFilter({ ...filter, offset: page.listings.length })}>{t("more")}</Button>}
</>}
    </div></div>
    {page && <div className="es-after">{phone && <>{offers}{asking}</>}
      {!page.off?.includes("sellers") && <FindSeller categories={page.categories} onSeller={(seller) => show({ seller })} c={c} />}<AlsoPicker also={also} c={c} /><Recent list={recent} onOpen={(item) => show({ item })} c={c} /><HelpPages c={c} />{!signedIn && <p className="er-notice">{t("signInToOrder")} <a href={signInHref()}>{t("signIn")}</a></p>}
      {signedIn && !page.off?.includes("now") && <NeedNow categories={page.categories} place={place} onPlace={setPlace} c={c} />}{signedIn && page.reverse && <PostNeed key={pathKey(area ?? [])} folded={designed} area={area} saas={saas} installationId={page.installationId} categories={page.categories} base={base} locale={locale} t={t} />}</div>}
  </div>;
}

function PostNeed({ folded = false, area, saas, installationId, categories, base, locale, t }: { saas: Saas; installationId: string; categories: Category[]; base: string; locale: Locale; t: SaasTranslate; area?: Path; folded?: boolean }) {
  const blank = { title: "", details: "", category: [] as Path, territory: area ?? ["in"] as Path, quantity: "1", budget: "", shareBudget: false, neededBy: "" };
  const [form, setForm] = useState(blank);
  const action = useAction(t);
  const keyFor = useRequestKey();
  const fields = useFields(saas, installationId, "request", form.category);
  const [answers, setAnswers] = useState<Answers>({}), [wrong, setWrong] = useState<string>();
  async function submit(event: FormEvent) {
    event.preventDefault();
    const budgetMinor = form.budget.trim() ? parseMoney(form.budget, "INR") : null;
    if (budgetMinor === undefined || budgetMinor === 0 || !/^[1-9]\d{0,6}$/.test(form.quantity)) { action.say({ kind: "error", text: t("eCheck") }); return; }
    const input = { title: form.title.trim(), details: form.details.trim(), category: form.category, territory: form.territory, quantity: Number(form.quantity), currency: "INR", shareBudget: form.shareBudget,
      ...(budgetMinor ? { budgetMinor } : {}), ...(form.neededBy ? { neededBy: form.neededBy } : {}) };
    const checked = checkAnswers(fields, Object.fromEntries(Object.entries(answers).filter(([k]) => fields.some((f) => f.key === k))));
    if (!checked.ok) { const f = fields.find((x) => x.key === checked.field); setWrong(checked.field); action.say({ kind: "error", text: translateForms(locale)("needed", { n: f ? say(f.label, locale) : checked.field }) }); return; }
    setWrong(undefined);
    if (await action.run(() => formRpc(saas, "post_request", { p_installation_id: installationId, p_input: input, p_answers: checked.answers, p_idempotency_key: keyFor({ input, answers: checked.answers }) }), "posted")) { setForm(blank); setAnswers({}); }
  }
  const form1 = <section className="es-panel es-need"><div>{!folded && <h2>{t("postNeed")}</h2>}<p>{t("needIntro")}</p><a href={`${base}/account`}>{t("myNeeds")}</a></div>
    <form className="es-form" noValidate={fields.length > 0} onSubmit={submit}>
      <label>{t("needTitle")}<input required maxLength={160} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
      <label>{t("details")}<textarea rows={3} maxLength={4000} value={form.details} onChange={(e) => setForm({ ...form, details: e.target.value })} /></label>
      <div className="es-pair"><CategorySelect categories={categories} value={form.category} onChange={(category) => setForm({ ...form, category })} label={t("category")} locale={locale} t={t} />
        <label>{t("quantity")}<input inputMode="numeric" required value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} /></label></div>
      <TerritoryPicker value={form.territory} onChange={(territory) => setForm({ ...form, territory })} book={saas.book} locale={locale} t={t} label={t("deliverTo")} />
      <div className="es-pair"><label>{t("budget")} (INR)<input inputMode="decimal" value={form.budget} onChange={(e) => setForm({ ...form, budget: e.target.value })} /></label>
        <label>{t("neededBy")}<input type="date" value={form.neededBy} onChange={(e) => setForm({ ...form, neededBy: e.target.value })} /></label></div>
      {form.budget.trim() && <label className="es-check"><input type="checkbox" checked={form.shareBudget} onChange={(e) => setForm({ ...form, shareBudget: e.target.checked })} />{t("shareBudget")}</label>}
      <FieldInputs fields={fields} answers={answers} onChange={setAnswers} locale={locale} wrong={wrong} />
      <Message value={action.message} /><Button type="submit" variant="primary" busy={action.busy} disabled={!form.category.length || !form.territory.length}>{t("post")}</Button></form></section>;
  // On a designed home page the form waits behind its heading.
  return folded ? <details className="es-panel ek-fold"><summary>{t("postNeed")}</summary>{form1}</details> : form1;
}

const orderState: Record<Order["status"], SaasKey> = { placed: "stPlaced", accepted: "stAccepted", fulfilled: "stFulfilled", completed: "stCompleted", cancelled: "stateCancelled" };
/** The names of the tabs in the sellers' and providers' areas, in their usual order. */
const sellerTabs = (kind: "product" | "service", c: Commerce) => { const l = c.locale; return [["work", c.t("tabWork")], ...(kind === "product" ? [["stock", translateStock(l)("tab")]] as const : []), kind === "product" ? ["delivery", c.t("tabDelivery")] as const : ["calendar", c.t("tabCalendar")] as const, ["coupons", c.t("tabCoupons")], ["reviews", c.t("tabReviews")], ["money", c.t("money")], ["customers", translateCustomers(l)("tab")], ["members", translateWays(l)("tab")], ...(kind === "product" ? [["resell", translateSupply(l)("tab")], ["grow", translateGrowth(l)("tab")]] as const : []), ["report", c.t("tabReport")], ...(kind === "product" ? [["counter", translateTeam(l)("counter")]] as const : []), ["team", translateTeam(l)("team")], ["connections", translatePolicy(l)("cTab")], ["data", translateData(l)("title")]] as const; };
const portalTabs = (c: Commerce) => ({ seller: sellerTabs("product", c), provider: sellerTabs("service", c) });
/** One order at a time, in a panel; closing it refreshes the list behind. */
function useOrderPanel(c: Commerce) {
  const [open, setOpen] = useState<string>();
  const [version, setVersion] = useState(0);
  return { version, changed: () => setVersion((n) => n + 1), open: setOpen, panel: open && <Modal title={c.ts("orders")} closeLabel={c.ts("close")} view={open} variant="drawer" onClose={() => { setOpen(undefined); setVersion((n) => n + 1); }}><OrderView orderId={open} onChanged={() => setVersion((n) => n + 1)} c={c} /></Modal> };
}
function Orders({ saas, installationId, side, locale, t, onOpen, version, openLabel }: { saas: Saas; installationId: string; side: Order["my"]; locale: Locale; t: SaasTranslate; onOpen?: (orderId: string) => void; version: number; openLabel: string }) {
  const orders = useLoaded(() => saas.client.orders(installationId), [saas, installationId, version]);
  const action = useAction(t);
  const steps = (o: Order): [Order["status"], SaasKey][] => [
    ...(o.my === "seller" && o.status === "placed" ? [["accepted", "doAccept"]] as [Order["status"], SaasKey][] : []), ...(o.my === "seller" && o.status === "accepted" ? [["fulfilled", "doFulfil"]] as [Order["status"], SaasKey][] : []),
    ...(o.my === "buyer" && o.status === "fulfilled" ? [["completed", "doComplete"]] as [Order["status"], SaasKey][] : []), ...(o.my !== "admin" && (o.status === "placed" || o.status === "accepted") ? [["cancelled", "doCancel"]] as [Order["status"], SaasKey][] : [])];
  const row = (o: Order) => <li key={o.orderId}><div><strong>{o.title}</strong><small>{formatNumber(o.quantity, locale)} · {formatMoney(o.amountMinor, o.currency, locale)} · {o.seller}</small></div>
      <span className="es-tag" data-state={o.status}>{t(orderState[o.status])}</span><div className="es-actions">{onOpen && <Button variant="outline" aria-label={`${openLabel}: ${o.title}`} onClick={() => onOpen(o.orderId)}>{openLabel}</Button>}{steps(o).map(([status, label]) => <Button key={status} variant={status === "cancelled" ? "quiet" : "primary"} busy={action.busy}
        onClick={() => void action.run(() => saas.client.updateOrder(o, status)).then(orders.reload)}>{t(label)}</Button>)}</div></li>;
  const mine = (o: Order) => steps(o).some(([status]) => status !== "cancelled"), over = (o: Order) => o.status === "completed" || o.status === "cancelled";
  // What waits for this person stands first, then what is under way; finished orders are folded away.
  return <section><h2>{t("orders")}</h2><Message value={action.message} /><Loaded value={orders} t={t}>{(all) => { const rows = side === "admin" ? all : all.filter((o) => o.my === side), now = rows.filter(mine), going = rows.filter((o) => !mine(o) && !over(o)), done = rows.filter((o) => !mine(o) && over(o));
    return rows.length ? <>{now.length > 0 && <><h3 className="es-now">{t("ordersNow").replace("{n}", formatNumber(now.length, locale))}</h3><ul className="es-rows">{now.map(row)}</ul></>}{going.length > 0 && <>{now.length > 0 && <h3>{t("ordersGoing")}</h3>}<ul className="es-rows">{going.map(row)}</ul></>}{!now.length && !going.length && <p>{t("ordersQuiet")}</p>}
      {done.length > 0 && <details className="ec-tool es-done" open={!now.length && !going.length && done.length < 4}><summary>{t("ordersDone")} ({formatNumber(done.length, locale)})</summary><ul className="es-rows">{done.map(row)}</ul></details>}</> : <p className="er-notice">{t("noOrders")}</p>; }}</Loaded></section>;
}

export function BuyerArea(props: AreaProps) {
  const saas = useSaas();
  return saas && <Buyer {...props} saas={saas} />;
}
function Buyer({ saas, installationId, slug, base, locale }: AreaProps & { saas: Saas }) {
  const shop = useLoaded(() => saas.client.browse(slug, {}), [saas, slug]);
  const c = useCommerce(saas, installationId, locale), t = c.ts, order = useOrderPanel(c), layout = useLayout("account", c);
  return <div className="es-area">{order.panel}<ServiceBanner c={c} /><PolicyGate to="order" c={c} /><MyWork version={order.version} onOrder={order.open} c={c} /><Arranged layout={layout} sections={[
    ["orders", <><Orders saas={saas} installationId={installationId} side="buyer" locale={locale} t={t} onOpen={order.open} version={order.version} openLabel={c.t("open")} /><Notices key={order.version} onOrder={order.open} c={c} /></>], ["saved", <SavedItems base={base} c={c} />], ["duties", <><MyDuties categories={shop.data?.categories ?? []} onOrder={order.open} version={order.version} c={c} /><TeamInvites base={base} c={c} /></>], ["packs", <MyPacks base={base} c={c} />], ["talks", <Talks side="buyer" c={c} />], ["rewards", <><RewardBox key={`rewards-${order.version}`} c={c} /><ChoiceBox c={c} /></>], ["group", <JoinGroup c={c} />], ["help", <><HelpBox c={c} /><IdeaBox c={c} /></>], ["addresses", <AddressBook c={c} />], ["plans", <MyPlans c={c} />], ["repeats", <MyRepeats key={`repeats-${order.version}`} version={order.version} onOrder={order.open} c={c} />],
    ["buying", <BuyingDesk slug={slug} version={order.version} onOrder={order.open} onChanged={order.changed} c={c} />], ["needs", <MyNeeds key={`needs-${order.version}`} c={c} saas={saas} installationId={installationId} slug={slug} locale={locale} t={t} />], ["messages", <MessageBox c={c} />], ["privacy", <><DataTool saas={saas} id={installationId} scope="buyer" locale={locale} /><PrivacyBox c={c} /></>]]} /></div>;
}
const needState = (status: string): SaasKey => status === "open" ? "stOpen" : status === "awarded" ? "stAwarded" : status === "cancelled" ? "stateCancelled" : "stExpired";
const quoteState: Record<string, SaasKey> = { submitted: "stSubmitted", accepted: "stAccepted", declined: "stDeclined", withdrawn: "stWithdrawn" };
function MyNeeds({ c, saas, installationId, slug, locale, t }: { c: Commerce; saas: Saas; installationId: string; slug: string; locale: Locale; t: SaasTranslate }) {
  const needs = useLoaded(async () => { const [rows, shop, counters] = await Promise.all([saas.client.requirements(installationId, "mine"), saas.client.browse(slug, {}), c.api.counters(installationId)]); return { rows, categories: shop.categories, counters }; }, [saas, installationId, slug]);
  const action = useAction(t), extras = useExtras(c);
  return <section><h2>{t("myNeeds")}</h2><Message value={action.message} /><Loaded value={needs} t={t}>{({ rows, categories, counters }) => rows.length ? <ul className="es-needs">{rows.map((r) => <li key={r.requirementId} className="es-panel">
    <header><h3>{r.title}</h3><span className="es-tag" data-state={r.status}>{t(needState(r.status))}</span></header>
    <p className="es-help">{categoryName(categories, r.category, locale, "")} · {formatNumber(r.quantity, locale)} · {t("openUntil").replace("{date}", formatDate(r.expiresAt, locale))}</p><AnswerList saas={saas} id={r.requirementId} locale={locale} /><ExtraLine x={extras.data?.[r.requirementId]} currency={r.currency} c={c} />{r.status === "open" && <RequestExtras need={r} x={extras.data?.[r.requirementId]} hasOffers={Boolean(r.quotations?.length)} reload={extras.reload} c={c} />}
    <RepeatRequest id={r.requirementId} title={r.title} c={c} /><h4>{t("quotations")}</h4>{r.quotations?.length ? <ul className="es-rows">{r.quotations.map((q) => <li key={q.quotationId}><div><strong>{formatMoney(q.priceMinor, r.currency, locale)}</strong>
      <small>{q.supplier}{q.verified ? ` · ${t("verified")}` : ""} · {formatNumber(q.leadDays, locale)} {t("days")}{q.note ? ` · ${q.note}` : ""}</small></div>
      {r.status === "open" ? <Button variant="primary" busy={action.busy} aria-label={`${t("choose")}: ${q.supplier}`} onClick={() => void action.run(() => saas.client.award(r.requirementId, q), "orderPlaced").then(needs.reload)}>{t("choose")}</Button>
        : <span className="es-tag" data-state={q.status}>{t(quoteState[q.status])}</span>}
      {r.status === "open" && <CounterForm q={q} currency={r.currency} asked={counters.find((x) => x.quotationId === q.quotationId)?.priceMinor} reload={needs.reload} c={c} />}<PriceHistory id={q.quotationId} name={q.supplier} currency={r.currency} c={c} /></li>)}</ul> : <p>{t("noQuotations")}</p>}
    {r.status === "open" && <Button busy={action.busy} onClick={() => void action.run(() => saas.client.cancelRequirement(r.requirementId)).then(needs.reload)}>{t("cancel")}</Button>}</li>)}</ul> : <p className="er-notice">{t("noNeeds")}</p>}</Loaded></section>;
}

function CounterForm({ q, currency, asked, reload, c }: { q: { quotationId: string; supplier: string; priceMinor: number; revision: number }; currency: string; asked?: number; reload: () => Promise<void>; c: Commerce }) {
  const [price, setPrice] = useState("");
  const [note, setNote] = useState("");
  const action = useRun(c.t);
  const amount = parseMoney(price, currency);
  if (asked !== undefined) return <p className="es-help">{c.t("youAsked", { m: formatMoney(asked, currency, c.locale) })}</p>;
  return <details className="ec-tool"><summary>{c.t("offerLess")}<span className="ec-sr">: {q.supplier}</span></summary><form className="es-form" onSubmit={(e) => { e.preventDefault(); if (amount) void action.run(async () => { await c.api.counter(q.quotationId, amount, note, q.revision); await reload(); }, "saved", (code) => { if (code.endsWith("_conflict")) void reload(); }); }}>
    <div className="es-pair"><label>{c.t("yourPrice")} ({currency})<input required inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></label><label>{c.t("note")}<input maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></label></div><Message value={action.message} /><Button type="submit" variant="outline" busy={action.busy} disabled={!amount}>{c.t("send")}</Button></form></details>;
}

// ---------------------------------------------------------------- sellers and providers

const listingState: Record<ManagedListing["status"], SaasKey> = { pending: "stPending", published: "stPublished", rejected: "stRejected", withdrawn: "stWithdrawn" };
export function SellerArea(props: AreaProps & { kind: "product" | "service" }) {
  const saas = useSaas();
  return saas && <Seller {...props} saas={saas} />;
}
/** Goods that buyers cannot see are never left unexplained: the reason, and what to do. */
function Unseen({ person, locale }: { person: Participant; locale: Locale }) {
  const say = translateTerms(locale), n = person.unseen ?? 0, all = person.goods ?? 0;
  return <section className="er-notice" role="status"><strong>{n > 0 && n < all ? say("unseenSome", { n: formatNumber(n, locale), all: formatNumber(all, locale) }) : say("unseen")}</strong> <span>{say(`s_${person.why!}`)}</span></section>;
}
function Seller({ saas, installationId, slug, base, kind, locale }: AreaProps & { kind: "product" | "service"; saas: Saas }) {
  const c = useCommerce(saas, installationId, locale), t = c.ts, order = useOrderPanel(c), layout = useLayout(kind === "product" ? "seller" : "provider", c);
  const [tab, setTab] = useState<"work" | "customers" | "stock" | "delivery" | "calendar" | "coupons" | "reviews" | "money" | "members" | "report" | "connections" | "data" | "grow" | "resell" | "counter" | "team">("work"), team = useTeam(c);
  const mine = useLoaded(async () => { const [rows, shop] = await Promise.all([saas.client.listings(installationId), saas.client.browse(slug, {})]); return { rows, categories: shop.categories, reverse: shop.reverse }; }, [saas, installationId, slug]), area = useArea(c);
  const agreement = useLoaded(async () => { const rows = await saas.client.participants(installationId); await saas.book.resolve(rows.flatMap((p) => p.rights.map((r) => r.territory))); return rows; }, [saas, installationId]);
  const offers = useLoaded(async () => { const rows = (await saas.client.offers(installationId)).filter((o) => o.mine); await saas.book.resolve(rows.flatMap((o) => (o.rights ?? []).map((r) => r.territory))); return rows; }, [saas, installationId]), [answered, setAnswered] = useState<boolean>();
  const [profile, setProfile] = useState({ name: "", about: "" });
  const [editing, setEditing] = useState<ManagedListing>();
  const [formKey, setFormKey] = useState(0);
  const action = useAction(t);
  const known = mine.data?.rows.find((l) => l.kind === kind)?.seller;
  // The form stands under the goods: choosing Edit brings it into view.
  const writing = useRef<HTMLElement>(null), toForm = () => requestAnimationFrame(() => { writing.current?.scrollIntoView({ block: "start" }); writing.current?.querySelector("h2")?.focus({ preventScroll: true }); });
  const tabs = sellerTabs(kind, c);
  return <div className="es-area">{order.panel}<ServiceBanner c={c} /><PolicyGate to="sell" c={c} />{agreement.data?.filter((p) => p.mine && p.why && (p.why !== "area" || p.unseen)).map((p) => <Unseen key={p.membershipId} person={p} locale={locale} />)}
    {answered !== undefined && <Message value={{ kind: "ok", text: translateOffer(locale)(answered ? "accepted" : "declined") }} />}{offers.data?.filter((o) => o.state === "open").map((o) => <OfferToMe key={o.offerId} offer={o} categories={mine.data?.categories ?? []} saas={saas} locale={locale} t={t} onAnswered={(yes) => { setAnswered(yes); void Promise.all([offers.reload(), agreement.reload(), mine.reload()]); }} />)}<MyWork version={order.version} onOrder={order.open} c={c} /><Tabs tabs={forDuties(arranged(tabs, layout), team.data)} value={tab} onChange={setTab} label={c.t("tools")}>
    {tab === "counter" && <CounterTool base={base} shop={team.data?.shop ?? ""} c={c} />}{tab === "team" && <TeamTool team={team} c={c} />}{tab === "grow" && <GrowTool c={c} />}{tab === "resell" && <ResellTool key={order.version} onOrder={order.open} onChanged={mine.reload} c={c} />}{tab === "stock" && <><StockTool key={order.version} onOrder={order.open} onChanged={mine.reload} c={c} /><StockAhead c={c} />{mine.data && <ManyTool rows={mine.data.rows} categories={mine.data.categories} onChanged={mine.reload} c={c} />}</>}{tab === "delivery" && <><><DeliveryTool c={c} /><ShippingTool onOrder={order.open} c={c} /></><TimesTool c={c} /><CodSetup c={c} /></>}{tab === "calendar" && <><ReadyTool area={area} onOrder={order.open} c={c} /><CalendarTool key={order.version} onOrder={order.open} c={c} /></>}{tab === "coupons" && <CouponTool operator={false} c={c} />}{tab === "reviews" && <ReviewTool operator={false} c={c} />}
    {tab === "money" && <><WhoPays me="seller" seller={((l) => l === undefined ? undefined : l ? { ...l.plan, priceMinor: l.agreedPriceMinor, trialDays: 0 } : null)(agreement.data && (agreement.data.find((p) => p.mine && p.licence)?.licence ?? null))} locale={locale} /><MoneyTool key={order.version} operator={false} c={c} /><StatementTool own c={c} /><MyAgreements saas={saas} installationId={installationId} only="participant" onChanged={() => void offers.reload()} locale={locale} /><OfferRecord offers={offers.data ?? []} categories={mine.data?.categories ?? []} saas={saas} locale={locale} t={t} /></>}{tab === "report" && <><ReportTool own categories={mine.data?.categories ?? []} c={c} /><FigureTool own categories={mine.data?.categories ?? []} c={c} /></>}{tab === "members" && <PlanTool scope="seller" c={c} />}{tab === "connections" && <ConnectTool scope="seller" c={c} />}{tab === "data" && <DataTool saas={saas} id={installationId} scope="seller" locale={locale} onImported={mine.reload} />}
    {tab === "customers" && <><MessageBox c={c} /><LeadTool own c={c} /><CustomerTool own c={c} /></>}{tab === "work" && <><Orders saas={saas} installationId={installationId} side="seller" locale={locale} t={t} onOpen={order.open} version={order.version} openLabel={c.t("open")} /><Notices key={order.version} onOrder={order.open} c={c} /><AdviceBox own c={c} /><Talks side="seller" c={c} /><MyPapers c={c} />
    <Loaded value={mine} t={t}>{({ rows, categories, reverse }) => <>
      <section><h2>{t("myListings")}</h2>{rows.filter((l) => l.kind === kind && l.mine !== false).length ? <ul className="es-rows">{rows.filter((l) => l.kind === kind && l.mine !== false).map((l) => <li key={l.listingId}><div><strong>{l.title}</strong>
        <small>{formatMoney(l.priceMinor, l.currency, locale)}{l.stock !== null && ` · ${t("stock")} ${formatNumber(l.stock, locale)}`}{l.reviewNote && ` · ${l.reviewNote}`}</small></div><span className="es-tag" data-state={l.status}>{t(listingState[l.status])}</span>
        <div className="es-actions"><Button variant="outline" onClick={() => { setEditing(l); toForm(); }}>{t("edit")}</Button>{(l.status === "pending" || l.status === "published") && <Button busy={action.busy} onClick={() => void action.run(() => saas.client.withdrawListing(l.listingId, l.revision)).then(mine.reload)}>{t("withdraw")}</Button>}</div>{(l.status === "pending" || l.status === "published") && <><ListingFiles listing={l} c={c} />{l.kind === "service" && <WaysTool listing={l} c={c} />}<PricingTool listing={l} c={c} /><ListingAnswers listing={l} onSaved={mine.reload} c={c} />{l.kind === "product" && <><LinkProduct listing={l} categories={categories} c={c} /><WaysToSell listing={l} onSaved={mine.reload} c={c} /><SupplyTool listing={l} c={c} /></>}<OfferEditor listing={l} onSaved={mine.reload} c={c} /></>}</li>)}</ul>
        : <p className="er-notice">{t("noListings")}</p>}</section>
      <section className="es-panel es-write" ref={writing}><h2 tabIndex={-1}>{editing ? t("edit") : t("addListing")}</h2><ListingForm key={`${editing?.listingId ?? "new"}-${editing?.revision ?? 0}-${formKey}-${installationId}-${kind}`} c={c} saas={saas} installationId={installationId} kind={kind} categories={categories} listing={editing} area={area} locale={locale} t={t}
        onSaved={async () => { setEditing(undefined); setFormKey((n) => n + 1); await mine.reload(); }} /><ImportListings kind={kind} categories={categories} onSaved={mine.reload} c={c} /></section>
      {kind === "product" && <MakerClaim c={c} />}<CopyGoods rows={rows} c={c} /><SupplierAgreements version={order.version} c={c} />{reverse && <OpenNeeds c={c} saas={saas} installationId={installationId} categories={categories} locale={locale} t={t} />}</>}</Loaded>
    <Loaded value={agreement} t={t}>{(rows) => { const own = rows.find((p) => p.mine && p.licence); return own?.licence ? <section className="es-panel"><h2>{t("myPlan")} <StateTag state={own.licence.state} t={t} /></h2>
      <p><strong>{own.licence.plan.name}</strong> · {formatMoney(own.licence.agreedPriceMinor, own.licence.plan.currency, locale)} · {t("listings")}: {own.licence.plan.limits.listings === null ? t("unlimited") : formatNumber(own.licence.plan.limits.listings ?? 0, locale)}{own.licence.periodEnd ? ` · ${t("until").replace("{date}", formatDate(own.licence.periodEnd, locale))}` : own.licence.plan.permanent ? ` · ${translateLength(locale)("noEnd")}` : ""}</p><p>{translateTerms(locale)("ownTerms", termsWords({ ...own.licence.plan, priceMinor: own.licence.agreedPriceMinor }, locale))}</p><CommissionBase plan={own.licence.plan} locale={locale} />
      <RightsList rights={own.rights} categories={mine.data?.categories ?? []} book={saas.book} locale={locale} t={t} /></section> : rows.some((p) => p.mine && p.earlier) ? <section className="es-panel"><h2>{t("myPlan")}</h2><p>{translateTerms(locale)("ownEarlier")}</p></section> : null; }}</Loaded>
    <section className="es-panel"><h2>{t("shopProfile")}</h2><form className="es-form" onSubmit={(e) => { e.preventDefault(); void action.run(() => saas.client.saveProfile(installationId, kind, profile.name || known || "", profile.about), "done"); }}>
      <label>{t("shopProfile")}<input required maxLength={120} value={profile.name} placeholder={known} onChange={(e) => setProfile({ ...profile, name: e.target.value })} /></label>
      <label>{t("about")}<textarea rows={2} maxLength={1000} value={profile.about} onChange={(e) => setProfile({ ...profile, about: e.target.value })} /></label><Message value={action.message} /><Button type="submit" variant="outline" busy={action.busy}>{t("save")}</Button></form></section>
    </>}</Tabs>
  </div>;
}

function ListingForm({ c, area, saas, installationId, kind, categories, listing, locale, t, onSaved }: { saas: Saas; installationId: string; kind: "product" | "service"; categories: Category[]; listing?: ManagedListing; locale: Locale; t: SaasTranslate; onSaved: () => Promise<void>; c: Commerce; area?: Path }) {
  const pictures = useNewPictures(c), rpc = useRpc(c), [others, setOthers] = useState<Words>();
  const [form, setForm] = useState({ title: listing?.title ?? "", description: listing?.description ?? "", category: listing?.category ?? [] as Path, territory: listing?.territory, currency: listing?.currency ?? "INR",
    price: listing ? moneyInput(listing.priceMinor, listing.currency) : "", stock: String(listing?.stock ?? "") });
  // The licensed area can arrive after typing starts. Only default an untouched territory.
  const territory = form.territory ?? area ?? ["in"];
  const action = useAction(t);
  async function submit(event: FormEvent) {
    event.preventDefault();
    const priceMinor = parseMoney(form.price, form.currency);
    if (priceMinor === undefined || (kind === "product" && !/^\d{1,9}$/.test(form.stock))) { action.say({ kind: "error", text: t("eCheck") }); return; }
    await action.run(async () => { const saved = await saas.client.saveListing(installationId, listing ?? null, { kind, title: form.title.trim(), description: form.description.trim(), category: form.category, territory, priceMinor, currency: form.currency, ...(kind === "product" ? { stock: Number(form.stock) } : {}) }); await pictures.send(saved.listingId, form.title.trim()).catch(() => undefined); if (others) await rpc("market_save_words", { p_listing_id: saved.listingId, p_words: others }).catch(() => undefined); await onSaved(); });
  }
  return <form className="es-form" onSubmit={submit}><label>{t("title")}<input required maxLength={160} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
    <label>{t("description")}<textarea rows={3} maxLength={4000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label><WriteHelp form={form} category={form.category.length ? categoryName(categories, form.category, "en", "") : ""} onTake={(w) => { const { en, ...rest } = w; if (en) setForm({ ...form, ...en }); setOthers(Object.keys(rest).length ? rest : undefined); }} c={c} />
    <div className="es-pair"><CategorySelect categories={categories} value={form.category} onChange={(category) => setForm({ ...form, category })} label={t("category")} locale={locale} t={t} />
      <label>{t("price")} ({form.currency})<input required inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></label>
      {kind === "product" && <label>{t("stock")}<input required inputMode="numeric" value={form.stock} onChange={(e) => setForm({ ...form, stock: e.target.value })} /></label>}</div>
    <TerritoryPicker value={territory} onChange={(next) => setForm((draft) => ({ ...draft, territory: next }))} book={saas.book} locale={locale} t={t} allowWorldwide label={t("offeredIn")} />{!listing && <NewPictures pictures={pictures} c={c} />}
    <Message value={action.message} /><Button type="submit" variant="primary" busy={action.busy} disabled={!form.category.length}>{t("submitListing")}</Button></form>;
}

function OpenNeeds({ c, saas, installationId, categories, locale, t }: { c: Commerce; saas: Saas; installationId: string; categories: Category[]; locale: Locale; t: SaasTranslate }) {
  const needs = useLoaded(async () => { const [rows, counters] = await Promise.all([saas.client.requirements(installationId, "supplier"), c.api.counters(installationId)]); await saas.book.resolve(rows.map((r) => r.territory)); return rows.map((r) => ({ ...r, counter: counters.find((x) => x.quotationId === r.myQuotation?.quotationId) })); }, [saas, installationId]);
  const action = useRun(c.t), extras = useExtras(c);
  return <section><h2>{t("openNeeds")}</h2><Message value={action.message} /><Loaded value={needs} t={t}>{(rows) => rows.length ? <ul className="es-needs">{rows.map((r) => <li key={`${r.requirementId}-${r.myQuotation?.revision ?? 0}`} className="es-panel"><header><h3>{r.title}</h3>
    <span className="es-tag" data-state={r.myQuotation?.status ?? r.status}>{t(r.myQuotation ? quoteState[r.myQuotation.status] : needState(r.status))}</span></header>{r.details && <p>{r.details}</p>}<AnswerList saas={saas} id={r.requirementId} locale={locale} /><ExtraLine x={extras.data?.[r.requirementId]} currency={r.currency} c={c} />
    <p className="es-help">{categoryName(categories, r.category, locale, "")} · {territoryName(r.territory, saas.book.names, locale, t("worldwide"))} · {t("quantity")} {formatNumber(r.quantity, locale)}{r.budgetMinor ? ` · ${t("budget")} ${formatMoney(r.budgetMinor, r.currency, locale)}` : ""} · {t("openUntil").replace("{date}", formatDate(r.expiresAt, locale))}</p>
    {r.status === "open" && r.counter && r.myQuotation && <div className="es-message" data-kind="ok"><p>{c.t("buyerAsks", { m: formatMoney(r.counter.priceMinor, r.currency, locale) })}{r.counter.note && `: ${r.counter.note}`}</p><Button variant="primary" busy={action.busy} onClick={() => void action.run(async () => { await c.api.acceptCounter(r.counter!.quotationId, r.myQuotation!.revision); await needs.reload(); }, "saved")}>{c.t("acceptPrice")}</Button></div>}
    {r.status === "open" && <QuoteForm saas={saas} need={r} t={t} onSent={async () => { await Promise.all([needs.reload(), extras.reload()]); }} />}{r.myQuotation && <PriceHistory id={r.myQuotation.quotationId} name={r.title} currency={r.currency} c={c} />}</li>)}</ul> : <p className="er-notice">{t("noNeeds")}</p>}</Loaded></section>;
}
function QuoteForm({ saas, need, t, onSent }: { saas: Saas; need: Requirement; t: SaasTranslate; onSent: () => Promise<void> }) {
  const mine = need.myQuotation;
  const [form, setForm] = useState({ price: mine ? moneyInput(mine.priceMinor, need.currency) : "", days: String(mine?.leadDays ?? ""), note: mine?.note ?? "" });
  const action = useAction(t);
  return <form className="es-form" onSubmit={(e) => { e.preventDefault(); const price = parseMoney(form.price, need.currency); if (price === undefined || !/^\d{1,3}$/.test(form.days)) { action.say({ kind: "error", text: t("eCheck") }); return; }
    void action.run(() => saas.client.quote(need.requirementId, price, Number(form.days), form.note.trim(), mine?.revision ?? null), "done").then((ok) => { if (ok) void onSent(); }); }}>
    <div className="es-pair"><label>{t("yourPrice")} ({need.currency})<input required inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} /></label><label>{t("leadDays")}<input required inputMode="numeric" value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} /></label></div>
    <label>{t("note")}<input maxLength={2000} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label><Message value={action.message} /><Button type="submit" variant="primary" busy={action.busy}>{t(mine ? "updateQuote" : "sendQuote")}</Button></form>;
}

function JoinPrivate({ saas, installationId, locale }: { saas: Saas; installationId: string; locale: Locale }) { return <SellPrivately c={useCommerce(saas, installationId, locale)} />; }
function JoinGate({ saas, installationId, locale }: { saas: Saas; installationId: string; locale: Locale }) { return <PolicyGate to="sell" c={useCommerce(saas, installationId, locale)} />; }
/** What the marketplace asks of everybody who applies, and the parts it switched off. */
function useApplicationFields(saas: Saas | null, inst: string) { const [fields, set] = useState<Field[]>([]); useEffect(() => { if (saas) void formRpc<Field[]>(saas, "fields", { p_installation_id: inst, p_entity: "application", p_category: [] }).then(set).catch(() => undefined); }, [saas, inst]); return fields; }
function useOff(saas: Saas | null, inst: string) { const [off, set] = useState<string[]>([]); useEffect(() => { if (saas) void formRpc<string[]>(saas, "parts", { p_installation_id: inst, p_off: null }).then(set).catch(() => undefined); }, [saas, inst]); return off; }
/** Shown when the database refuses the selling area: apply to join, or see where the application stands. */
export function JoinArea({ installationId, kind, locale }: AreaProps & { kind: "product" | "service" }) {
  const t = useMemo(() => translateSaas(locale), [locale]);
  const saas = useSaas();
  const mine = useLoaded(() => saas!.client.applications(installationId), [saas, installationId]);
  const [form, setForm] = useState({ name: "", about: "" }), [answers, setAnswers] = useState<Answers>({}), [wrong, setWrong] = useState<string>(), fields = useApplicationFields(saas, installationId), off = useOff(saas, installationId);
  // Whoever waits for an answer is let in as soon as it is there: looked at again on return and every twenty seconds.
  const status = mine.data?.find((r) => r.mine && r.kind === kind)?.status, waited = useRef(false); useEffect(() => { if (status === "pending") { waited.current = true; const again = setInterval(() => void mine.reload(), 20000); return () => clearInterval(again); } if (status === "approved" && waited.current) location.reload(); return undefined; }, [status, mine.reload]);
  const action = useAction(t);
  if (!saas) return null;
  if (kind === "service" && off.includes("services")) return <p className="er-notice">{explain({ code: "portal_not_offered" }, t)}</p>;
  return <>{kind === "product" && <JoinPrivate saas={saas} installationId={installationId} locale={locale} />}<section className="es-panel"><h2>{t(kind === "product" ? "sellHere" : "serveHere")}</h2><JoinGate saas={saas} installationId={installationId} locale={locale} /><Loaded value={mine} t={t}>{(rows) => { const last = rows.find((r) => r.mine && r.kind === kind);
    return last?.status === "pending" ? <p role="status">{t("applied")}</p> : <form className="es-form" noValidate={fields.length > 0} onSubmit={(e) => { e.preventDefault(); const r = checkAnswers(fields, answers); if (!r.ok) { const f = fields.find((x) => x.key === r.field); setWrong(r.field); action.say({ kind: "error", text: translateForms(locale)("needed", { n: f ? say(f.label, locale) : r.field }) }); return; } setWrong(undefined); void action.run(async () => { if (fields.length) await formRpc(saas, "apply_with", { p_installation_id: installationId, p_kind: kind, p_display_name: form.name.trim(), p_about: form.about.trim(), p_answers: r.answers }); else await saas.client.apply(installationId, kind, form.name.trim(), form.about.trim()); await mine.reload(); }); }}>
      {last?.status === "rejected" && <p role="alert">{t("applyRefused")} {last.note}</p>}<p>{t("applyIntro")}</p>
      <label>{t("shopProfile")}<input required maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label><label>{t("about")}<textarea rows={3} maxLength={1000} value={form.about} onChange={(e) => setForm({ ...form, about: e.target.value })} /></label><FieldInputs fields={fields} answers={answers} onChange={setAnswers} locale={locale} wrong={wrong} />
      <Message value={action.message} /><Button type="submit" variant="primary" busy={action.busy}>{t("apply")}</Button></form>; }}</Loaded></section></>;
}

// ---------------------------------------------------------------- marketplace owner

export function MarketplaceAdmin(props: AreaProps & { industry?: string }) {
  const saas = useSaas();
  return saas && <Owner {...props} saas={saas} />;
}
function Owner({ saas, installationId, slug, base, locale, industry }: AreaProps & { saas: Saas; industry?: string }) {
  const c = useCommerce(saas, installationId, locale), t = c.ts, order = useOrderPanel(c), layout = useLayout("admin", c);
  const [tab, setTab] = useState<"work" | "help" | "cases" | "coupons" | "reviews" | "money" | "report" | "automation" | "products" | "forms" | "pages" | "records" | "policies" | "connections" | "data" | "places" | "helpers" | "growth" | "sellers" | "customers">("work"), area = useArea(c);
  const cases = useLoad(() => c.api.disputes(installationId), [c, order.version]);
  const licence = useLoaded(async () => {
    const value: MarketplaceLicence = await saas.client.licence(installationId);
    await saas.book.resolve(value.rights.map((r) => r.territory));
    const categories = await saas.client.browse(slug, {}).then((b) => b.categories).catch(() => [] as Category[]);
    return { value, categories };
  }, [saas, installationId, slug]);
  const listings = useLoaded(() => saas.client.listings(installationId), [saas, installationId]);
  const needs = useLoaded(() => saas.client.requirements(installationId, "admin"), [saas, installationId]);
  const applicants = useLoaded(() => saas.client.applications(installationId), [saas, installationId]);
  const [note, setNote] = useState("");
  const action = useAction(t);
  const review = (l: ManagedListing, publish: boolean) => { if (!publish && !note.trim()) { action.say({ kind: "error", text: t("eReason") }); return; } void action.run(() => saas.client.reviewListing(l.listingId, l.revision, publish, note.trim()), "done").then(() => { setNote(""); void listings.reload(); }); };
  const waiting = cases.data?.length ?? 0;
  const tabs = [["work", c.t("tabWork")], ["help", translateHelp(locale)("tab")], ["cases", `${c.t("tabDisputes")}${waiting ? ` (${formatNumber(waiting, locale)})` : ""}`], ["coupons", c.t("tabCoupons")], ["reviews", c.t("tabReviews")], ["money", c.t("money")], ["customers", translateCustomers(locale)("tab")], ["report", c.t("tabReport")], ["sellers", translateTrust(locale)("tab")], ["growth", translateGrowth(locale)("tab")], ["places", translatePlaces(locale)("tab")], ["helpers", translatePlaces(locale)("helpers")], ["automation", translateAutomation(locale)("tab")], ["products", translateCatalogue(locale)("tab")], ["forms", translateForms(locale)("tab")], ["records", translatePages(locale)("tabRecords")], ["pages", translatePages(locale)("tab")], ["policies", translatePolicy(locale)("tab")], ["connections", translatePolicy(locale)("cTab")], ["data", translateData(locale)("title")]] as const;
  return <div className="es-area">{order.panel}<ServiceBanner c={c} /><Notices key={order.version} onOrder={order.open} c={c} /><MyWork version={order.version} onOrder={order.open} c={c} /><Tabs tabs={arranged(tabs, layout)} value={tab} onChange={setTab} label={c.t("tools")}>
    <Suspense fallback={<p role="status">{c.ts("loading")}</p>}>{tab === "growth" && <><GrowthDesk c={c} /><SourceTool base={base} c={c} /><BasketTool c={c} /></>}{tab === "sellers" && <SellerTool c={c} />}{tab === "help" && <><HelpDesk c={c} /><IdeaBox desk c={c} /><ArticleTool c={c} /><NoteTool level="marketplace" id={installationId} c={c} /><DeskBox level="business" desk={false} c={c} /></>}{tab === "pages" && <><DesignPicker industry={industry} base={base} c={c} /><LookTool slug={slug} c={c} /><PartsTool c={c} /><LayoutTool areas={{ admin: tabs, ...portalTabs(c) }} c={c} /></>}{tab === "pages" && <PageTool slug={slug} base={base} categories={licence.data?.categories ?? []} c={c} />}{tab === "records" && <CollectionTool c={c} />}</Suspense>{tab === "cases" && <><CasesTool onOrder={order.open} version={order.version} c={c} /><CaseRules key={order.version} onOrder={order.open} c={c} /></>}{tab === "places" && <><PlaceRules categories={licence.data?.categories ?? []} start={area} c={c} /><RateTool c={c} /></>}{tab === "helpers" && <StaffTool c={c} />}{tab === "coupons" && <><CouponTool operator c={c} /><GroupTool categories={licence.data?.categories ?? []} c={c} /></>}{tab === "reviews" && <><ReviewChecks onChanged={order.changed} c={c} /><ReviewTool key={order.version} operator c={c} /></>}{tab === "money" && <>{licence.data && <WhoPays me="market" provider={licence.data.value.provider} licence={{ ...licence.data.value.licence.plan, priceMinor: licence.data.value.licence.agreedPriceMinor, trialDays: 0 }} locale={locale} />}<MoneyTool operator c={c} /><StatementTool own={false} c={c} /><PaymentSetup c={c} /><PlanTool scope="marketplace" c={c} /><MyAgreements saas={saas} installationId={installationId} only="marketplace" onChanged={() => void licence.reload()} locale={locale} />{licence.data?.value.features.includes("participant-plans") && <section className="es-panel"><h2>{translateBilling(locale)("tab")}</h2><BillingDesk saas={saas} issuer="marketplace" id={installationId} plans={licence.data.value.plans} locale={locale} /></section>}</>}{tab === "automation" && <AutomationTool c={c} />}{tab === "products" && <><ProductTool categories={licence.data?.categories ?? []} c={c} /><DropSetting c={c} /></>}{tab === "forms" && <FormTool categories={licence.data?.categories ?? []} c={c} />}{tab === "policies" && <><RuleTool c={c} /><PolicyTool c={c} /></>}{tab === "connections" && <><MessageTool c={c} /><HelperTool c={c} /><ConnectTool scope="marketplace" c={c} /></>}{tab === "data" && <DataTool saas={saas} id={installationId} scope="marketplace" locale={locale} />}{tab === "report" && <><ReportTool own={false} categories={licence.data?.categories ?? []} c={c} /><FigureTool own={false} categories={licence.data?.categories ?? []} c={c} /><HealthTool c={c} /></>}
    {tab === "customers" && <><LeadTool own={false} c={c} /><CustomerTool own={false} c={c} /></>}{tab === "work" && <><AdviceBox own={false} c={c} />
    <Message value={action.message} />
    <label className="es-note">{t("reason")}<input maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} /></label>
    <section><h2>{t("applicants")}</h2><Loaded value={applicants} t={t}>{(rows) => { const waiting = rows.filter((a) => a.status === "pending"); return waiting.length ? <ul className="es-rows">{waiting.map((a) => <li key={a.applicationId}><div><strong>{a.name}</strong><small>{t(a.kind === "product" ? "sellers" : "providers")}{a.about && ` · ${a.about}`}</small><AnswerList saas={saas} id={a.applicationId} locale={locale} /></div>
      <div className="es-actions">{([true, false] as const).map((yes) => <Button key={String(yes)} variant={yes ? "primary" : "outline"} busy={action.busy} aria-label={`${t(yes ? "approve" : "reject")}: ${a.name}`} onClick={() => { if (!yes && !note.trim()) { action.say({ kind: "error", text: t("eReason") }); return; }
        void action.run(() => saas.client.reviewApplication(a.applicationId, yes, note.trim()), "done").then(() => { void applicants.reload(); void licence.reload(); }); }}>{t(yes ? "approve" : "reject")}</Button>)}</div></li>)}</ul> : <p className="er-notice">{t("nothingWaiting")}</p>; }}</Loaded></section>
    <WordFlags c={c} /><WaitingFiles c={c} /><MakerClaims c={c} />
    <section><h2>{t("approvals")}</h2><Loaded value={listings} t={t}>{(rows) => { const waiting = rows.filter((l) => l.status === "pending"); return waiting.length ? <ul className="es-rows">{waiting.map((l) => <li key={l.listingId}><div><strong>{l.title}</strong><small>{formatMoney(l.priceMinor, l.currency, locale)} · {l.seller}{l.verified ? ` · ${t("verified")}` : ""}</small>{l.description && <small>{l.description}</small>}<AnswerList key={l.revision} saas={saas} id={l.listingId} locale={locale} /></div>
        <div className="es-actions"><Button variant="primary" busy={action.busy} aria-label={`${t("approve")}: ${l.title}`} onClick={() => review(l, true)}>{t("approve")}</Button><Button variant="outline" busy={action.busy} aria-label={`${t("reject")}: ${l.title}`} onClick={() => review(l, false)}>{t("reject")}</Button>
          {!l.verified && <Button busy={action.busy} onClick={() => note.trim() ? void action.run(() => saas.client.verifyParticipant(installationId, l.membershipId, true, note.trim()), "done").then(listings.reload) : action.say({ kind: "error", text: t("eReason") })}>{t("verify")}</Button>}</div></li>)}</ul> : <p className="er-notice">{t("nothingWaiting")}</p>; }}</Loaded></section>
    <Loaded value={licence} t={t}>{({ value, categories }) => <section className="es-panel"><h2>{t("myLicence")} <StateTag state={value.licence.state} t={t} /></h2>{!value.live && <p role="alert" className="es-message" data-kind="error">{t("ePaused")}</p>}
      <p>{t("providedBy")} <strong>{value.provider}</strong> · {value.licence.plan.name}{value.licence.periodEnd && ` · ${t("until").replace("{date}", formatDate(value.licence.periodEnd, locale))}`}</p>
      <h3>{t("yourRights")}</h3><RightsList rights={value.rights} categories={categories} book={saas.book} locale={locale} t={t} />
      <dl className="es-usage">{(["admins", "sellers", "providers", "listings"] as const).map((k) => <div key={k}><dt>{t(k)}</dt><dd>{formatNumber(value.usage[k], locale)} <small>{t("of")} {value.licence.plan.limits[k] === null ? t("unlimited") : formatNumber(value.licence.plan.limits[k] ?? 0, locale)}</small></dd></div>)}</dl></section>}</Loaded>
    <DesignPicker industry={industry} base={base} onlyEmpty c={c} />
    <Loaded value={licence} t={t}>{({ value, categories }) => <ParticipantPlans saas={saas} installationId={installationId} market={value} categories={categories} reload={licence.reload} locale={locale} t={t} />}</Loaded>
    <Orders saas={saas} installationId={installationId} side="admin" locale={locale} t={t} onOpen={order.open} version={order.version} openLabel={c.t("open")} />
    <section><h2>{t("buyerNeeds")}</h2><Loaded value={needs} t={t}>{(rows) => rows.length ? <ul className="es-rows">{rows.map((r) => <li key={r.requirementId}><div><strong>{r.title}</strong><small>{t("quotations")}: {formatNumber(r.quotationCount ?? 0, locale)}</small></div><span className="es-tag">{t(needState(r.status))}</span></li>)}</ul> : <p className="er-notice">{t("noNeeds")}</p>}</Loaded></section>
    </>}</Tabs>
  </div>;
}

// The marketplace owner's own plans for sellers and providers, inside the rights they were licensed.
function ParticipantPlans({ saas, installationId, market, categories, reload, locale, t }: { saas: Saas; installationId: string; market: MarketplaceLicence; categories: Category[]; reload: () => Promise<void>; locale: Locale; t: SaasTranslate }) {
  // Everybody who sells here, with their goods; read again when a seller joins or leaves.
  const load = useCallback(async () => { const [rows, goods, offers] = await Promise.all([saas.client.participants(installationId), saas.client.listings(installationId), saas.client.offers(installationId)]); await saas.book.resolve([...[...rows, ...offers].flatMap((p) => (p.rights ?? []).map((r) => r.territory)), ...goods.map((l) => l.territory)]); return { rows, goods, offers }; }, [saas, installationId]);
  const people = useLoaded(load, [load, market.usage.sellers, market.usage.providers]), say = translateTerms(locale), to = translateOffer(locale);
  const [asking, setAsking] = useState<{ input: PlanInput; rows: Participant[]; goods: ManagedListing[] }>();
  const [form, setForm] = useState<PlanForm>({ ...blankPlan, listings: "50" });
  const [wrong, setWrong] = useState<keyof PlanForm>();
  const [giving, setGiving] = useState<string>();
  const action = useAction(t);
  if (!market.features.includes("participant-plans")) return null;
  const field = (key: "name" | "price" | "listings" | "graceDays" | "commission", label: SaasKey) => <label>{t(label)}<input value={form[key]} inputMode={key === "name" ? undefined : "decimal"} aria-invalid={wrong === key || undefined} onChange={(e) => setForm({ ...form, [key]: e.target.value })} /></label>;
  async function publish(event: FormEvent) {
    event.preventDefault();
    const plan = planInput(form);
    setWrong(plan.ok ? undefined : plan.field);
    if (!plan.ok) { action.say({ kind: "error", text: t("eCheck") }); return; }
    const { key, name, priceMinor, currency, interval, permanent, validDays, graceDays, commissionBps, limits } = plan.input;
    const input: PlanInput = { key, name, priceMinor, currency, interval, ...(permanent ? { permanent } : {}), ...(validDays ? { validDays } : {}), graceDays, commissionBps, limits: { listings: limits.listings } };
    // Whoever sells here is shown first, as it is at this moment. With nobody selling there is nothing to decide.
    let now: { rows: Participant[]; goods: ManagedListing[] } | undefined;
    if (await action.run(async () => { now = await load(); }) && now) { if (now.rows.length) setAsking({ input, ...now }); else await publishNow(input); }
  }
  async function publishNow(input: PlanInput) {
    const ok = await action.run(() => saas.client.createPlan({ type: "marketplace", id: installationId }, input), "done"); setAsking(undefined);
    if (ok) { setForm({ ...blankPlan, listings: "50" }); await Promise.all([reload(), people.reload()]); }
  }
  const sent = (p: Participant) => action.say({ kind: "ok", text: to("o_sent", { n: p.name }) });
  // A plan that has run out is offered again: the seller decides.
  const change = (p: Participant, what: "renew" | "cancel") => { let offered = false; void action.run(async () => { offered = Boolean((await saas.client.change(p.licence!, what, what === "cancel" ? { reason: "Ended by the marketplace owner" } : {})).offer); }, "done").then(async (ok) => { await people.reload(); if (ok && offered) sent(p); }); };
  return <section><h2>{t("participantPlans")}</h2><p>{say("help")}</p>
    {asking && <PublishCheck asking={asking} busy={action.busy} onYes={() => void publishNow(asking.input)} onBack={() => setAsking(undefined)} closeLabel={t("close")} locale={locale} />}
    {market.plans.length > 0 && <ul className="es-rows">{market.plans.map((p) => <li key={p.planId}><div><strong>{p.name}</strong><small>{planPrice(p, locale)} · {t("listings")}: {p.limits.listings === null ? t("unlimited") : formatNumber(p.limits.listings ?? 0, locale)}</small></div><Button variant="outline" busy={action.busy} aria-label={`${t("stopSelling")}: ${p.name}`} onClick={() => void action.run(() => saas.client.retirePlan(p.planId), "done").then(() => Promise.all([reload(), people.reload()]))}>{t("stopSelling")}</Button></li>)}</ul>}
    <form className="es-form es-panel" onSubmit={publish}><h3>{t("newPlan")}</h3>{field("name", "planName")}<LengthField value={form.interval} days={form.days} wrong={wrong === "days"} locale={locale} onChange={(next) => setForm({ ...form, ...next })} /><div className="es-pair">{form.interval !== "forever" && field("price", "price")}
      {field("listings", "listings")}{form.interval !== "forever" && field("graceDays", "graceDays")}{field("commission", "commission")}</div>
      <p className="es-help">{t("blankUnlimited")}</p><Message value={action.message} /><Button type="submit" variant="outline" busy={action.busy}>{t("publishPlan")}</Button></form>
    <h3>{t("participants")}</h3><Loaded value={people} t={t}>{({ rows, goods, offers }) => rows.length ? <><ul className="es-rows">{rows.map((p) => <li key={p.membershipId}><div><strong>{p.name}</strong><small>{p.licence ? `${p.licence.plan.name}${p.licence.periodEnd ? ` · ${t("until").replace("{date}", formatDate(p.licence.periodEnd, locale))}` : p.licence.plan.permanent ? ` · ${translateLength(locale)("noEnd")}` : ""}` : ownerLine(p, locale) ?? t("noPlan")}</small>{p.licence && p.why && <small>{ownerLine(p, locale)}</small>}<OfferLine offer={p.offer} locale={locale} />
        {p.licence && <RightsList rights={p.rights} categories={categories} book={saas.book} locale={locale} t={t} />}</div>{p.licence && <StateTag state={p.licence.state} t={t} />}
        <div className="es-actions">{p.licence ? <>{renews(p.licence.plan) && <Button variant="outline" busy={action.busy} aria-label={`${t("renew")}: ${p.name}`} onClick={() => change(p, "renew")}>{t("renew")}</Button>}<Button busy={action.busy} aria-label={`${t("endLicence")}: ${p.name}`} onClick={() => change(p, "cancel")}>{t("endLicence")}</Button></> : null}
          {p.offer?.state === "open" ? <Button variant="outline" busy={action.busy} aria-label={`${to("o_withdraw")}: ${p.name}`} onClick={() => void action.run(() => saas.client.withdrawOffer(p.offer!.offerId), "done").then(people.reload)}>{to("o_withdraw")}</Button>
            : market.plans.length > 0 && giving !== p.membershipId && (([label]) => <Button variant="outline" aria-label={`${label}: ${p.name}`} onClick={() => setGiving(p.membershipId)}>{label}</Button>)([to(p.licence ? "o_change" : p.offer && p.offer.state !== "withdrawn" && p.offer.state !== "accepted" ? "o_again" : "o_offer")])}</div>
        {giving === p.membershipId && p.offer?.state !== "open" && <GivePlan person={p} goods={goods} market={market} categories={categories} saas={saas} locale={locale} t={t} busy={action.busy}
          onGive={(input) => void action.run(() => saas.client.offerPlan(installationId, p.membershipId, input)).then(async (ok) => { if (ok) { setGiving(undefined); await people.reload(); sent(p); } })} />}</li>)}</ul><OfferRecord offers={offers} owner categories={categories} saas={saas} locale={locale} t={t} /></>
      : <p className="er-notice">{t("noParticipants")}</p>}</Loaded></section>;
}
/** The terms of the plan and what publishing means for every seller here, before anything happens. */
function PublishCheck({ asking, busy, onYes, onBack, closeLabel, locale }: { asking: { input: PlanInput; rows: Participant[]; goods: ManagedListing[] }; busy: boolean; onYes: () => void; onBack: () => void; closeLabel: string; locale: Locale }) {
  const say = translateTerms(locale);
  return <Modal title={say("check")} closeLabel={closeLabel} view="publish" onClose={onBack}><div className="es-before">
    <p><strong>{say("terms", termsWords(asking.input, locale))}</strong></p><CommissionBase plan={asking.input} locale={locale} />
    <p>{say("nobody")}</p><h3>{say("who")}</h3>
    <ul className="es-rows">{asking.rows.map((p) => <li key={p.membershipId}><div><strong>{p.name}</strong><small>{p.licence ? say("agreed", termsWords({ ...p.licence.plan, priceMinor: p.licence.agreedPriceMinor }, locale)) : p.why ? ownerLine(p, locale) : say("stays")}</small><small>{goodsOf(asking.goods, p.membershipId, locale)}</small></div></li>)}</ul>
    <p>{say("later")}</p><div className="es-actions"><Button variant="primary" busy={busy} onClick={onYes}>{say("yes")}</Button><Button disabled={busy} onClick={onBack}>{say("back")}</Button></div></div></Modal>;
}
function CommissionBase({ plan, locale }: { plan: Terms; locale: Locale }) {
  const say = translateTerms(locale), part = plan.commissionBps ?? 0;
  return part > 0 ? <p className="es-help">{say("base")} {say("example", { goods: formatMoney(100000, plan.currency, locale), part: formatMoney(part * 10, plan.currency, locale) })}</p> : null;
}
function GivePlan({ person, goods, market, categories, saas, busy, onGive, locale, t }: { person: Participant; goods: ManagedListing[]; market: MarketplaceLicence; categories: Category[]; saas: Saas; busy: boolean; onGive: (input: { planId: string; rights: Right[]; start: "active" | "trial"; note: string; days: number }) => void; locale: Locale; t: SaasTranslate }) {
  const [planId, setPlanId] = useState(market.plans[0].planId), say = translateTerms(locale), to = translateOffer(locale), [more, setMore] = useState({ note: "", days: "14", trial: false }), plan = market.plans.find((p) => p.planId === planId) ?? market.plans[0];
  // It starts with the agreed rights, else with where and what this seller sells today, not with everything the marketplace holds.
  const [rights, setRights] = useState<RightsValue>(() => (person.licence && splitRights(person.rights)) || startingRights(goods, person.membershipId, market.rights));
  const chosen = combineRights(rights.territories, rights.categories, false);
  return <div className="es-form es-give"><label>{t("plan")}<select value={planId} onChange={(e) => setPlanId(e.target.value)}>{market.plans.map((p) => <option key={p.planId} value={p.planId}>{p.name}</option>)}</select></label>
    <p>{say("give", { name: person.name, ...termsWords(plan, locale) })}</p><CommissionBase plan={plan} locale={locale} />{!person.licence && rightsToday(goods, person.membershipId) && <p className="es-help">{say("prefilled")}</p>}
    <RightsEditor value={rights} onChange={setRights} book={saas.book} categories={categories} exclusiveAllowed={false} locale={locale} t={t} />
    <label>{to("o_note")}<textarea rows={2} maxLength={500} value={more.note} onChange={(e) => setMore({ ...more, note: e.target.value })} /></label>
    <div className="es-pair"><label>{to("o_days")}<input type="number" min={1} max={90} value={more.days} onChange={(e) => setMore({ ...more, days: e.target.value })} /></label>{!person.licence && plan.trialDays > 0 && <label>{to("o_start")}<select value={String(more.trial)} onChange={(e) => setMore({ ...more, trial: e.target.value === "true" })}><option value="false">{to("o_now")}</option><option value="true">{to("o_trial", { n: formatNumber(plan.trialDays, locale) })}</option></select></label>}</div>
    <Button variant="primary" busy={busy} disabled={!chosen.length || !(Number(more.days) >= 1 && Number(more.days) <= 90)} onClick={() => onGive({ planId: plan.planId, rights: chosen, start: more.trial && !person.licence && plan.trialDays > 0 ? "trial" : "active", note: more.note.trim(), days: Number(more.days) })}>{to("o_send")}</Button></div>;
}
