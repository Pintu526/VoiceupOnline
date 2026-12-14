import { publicProfileFields, type PublicOfficeholderProfile } from "../../supabase/functions/_shared/publicOfficeholderProfiles.ts";
import { useTranslation } from "../i18n/useTranslation";

function evidenceHref(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (!url.username && !url.password && ["https://assembly.odisha.gov.in", "https://www.wikidata.org", "https://fard.odisha.gov.in",
      "https://members.parliament.uk", "https://members-api.parliament.uk"].includes(url.origin)) {
      return url.href;
    }
  } catch { /* Imported workspace data can contain an invalid URL. */ }
  return undefined;
}

export function PublicOfficeholderProfileResults({ profile }: { profile: PublicOfficeholderProfile }) {
  const { t } = useTranslation();
  const tr = (key: string) => t("officeholderProfile." + key);
  return <section className="form-stack">
    <h4>{tr("title")}</h4>
    <p><bdi>{profile.name}</bdi>{profile.constituency && <> · {tr("constituency")} <bdi>{profile.constituency}</bdi></>}</p>
    <p><bdi>{profile.role}</bdi> · <bdi>{profile.department}</bdi></p>
    {profile.district && <p>{tr("district")} <bdi>{profile.district.name}</bdi>{" "}
      <a href={evidenceHref(profile.district.evidence.url)} target="_blank" rel="noopener noreferrer">{tr("officialRecord")}</a>{" "}
      <time dateTime={profile.district.evidence.retrievedOn}>{profile.district.evidence.retrievedOn}</time></p>}
    {(["en", "hi", "or"] as const).map(language => Boolean(profile.names[language]?.length) && (
      <p key={language} lang={language}><bdi>{profile.names[language]?.join(" · ")}</bdi></p>
    ))}
    {profile.gaps.length > 0 && <p role="status">{tr("sourcesUnavailable")}</p>}
    <p>{tr("noSendingAuthority")}</p>
    <dl>{publicProfileFields.map(field => {
      const finding = profile.fields[field];
      return <div key={field}>
        <dt>{tr(field)}</dt>
        <dd>
          <strong>{tr(finding?.status ?? "notAttempted")}</strong>
          {finding && finding.confidence !== "none" && <> · {tr(finding.confidence)}</>}
          {Boolean(finding?.values.length) && <ul>{finding?.values.map(value => <li key={value}><bdi>{value}</bdi></li>)}</ul>}
          {Boolean(finding?.checks?.length) && <ul>{finding?.checks?.map(check => <li key={check.source}>
            {check.url
              ? <a href={evidenceHref(check.url)} target="_blank" rel="noopener noreferrer">{tr(check.source)}</a>
              : tr(check.source)} · {tr(check.outcome)}
            {check.checkedOn && <> · <time dateTime={check.checkedOn}>{check.checkedOn}</time></>}
          </li>)}</ul>}
          {Boolean(finding?.evidence.length) && <ul>{finding?.evidence.map(source => <li key={source.url + source.basis}>
            <a href={evidenceHref(source.url)} target="_blank" rel="noopener noreferrer">{tr(source.basis)}</a>{" "}
            <time dateTime={source.retrievedOn}>{source.retrievedOn}</time>
          </li>)}</ul>}
        </dd>
      </div>;
    })}</dl>
  </section>;
}
