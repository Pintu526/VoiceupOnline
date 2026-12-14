import { hasOwn } from "../validation.ts";
import { ArrowDown, BookOpen, Boxes, BriefcaseBusiness, GraduationCap, LampDesk, Leaf, Package, Sprout, UsersRound, Wrench } from "lucide-react";
import { useId, type ComponentType, type CSSProperties } from "react";
import { Button } from "../../businessOs/design/Primitives";
import type { ColorMode } from "../../businessOs/design/theme";
import type { Locale, Translate } from "./copy";
import { ownerPins } from "../businessRegistry";
import type { ContractKey } from "../contracts";
import type { PreviewComponent, PreviewExperience } from "./presentation";

export type Viewport = "desktop" | "tablet" | "mobile";
const artwork = { ritual: Sprout, study: GraduationCap, workshop: Wrench, exchange: Boxes, team: UsersRound, workspace: BriefcaseBusiness } as const;
const icons = { leaf: Leaf, lamp: LampDesk, book: BookOpen, tool: Wrench, package: Package, people: UsersRound } as const;

interface RenderProps {
  component: PreviewComponent;
  fixture: PreviewExperience;
  locale: Locale;
  selected: boolean;
  catalogueId?: string;
  title: string;
  t: Translate;
}

function Catalogue({ component, fixture, locale, selected, catalogueId, title, t }: RenderProps) {
  const { sampleTitles, columns, itemLimit, marker, showSubtitle, subtitle } = component.props;
  if (!Array.isArray(sampleTitles)) return <p role="status">{t("unavailable")}</p>;
  const count = typeof columns === "number" && Number.isInteger(columns) && columns >= 1 && columns <= 4 ? columns : 1;
  const style = { "--engine-cards": count } as CSSProperties;
  const limit = typeof itemLimit === "number" ? itemLimit : sampleTitles.length;
  const { symbols, minutes } = fixture.catalogue;
  return (
    <section id={catalogueId} className="engine-preview-section" data-selected={selected}>
      <div className="engine-section-heading">
        <h3>{component.label ?? title}</h3><span>{t("sample")}</span>
      </div>
      {showSubtitle === true && typeof subtitle === "string" && <p className="engine-catalogue-subtitle">{subtitle}</p>}
      <ul className="engine-offers" style={style}>
        {sampleTitles.slice(0, limit).map((name, index) => {
          if (typeof name !== "string") return null;
          const symbol = marker === "leaf" || marker === "lamp" || marker === "book"
            ? marker : symbols[index % symbols.length] ?? "book";
          const Icon = icons[symbol];
          const duration = minutes?.[index];
          return (
            <li key={`${index}-${name}`} className="engine-offer">
              <span className="engine-offer-symbol"><Icon size={24} aria-hidden="true" /></span>
              <span><b>{name}</b>
                {duration !== undefined && <small>{new Intl.NumberFormat(locale).format(duration)} {t("minutes")}</small>}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function DisabledBooking({ component, selected, t }: RenderProps) {
  const descriptionId = useId();
  return (
    <div className="engine-preview-section engine-booking" data-selected={selected}>
      <Button disabled aria-describedby={descriptionId}>{component.label ?? t("request")}</Button>
      <p id={descriptionId}>{t("blocked")}</p>
    </div>
  );
}

const renderers: Readonly<Partial<Record<ContractKey, ComponentType<RenderProps>>>> = Object.freeze({
  "catalog.cards@1.0.0": Catalogue,
  "catalog.cards@1.1.0": Catalogue,
  [ownerPins.showcaseComponent]: Catalogue,
  [ownerPins.bookingComponent]: DisabledBooking,
  "booking.request-button@1.0.0": DisabledBooking
});

export function Canvas({ fixture, locale, mode, viewport, selected, t }: {
  fixture: PreviewExperience; locale: Locale; mode: ColorMode; viewport: Viewport; selected: number; t: Translate;
}) {
  const catalogueId = useId();
  const infoId = useId();
  if (!fixture.preview.ok) return <p role="alert">{t("unavailable")}</p>;
  const page = fixture.preview.pages[0];
  const firstCatalogue = page.components.findIndex(({ key }) => renderers[key] === Catalogue);
  const header = page.components.findIndex(({ key }) => key === ownerPins.shellComponent);
  const palette = fixture.appearance.theme[mode];
  const tokens = {
    "--vu-accent": palette.fill, "--vu-hover": palette.hover,
    "--vu-pressed": palette.pressed, "--vu-on-accent": palette.onFill
  } as CSSProperties;
  const Art = artwork[fixture.presentation.artwork];
  const fixtureVariant = fixture.presentation.layout;
  return (
    <div className="engine-preview-frame" data-viewport={viewport}>
      <div className="engine-frame-bar">
        <span className="engine-frame-dots" aria-hidden="true"><i /><i /><i /></span>
        <strong>{fixture.name}</strong>
        <span>{t("preview")}</span>
      </div>
      <article className="engine-customer vu-design" data-mode={mode} data-layout={fixtureVariant}
        lang={locale} dir="ltr" style={tokens} aria-label={fixture.name}>
        <header className="engine-customer-header">
          <b><Art size={18} aria-hidden="true" />{fixture.name}</b>
          <nav aria-label={fixture.name}>
            {fixture.presentation.navigation.filter((key) => key === "about" || firstCatalogue >= 0).map((key) => (
              <a key={key} href={key === "about" ? `#${infoId}` : `#${catalogueId}`}>{t(key)}</a>
            ))}
          </nav>
        </header>
        <div className="engine-customer-content">
          <section className="engine-customer-hero" data-selected={header >= 0 && selected === header}>
            <div>
              <h2>{fixture.content?.headline ?? t(fixture.headline)}</h2>
              <p>{fixture.content?.description ?? t(fixture.description)}</p>
              <a className="vu-button" data-variant="primary" href={`#${firstCatalogue >= 0 ? catalogueId : infoId}`}>
                {t(firstCatalogue >= 0 ? fixture.browse : "about")}<ArrowDown size={15} aria-hidden="true" />
              </a>
            </div>
            <div className="engine-art" data-art={fixture.presentation.artwork} aria-hidden="true">
              <span className="engine-art-ring" /><span className="engine-art-ring" />
              <span className="engine-art-medallion"><Art strokeWidth={1.25} /></span>
            </div>
          </section>
          {page.components.map((component, index) => {
            if (component.key === ownerPins.shellComponent) return null;
            const Render = hasOwn(renderers, component.key) ? renderers[component.key] : undefined;
            return Render
              ? <Render key={index} component={component} fixture={fixture} locale={locale}
                  selected={selected === index} catalogueId={index === firstCatalogue ? catalogueId : undefined} title={page.title} t={t} />
              : <p key={index} role="status">{t("unavailable")} {component.key}</p>;
          })}
          <footer id={infoId} className="engine-customer-footer">
            <strong>{t("about")} {fixture.name}</strong>
            <span>{t(fixture.type)} · {t("sample")}</span>
          </footer>
          {fixture.appearance.invalidOverrides.length > 0 && <p role="status">{t("invalidTheme")}</p>}
        </div>
      </article>
    </div>
  );
}
