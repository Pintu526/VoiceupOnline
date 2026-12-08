import type { Schema, ValidationIssue } from "./contracts.ts";

export const identifier = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/;
export const contractKey = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*@(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$/;

export function hasOwn(value: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function issue(
  issues: ValidationIssue[],
  path: string,
  message: string,
  code: ValidationIssue["code"] = "invalid"
): void {
  issues.push({ path, code, message });
}

export const DEFAULT_DOCUMENT_BYTES = 256 * 1024;
export const MAX_DOCUMENT_BYTES = 1024 * 1024;

export function validateJsonDocument(value: unknown, maxBytes = DEFAULT_DOCUMENT_BYTES): ValidationIssue[] {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_DOCUMENT_BYTES) {
    return [{ path: "$", code: "invalid", message: "Invalid configuration byte budget." }];
  }
  const issues: ValidationIssue[] = [];
  let remaining = 10_000;
  let bytes = 0;
  const encoder = new TextEncoder();
  const count = (amount: number, path: string): boolean => {
    bytes += amount;
    if (bytes <= maxBytes) return true;
    issue(issues, path, "Serialized configuration exceeds the UTF-8 byte budget.");
    return false;
  };
  const serializedBytes = (scalar: null | boolean | number | string) =>
    encoder.encode(JSON.stringify(scalar)).byteLength;
  const unsafeKeys = new Set(["__proto__", "constructor", "prototype"]);
  function visit(node: unknown, path: string, depth: number): boolean {
    if (--remaining < 0 || depth > 24) {
      issue(issues, path, "Configuration size or depth limit exceeded.");
      return false;
    }
    if (node === null || typeof node === "boolean"
        || (typeof node === "number" && Number.isFinite(node))
        || (typeof node === "string" && node.length <= 4_096)) return count(serializedBytes(node), path);

    if (!Array.isArray(node) && !isRecord(node)) {
      issue(issues, path, "Expected data representable by JSON.");
      return false;
    }

    const keys = Reflect.ownKeys(node);
    if (keys.length > remaining + 1) {
      issue(issues, path, "Configuration size limit exceeded.");
      return false;
    }
    if (Array.isArray(node)) {
      if (Object.getPrototypeOf(node) !== Array.prototype || keys.length !== node.length + 1) {
        issue(issues, path, "Expected a dense JSON array.");
        return false;
      }
      if (!count(2 + Math.max(0, node.length - 1), path)) return false;
      for (let index = 0; index < node.length; index += 1) {
        const entry = Object.getOwnPropertyDescriptor(node, String(index));
        if (!entry?.enumerable || !hasOwn(entry, "value")) {
          issue(issues, path, "Expected a dense JSON array with plain values.");
          return false;
        }
        if (!visit(entry.value, `${path}[${index}]`, depth + 1)) return false;
      }
      return true;
    }
    if (!count(2 + Math.max(0, keys.length - 1) + keys.length, path)) return false;
    for (const key of keys) {
      if (typeof key !== "string" || key.length > 128 || unsafeKeys.has(key)) {
        issue(issues, path, "Unsupported property name.");
        return false;
      }
      const entry = Object.getOwnPropertyDescriptor(node, key);
      if (!entry?.enumerable || !hasOwn(entry, "value")) {
        issue(issues, `${path}.${key}`, "Expected plain JSON data properties.");
        return false;
      }
      if (!count(serializedBytes(key), path)
          || !visit(entry.value, `${path}.${key}`, depth + 1)) return false;
    }
    return true;
  }
  visit(value, "$", 0);
  return issues;
}

export function validateSchema(
  value: unknown,
  schema: Schema,
  path: string,
  issues: ValidationIssue[]
): void {
  switch (schema.type) {
    case "text":
      if (typeof value !== "string" || value.length > schema.maxLength) {
        issue(issues, path, `Expected text of at most ${schema.maxLength} characters.`);
      }
      return;
    case "enum":
      if (typeof value !== "string" || !schema.values.includes(value)) {
        issue(issues, path, "Value is outside the allowed set.");
      }
      return;
    case "boolean":
      if (typeof value !== "boolean") issue(issues, path, "Expected a boolean.");
      return;
    case "integer":
      if (typeof value !== "number" || !Number.isSafeInteger(value)
          || value < schema.min || value > schema.max) {
        issue(issues, path, `Expected an integer between ${schema.min} and ${schema.max}.`);
      }
      return;
    case "list":
      if (!Array.isArray(value) || value.length > schema.maxItems) {
        issue(issues, path, `Expected an array with at most ${schema.maxItems} items.`);
      } else {
        value.forEach((item, index) => validateSchema(item, schema.items, `${path}[${index}]`, issues));
      }
      return;
    case "record":
      if (!isRecord(value) || Object.keys(value).length > schema.maxEntries) {
        issue(issues, path, `Expected an object with at most ${schema.maxEntries} entries.`);
      }
      return;
    case "object":
      if (!isRecord(value)) {
        issue(issues, path, "Expected an object.");
        return;
      }
      for (const key of Object.keys(value)) {
        if (!hasOwn(schema.fields, key)) issue(issues, `${path}.${key}`, "Unknown field.", "unknown");
      }
      for (const [key, field] of Object.entries(schema.fields)) {
        if (hasOwn(value, key)) {
          validateSchema(value[key], field.schema, `${path}.${key}`, issues);
        } else if (!field.optional) {
          issue(issues, `${path}.${key}`, "Required field is missing.");
        }
      }
  }
}
