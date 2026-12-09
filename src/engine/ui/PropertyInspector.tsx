import { hasOwn } from "../validation.ts";
import { CircleHelp, Layers3 } from "lucide-react";
import { useState } from "react";
import { Button, Field } from "../../businessOs/design/Primitives";
import type { Json } from "../contracts";
import { fieldLabel, type Translate } from "./copy";
import { editableFields, componentLabel, registry } from "./previewFixtures";
import { editableSchema, parseScalar } from "./propertyModel";
import type { PreviewExperience } from "./presentation";

type ScalarSchema = NonNullable<ReturnType<typeof editableSchema>>;
type Commit = (field: string, candidate: unknown) => boolean;
const optionLabels = { leaf: "leaf", lamp: "lampIcon", book: "book" } as const;

function PropertyControl({ field, label, schema, optional, value, t, commit }: {
  field: string;
  label: string;
  schema: ScalarSchema;
  optional: boolean;
  value: Json | undefined;
  t: Translate;
  commit: Commit;
}) {
  const [draft, setDraft] = useState<string>();
  const [invalid, setInvalid] = useState(false);
  const attempt = (candidate: unknown) => {
    const accepted = commit(field, candidate);
    setInvalid(!accepted);
    if (accepted) setDraft(undefined);
  };
  return (
    <Field label={label} error={invalid ? t("invalidValue") : undefined}>
      {(control) => <>
        {schema.type === "boolean"
          ? optional
            ? <select {...control} value={value === undefined ? "" : String(value)}
                onChange={(event) => attempt(event.target.value === "" ? undefined : event.target.value === "true")}>
                <option value="">{t("unset")}</option><option value="true">{t("on")}</option><option value="false">{t("off")}</option>
              </select>
            : <input {...control} type="checkbox" checked={value === true} onChange={(event) => attempt(event.target.checked)} />
          : schema.type === "enum"
            ? <select {...control} value={value === undefined ? "" : String(schema.values.indexOf(String(value)))}
                onChange={(event) => attempt(event.target.value === "" ? undefined : schema.values[Number(event.target.value)])}>
                {optional && <option value="">{t("unset")}</option>}
                {schema.values.map((choice, index) => <option key={choice} value={index}>
                  {hasOwn(optionLabels, choice) ? t(optionLabels[choice as keyof typeof optionLabels]) : choice}
                </option>)}
              </select>
            : schema.type === "integer" && schema.max - schema.min <= 20 && !optional
              ? <select {...control} value={String(value)} onChange={(event) => attempt(parseScalar(schema, event.target.value))}>
                  {Array.from({ length: schema.max - schema.min + 1 }, (_, index) => index + schema.min)
                    .map((option) => <option value={option} key={option}>{option}</option>)}
                </select>
              : <div className="engine-property-input">
                  <input {...control} type="text" inputMode={schema.type === "integer" ? "numeric" : undefined}
                    maxLength={schema.type === "text" ? schema.maxLength : 17}
                    value={draft ?? String(value ?? "")}
                    onChange={(event) => { setDraft(event.target.value); setInvalid(false); }}
                    onBlur={() => { if (draft !== undefined) attempt(parseScalar(schema, draft)); }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.nativeEvent.isComposing) event.currentTarget.blur();
                    }} />
                  {optional && <Button onClick={() => attempt(undefined)}>{t("clearValue")}</Button>}
                </div>}
      </>}
    </Field>
  );
}

export function PropertyInspector({ fixture, selected, revision, t, commit }: {
  fixture: PreviewExperience;
  selected: number;
  revision: number;
  t: Translate;
  commit: Commit;
}) {
  if (!fixture.preview.ok) return <p>{t("unavailable")}</p>;
  const component = fixture.preview.pages[0].components[selected];
  const schema = component && registry.components.get(component.key)?.props;
  if (!component || !schema) return <p>{t("noSelection")}</p>;
  const allowed = editableFields[component.key] ?? [];
  return (
    <>
      <div className="engine-inspector-component">
        <span><Layers3 size={19} aria-hidden="true" /></span>
        <div><strong>{componentLabel(component.key, t)}</strong><code>{component.key}</code></div>
      </div>
      <div className="engine-properties">
        {Object.entries(schema.fields).map(([key, field]) => {
          const value = component.props[key];
          const label = fieldLabel(key, t);
          const control = editableSchema(field.schema, allowed.includes(key));
          return control
            ? <PropertyControl key={`${key}-${revision}`} field={key} label={label} schema={control}
                optional={field.optional === true} value={value} t={t} commit={commit} />
            : <div className="engine-read-only" key={key}>
                <strong>{label}</strong> <small>{t("readOnly")}</small>
                {Array.isArray(value) && value.every((item) => typeof item === "string")
                  ? <ul>{value.map((item, index) => <li key={index}>{item}</li>)}</ul>
                  : <div>{value === undefined ? t("unset") : JSON.stringify(value)}</div>}
              </div>;
        })}
      </div>
      <p className="engine-inspector-note"><CircleHelp size={16} aria-hidden="true" />{t("previewChanges")}</p>
    </>
  );
}
