import {
  ArrowDown, CalendarDays, BriefcaseBusiness, GraduationCap, HandHeart, Layers3, Leaf, Search,
  ShieldCheck, ShoppingBag, Sprout, Utensils, Wrench, Lamp, type LucideIcon
} from "lucide-react";
import { useId, useState, type CSSProperties } from "react";
import type { ManufacturedApplication } from "../manufacturing";
import { hasOwn } from "../validation";

const icons: Record<string, LucideIcon> = {
  leaf: Leaf, education: GraduationCap, lamp: Lamp, catering: Utensils, care: HandHeart, repair: Wrench,
  farm: Sprout, event: CalendarDays, artisan: ShoppingBag, consulting: BriefcaseBusiness, application: Layers3
};
export function IndustryIcon({ icon, size = 24 }: { icon: string; size?: number }) {
  const Icon = hasOwn(icons, icon) ? icons[icon] : icons.application;
  return <Icon size={size} strokeWidth={1.65} aria-hidden="true" />;
}

function exportConfiguration(application: ManufacturedApplication) {
  const blob = new Blob([JSON.stringify(application, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${application.identity.key}-v${application.configurationVersion}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1_000);
}

export function ApplicationPreview({ application, persisted = false }: { application: ManufacturedApplication; persisted?: boolean }) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [portal, setPortal] = useState("customer");
  const catalogue = useId();
  const activePortal = application.portals.find(({ key }) => key === portal);
  const match = search.trim().toLowerCase();
  const listings = application.categories.flatMap((group) => group.examples.map((title, index) => ({
    key: `${group.key}-${index}`, title, group
  }))).filter(({ title, group }) =>
    (!category || group.key === category) && [title, group.name, group.subcategory].some((value) => value.toLowerCase().includes(match)));
  const { branding, identity } = application;
  const theme = { "--manufacturing-brand": branding.accent } as CSSProperties;

  return <article className="manufacturing-preview" style={theme} data-layout={branding.layout} aria-label={`${identity.name} preview`}>
    <header className="manufacturing-app-header">
      <b><IndustryIcon icon={branding.icon} size={19} />{identity.name}</b>
      <span>{persisted ? "PERSISTENT APPLICATION" : application.readiness}</span>
    </header>
    <div className="manufacturing-app-hero">
      <div>
        <p>{identity.industry}</p>
        <h2>{identity.name}</h2>
        <p>{identity.description}</p>
        <a href={`#${catalogue}`} onClick={() => setPortal("customer")}>Browse sample catalogue <ArrowDown size={17} aria-hidden="true" /></a>
      </div>
      {application.media[0]
        ? <img src={application.media[0].src} alt={application.media[0].alt} />
        : <span className="manufacturing-app-art"><IndustryIcon icon={branding.icon} size={86} /></span>}
    </div>
    <div className="manufacturing-app-body" id={catalogue}>
      <div className="manufacturing-portal-bar">
        <label>Portal preview <select aria-label="Portal preview" value={portal} onChange={(event) => setPortal(event.target.value)}>
          {application.portals.map(({ key, label }) => <option value={key} key={key}>{label}</option>)}
        </select></label>
        <button type="button" className="manufacturing-secondary" onClick={() => exportConfiguration(application)}>Download configuration</button>
      </div>
      {portal === "customer" ? <section aria-label="Catalogue">
        <div className="manufacturing-catalogue-controls">
          <h3>{application.catalogueTitle}</h3>
          <label><Search size={16} aria-hidden="true" /><input type="search" aria-label="Search listings" placeholder="Search listings" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
          <label>Category <select aria-label="Category" value={category} onChange={(event) => setCategory(event.target.value)}>
            <option value="">All categories</option>
            {application.categories.map(({ key, name }) => <option key={key} value={key}>{name}</option>)}
          </select></label>
        </div>
        {listings.length > 0 ? <ul className="manufacturing-listings">
          {listings.map(({ key, title, group }) => <li key={key}>
            <span className="manufacturing-listing-icon"><IndustryIcon icon={branding.icon} size={21} /></span>
            <div><small>{group.name} / {group.subcategory}</small><strong>{title}</strong></div>
          </li>)}
        </ul> : <p role="status">No sample listings match these filters.</p>}
      </section> : <section className="manufacturing-portal-preview">
        <ShieldCheck size={23} aria-hidden="true" />
        <div><h3>{activePortal?.label}</h3><p>{activePortal?.purpose}. This portal is planned for a future release.</p></div>
      </section>}
      <p className="manufacturing-release-note">Configuration v{application.configurationVersion} · Sample listings · {application.workflows[1].label} disabled</p>
    </div>
  </article>;
}
