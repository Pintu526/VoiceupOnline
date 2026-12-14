import {
  ArrowRight, ArrowUpRight, CalendarDays, ChevronRight, Boxes, BrainCircuit, BriefcaseBusiness,
  Layers3, ShoppingBag, Sparkles
} from "lucide-react";
import { useId, useState, type CSSProperties, type FormEvent } from "react";
import {
  applicationTypeLabels, manufactureFromPrompt, manufacturedExamples, type ManufacturedApplication
} from "../manufacturing";
import { applicationTypes, type ManufacturingType } from "../manufacturingProfiles";
import { ApplicationPreview, IndustryIcon } from "./ApplicationPreview";
import "./manufacturing.css";


const examplesByKey = new Map(manufacturedExamples.map((app) => [app.identity.key, app]));
const typeIcons = { product: ShoppingBag, service: BriefcaseBusiness, hybrid: Boxes, booking: CalendarDays, custom: Layers3 };

function EngineHeader() {
  return <header className="manufacturing-header">
    <a className="manufacturing-wordmark" href="/engine"><span><Layers3 size={18} aria-hidden="true" /></span>VoiceUp <b>Engine</b></a>
    <nav aria-label="Engine">
      <a href="/engine/manufacture#applications">Applications</a>
      <a href="/engine/apps">Existing drafts <ArrowUpRight size={15} aria-hidden="true" /></a>
    </nav>
  </header>;
}

function ManufacturingHome() {
  const [prompt, setPrompt] = useState("");
  const [type, setType] = useState<ManufacturingType | "">("");
  const [draft, setDraft] = useState<ManufacturedApplication>();
  const [error, setError] = useState("");
  const draftHeading = useId();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    const result = await manufactureFromPrompt(prompt, { applicationType: type || undefined });
    if (result.ok) {
      setDraft(result.application);
      requestAnimationFrame(() => document.getElementById(draftHeading)?.focus());
    } else {
      setDraft(undefined);
      setError(result.issues[0]?.message ?? "The configuration could not be created.");
    }
  }

  return <main id="engine-content">
    <section className="manufacturing-hero">
      <div className="manufacturing-hero-copy">
        <p className="manufacturing-eyebrow"><Sparkles size={16} aria-hidden="true" /> Application builder</p>
        <h1>Describe the app<br className="manufacturing-desktop-break" /> you want to build.</h1>
        <p>Create marketplaces, booking platforms and custom SaaS applications with one reusable runtime.</p>
      </div>
      <form className="manufacturing-form" onSubmit={submit}>
        <label htmlFor="manufacturing-prompt">What would you like to build?</label>
        <textarea id="manufacturing-prompt" value={prompt} onChange={(event) => setPrompt(event.target.value)}
          placeholder='A tutoring marketplace called “Study Circle” where students can find tutors and request lessons.'
          rows={4} required minLength={8} maxLength={1000} aria-describedby="manufacturing-form-note" />
        <div className="manufacturing-types" role="group" aria-label="Application type">
          {applicationTypes.map((key) => {
            const Icon = typeIcons[key];
            return <button key={key} type="button" aria-pressed={key === type} onClick={() => setType(type === key ? "" : key)}>
              <Icon size={15} aria-hidden="true" />{applicationTypeLabels[key]}
            </button>;
          })}
        </div>
        <footer>
          <small id="manufacturing-form-note">Uses templates and rules to create a configured preview.</small>
          <button className="manufacturing-primary" type="submit">Create preview <ArrowRight size={17} aria-hidden="true" /></button>
        </footer>
        {error && <p role="alert" className="manufacturing-error">{error}</p>}
      </form>
    </section>
    {draft && <section className="manufacturing-draft" aria-labelledby={draftHeading}>
      <h2 tabIndex={-1} id={draftHeading}>Your application preview</h2>
      <ApplicationPreview application={draft} key={JSON.stringify(draft)} />
      <p role="status">Configuration preview only. Installation and live transactions are not enabled.</p>
    </section>}
    <section className="manufacturing-gallery" id="applications">
      <div className="manufacturing-gallery-heading">
        <div><p className="manufacturing-eyebrow"><BrainCircuit size={16} aria-hidden="true" /> Built with the Engine</p><h2>Explore configured applications</h2></div>
        <p>Browse sample catalogues in ten industries.</p>
      </div>
      <ul className="manufacturing-apps">
        {manufacturedExamples.map(({ identity, branding }) => <li key={identity.key}>
          <a href={`/engine/manufacture/application/${identity.key}`} style={{ "--manufacturing-brand": branding.accent } as CSSProperties}>
            <span className="manufacturing-gallery-icon"><IndustryIcon icon={branding.icon} /></span>
            <div><strong>{identity.name}</strong><small>{identity.industry}</small></div>
            <ChevronRight size={19} aria-hidden="true" />
          </a>
        </li>)}
      </ul>
    </section>
  </main>;
}

export default function ManufacturingPage({ applicationKey }: { applicationKey?: string }) {
  const application = applicationKey ? examplesByKey.get(applicationKey) : undefined;
  return <div className="manufacturing-shell">
    <EngineHeader />
    {applicationKey === undefined ? <ManufacturingHome /> : <main className="manufacturing-application">
      <a href="/engine/manufacture#applications" className="manufacturing-back">All applications</a>
      <h1>{application?.identity.name ?? "Application unavailable"}</h1>
      {application && <ApplicationPreview application={application} />}
    </main>}
  </div>;
}
