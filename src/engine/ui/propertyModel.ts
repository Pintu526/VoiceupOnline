import type { ContractKey, Json, ObjectSchema, Schema } from "../contracts.ts";
import { hasOwn, validateJsonDocument, validateSchema } from "../validation.ts";

type ScalarSchema = Extract<Schema, { type: "text" | "enum" | "boolean" | "integer" }>;
type ScalarValue = string | boolean | number;
export interface PropertyTarget {
  readonly key: ContractKey;
  readonly index: number;
}
export type PropertyOverrides = Readonly<Partial<Record<number, {
  key: ContractKey;
  values: Readonly<Record<string, Json>>;
}>>>;
export interface PropertyEdit {
  readonly target: PropertyTarget;
  readonly field: string;
  readonly before: Json | undefined;
  readonly after: ScalarValue | undefined;
}

export function editableSchema(schema: Schema, editable: boolean): ScalarSchema | undefined {
  if (!editable) return undefined;
  switch (schema.type) {
    case "text":
    case "enum":
    case "boolean":
    case "integer":
      return schema;
    default:
      return undefined;
  }
}

export function parseScalar(schema: ScalarSchema, input: string | boolean): unknown {
  if (schema.type !== "integer") return input;
  if (typeof input !== "string" || !/^-?\d+$/.test(input)) return null;
  return Number(input);
}

export function validatePropertyEdit(
  target: PropertyTarget, schema: ObjectSchema, editable: readonly string[],
  props: Readonly<Record<string, Json>>, field: string, value: unknown
): PropertyEdit | undefined {
  if (!Number.isSafeInteger(target.index) || target.index < 0 || !editable.includes(field) || !hasOwn(schema.fields, field)) return undefined;
  const definition = schema.fields[field];
  if (!editableSchema(definition.schema, true)) return undefined;
  const before = hasOwn(props, field) ? props[field] : undefined;
  if (value === undefined && definition.optional) return { target, field, before, after: undefined };
  if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") return undefined;
  const issues = validateJsonDocument(value, 32768);
  validateSchema(value, definition.schema, field, issues);
  if (issues.length) return undefined;
  return { target, field, before, after: value };
}

export function applyPropertyEdit(overrides: PropertyOverrides, edit: PropertyEdit): PropertyOverrides {
  if (Object.is(edit.before, edit.after)) return overrides;
  const { key, index } = edit.target;
  const existing = overrides[index];
  const values = existing?.key === key ? existing.values : {};
  return { ...overrides, [index]: { key, values: { ...values, [edit.field]: edit.after ?? null } } };
}
