// Engine platform commands (FW1). The voiceup-engine Edge Function runs these after verifying the caller's JWT; tests
// run them against native PostgreSQL. The DNA is compiled with the same kernel as the browser (src/engine/blueprint.ts),
// so server validation repeats client validation exactly; the database then re-checks pins, closure, roles and hashes.
import { compileBlueprint } from "../blueprint.ts";
import type { Blueprint, EngineContracts, ValidationIssue } from "../contracts.ts";
import { createEngineRegistry, type EngineRegistry } from "../registry.ts";

export type EngineRpc = (name: string, args: Record<string, unknown>) => Promise<unknown>;

/** Stable Engine error. `status` follows the specification's error table (400 ... 503). */
export class EngineError extends Error {
  readonly status: number;
  readonly code: string;
  readonly detail?: string;
  readonly issues?: ValidationIssue[];
  constructor(status: number, code: string, detail?: string, issues?: ValidationIssue[]) {
    super(code);
    this.status = status;
    this.code = code;
    this.detail = detail || undefined;
    this.issues = issues;
  }
}

const statuses = new Set([400, 401, 403, 404, 409, 422, 429, 503]);

/** Maps a database or PostgREST error (SQLSTATE "EN<status>") to an EngineError; anything else becomes a 500. */
export function toEngineError(error: unknown): EngineError {
  if (error instanceof EngineError) return error;
  const candidate = error as { code?: unknown; message?: unknown; detail?: unknown; details?: unknown } | null;
  const code = typeof candidate?.code === "string" ? candidate.code : "";
  const status = /^EN\d{3}$/.test(code) ? Number(code.slice(2)) : NaN;
  if (statuses.has(status) && typeof candidate?.message === "string") {
    const detail = typeof candidate.detail === "string" ? candidate.detail : typeof candidate.details === "string" ? candidate.details : undefined;
    return new EngineError(status, candidate.message, detail);
  }
  return new EngineError(500, "internal_error");
}

export interface RegistrySnapshot extends EngineContracts {
  certification: Record<string, "uncertified" | "certified" | "revoked">;
}

export async function loadRegistry(rpc: EngineRpc): Promise<{ registry: EngineRegistry; snapshot: RegistrySnapshot }> {
  const snapshot = await rpc("voiceup_engine_registry_snapshot", {}) as RegistrySnapshot;
  const { certification: _certification, ...contracts } = snapshot;
  return { registry: createEngineRegistry(contracts), snapshot };
}

export interface CompiledRelease {
  dna: Blueprint;
  pins: string[];
  roles: Record<string, string[]>;
}

/** Compiles DNA with the shared kernel. Returns the canonical DNA and the summary the database re-checks on publish. */
export function compileRelease(dna: unknown, registry: EngineRegistry):
  { ok: true; release: CompiledRelease } | { ok: false; issues: ValidationIssue[] } {
  const result = compileBlueprint(dna, registry);
  if (!result.ok) return { ok: false, issues: result.issues };
  const blueprint = result.blueprint;
  const pins = new Set<string>();
  blueprint.capabilities.forEach(({ key }) => pins.add(key));
  blueprint.services.forEach(({ key }) => pins.add(key));
  blueprint.pages.forEach((page) => page.components.forEach(({ key }) => pins.add(key)));
  const roles: Record<string, string[]> = {};
  for (const role of blueprint.access?.roles ?? []) roles[role.key] = [...role.permissions];
  return { ok: true, release: { dna: blueprint, pins: [...pins].sort(), roles } };
}

export interface CommandContext {
  /** Verified actor (auth.users id) from the caller's JWT. */
  actor: string;
  /** Calls service_role-only functions. */
  serviceRpc: EngineRpc;
  /** Calls functions as the caller (their JWT), used for reads that apply the caller's own authorization. */
  userRpc: EngineRpc;
}

async function call(rpc: EngineRpc, name: string, args: Record<string, unknown>) {
  try {
    return await rpc(name, args);
  } catch (error) {
    throw toEngineError(error);
  }
}

export async function createApplication(ctx: CommandContext, input: { applicationKey: string; name: string }) {
  return call(ctx.serviceRpc, "voiceup_engine_create_application", {
    p_actor: ctx.actor, p_application_key: input.applicationKey, p_name: input.name
  });
}

/**
 * Saves a draft at the expected revision. Invalid DNA is still saved, with its kernel issues, so no edit is lost;
 * publication requires an issue-free draft.
 */
export async function saveDraft(ctx: CommandContext, input: { applicationKey: string; expectedRevision: number | null; dna: unknown }) {
  if (input.dna === null || typeof input.dna !== "object" || Array.isArray(input.dna)) throw new EngineError(400, "invalid_dna");
  const { registry } = await loadRegistry(async (name, args) => call(ctx.serviceRpc, name, args));
  const compiled = compileRelease(input.dna, registry);
  const dna = compiled.ok ? compiled.release.dna : input.dna;
  const issues = compiled.ok ? [] : compiled.issues;
  const saved = await call(ctx.serviceRpc, "voiceup_engine_save_draft", {
    p_actor: ctx.actor, p_application_key: input.applicationKey,
    p_expected_revision: input.expectedRevision, p_dna: dna, p_issues: issues
  }) as { revision: number; sha256: string; issueCount: number };
  return { ...saved, issues };
}

/** Approval fields a caller may supply. Identity and time are never taken from the caller (ENG-IR-002). */
export interface ApprovalInput { note?: string; requirementsSha256?: string }

export function sanitizeApproval(input: unknown): ApprovalInput {
  if (input === undefined || input === null) return {};
  if (typeof input !== "object" || Array.isArray(input)) throw new EngineError(400, "invalid_approval");
  const extra = Object.keys(input).filter((key) => key !== "note" && key !== "requirementsSha256");
  if (extra.length) throw new EngineError(400, "invalid_approval", extra.sort().join(","));
  const { note, requirementsSha256 } = input as Record<string, unknown>;
  if (note !== undefined && (typeof note !== "string" || note.length > 500)) throw new EngineError(400, "invalid_approval", "note");
  if (requirementsSha256 !== undefined && (typeof requirementsSha256 !== "string" || !/^[0-9a-f]{64}$/.test(requirementsSha256))) {
    throw new EngineError(400, "invalid_approval", "requirementsSha256");
  }
  return { ...(note !== undefined ? { note } : {}), ...(requirementsSha256 !== undefined ? { requirementsSha256 } : {}) };
}

/** Publishes the stored draft the caller previewed (expected revision and hash) as an immutable version. */
export async function publishVersion(ctx: CommandContext, input: {
  applicationKey: string; expectedDraftRevision: number; previewSha256: string; approval?: unknown;
}) {
  const approval = sanitizeApproval(input.approval);
  const draft = await call(ctx.userRpc, "voiceup_engine_get_draft", { p_application_key: input.applicationKey }) as {
    revision: number | null; dna: unknown; sha256: string | null;
  };
  if (draft.revision === null) throw new EngineError(404, "draft_not_found");
  if (draft.revision !== input.expectedDraftRevision) throw new EngineError(409, "draft_revision_conflict", String(draft.revision));
  if (draft.sha256 !== input.previewSha256) throw new EngineError(409, "preview_hash_mismatch");
  const { registry } = await loadRegistry(async (name, args) => call(ctx.serviceRpc, name, args));
  const compiled = compileRelease(draft.dna, registry);
  if (!compiled.ok) throw new EngineError(422, "draft_has_issues", undefined, compiled.issues);
  return call(ctx.serviceRpc, "voiceup_engine_publish_version", {
    p_actor: ctx.actor, p_application_key: input.applicationKey, p_expected_draft_revision: input.expectedDraftRevision,
    p_preview_sha256: input.previewSha256,
    p_compiled: { pins: compiled.release.pins, roles: compiled.release.roles },
    // approvedBy and approvedAt are set by the database from the bound actor and database time (20261221130000).
    p_approval: approval
  }) as Promise<{ version: number; sha256: string; readiness: unknown[]; reused?: boolean }>;
}

/** Registers an immutable contract release after validating it together with the current registry. */
export const releaseKinds = ["capability", "service", "component"] as const;
export type ReleaseKind = typeof releaseKinds[number];

export async function registerRelease(ctx: CommandContext, input: { kind: ReleaseKind; contract: unknown }) {
  if (!(releaseKinds as readonly unknown[]).includes(input?.kind)) throw new EngineError(400, "invalid_release_kind");
  if (!isPlainObject(input.contract)) throw new EngineError(400, "invalid_contract");
  const { snapshot } = await loadRegistry(async (name, args) => call(ctx.serviceRpc, name, args));
  const { certification: _certification, ...contracts } = snapshot;
  const field = input.kind === "capability" ? "capabilities" : input.kind === "service" ? "services" : "components";
  const key = (input.contract as { key?: unknown } | null)?.key;
  const already = (contracts[field] as readonly { key: string }[]).some((entry) => entry.key === key);
  try {
    if (!already) createEngineRegistry({ ...contracts, [field]: [...contracts[field], input.contract] } as EngineContracts);
  } catch (error) {
    throw new EngineError(422, "invalid_contract", error instanceof Error ? error.message : undefined);
  }
  return call(ctx.serviceRpc, "voiceup_engine_register_release", { p_actor: ctx.actor, p_kind: input.kind, p_contract: input.contract });
}

export async function certifyRelease(ctx: CommandContext, input: { contractKey: string; evidenceSha256: string }) {
  if (!/^[0-9a-f]{64}$/.test(input.evidenceSha256)) throw new EngineError(400, "invalid_evidence_hash");
  return call(ctx.serviceRpc, "voiceup_engine_certify_release", {
    p_actor: ctx.actor, p_contract_key: input.contractKey, p_evidence_sha256: input.evidenceSha256
  });
}

/**
 * Records verification evidence for one release (ENG-IR-007). The report names the release, the SHA-256 of its contract
 * and one result per acceptance case; the database binds it immutably to the release and returns the report hash that
 * certification must cite. Automation may submit evidence; only a different, human platform administrator can certify.
 */
export async function submitCertificationEvidence(ctx: CommandContext, input: { contractKey: string; report: Record<string, unknown> }) {
  if (input.report?.contractKey !== input.contractKey) throw new EngineError(400, "invalid_evidence_report", "contractKey");
  return call(ctx.serviceRpc, "voiceup_engine_submit_certification_evidence", {
    p_actor: ctx.actor, p_contract_key: input.contractKey, p_report: input.report
  });
}

export const engineCommands = { createApplication, saveDraft, publishVersion, registerRelease, certifyRelease, submitCertificationEvidence } as const;
export type EngineCommandName = keyof typeof engineCommands;

// ---------------------------------------------------------------- request validation (ENG-IR-003)

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};
const applicationKey = (v: unknown) => typeof v === "string" && /^[a-z][a-z0-9_-]{0,63}$/.test(v);
const revision = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 1;
const sha256 = (v: unknown) => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
const contractKey = (v: unknown) => typeof v === "string" && v.length <= 128 &&
  /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*@(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(v);

type FieldRule = { required: boolean; valid: (v: unknown) => boolean };
const shapes: Record<EngineCommandName, Record<string, FieldRule>> = {
  createApplication: {
    applicationKey: { required: true, valid: applicationKey },
    name: { required: true, valid: (v) => typeof v === "string" && v.trim().length > 0 && v.length <= 120 }
  },
  saveDraft: {
    applicationKey: { required: true, valid: applicationKey },
    expectedRevision: { required: true, valid: (v) => v === null || revision(v) },
    dna: { required: true, valid: isPlainObject }
  },
  publishVersion: {
    applicationKey: { required: true, valid: applicationKey },
    expectedDraftRevision: { required: true, valid: revision },
    previewSha256: { required: true, valid: sha256 },
    approval: { required: false, valid: (v) => v === undefined || isPlainObject(v) }
  },
  registerRelease: {
    kind: { required: true, valid: (v) => (releaseKinds as readonly unknown[]).includes(v) },
    contract: { required: true, valid: isPlainObject }
  },
  certifyRelease: {
    contractKey: { required: true, valid: contractKey },
    evidenceSha256: { required: true, valid: sha256 }
  },
  submitCertificationEvidence: {
    contractKey: { required: true, valid: contractKey },
    report: { required: true, valid: isPlainObject }
  }
};

/** External action names; a Map, so inherited names such as "__proto__" or "toString" can never resolve. */
export const commandActions: ReadonlyMap<string, EngineCommandName> = new Map([
  ["create_application", "createApplication"], ["save_draft", "saveDraft"], ["publish_version", "publishVersion"],
  ["register_release", "registerRelease"], ["certify_release", "certifyRelease"],
  ["submit_certification_evidence", "submitCertificationEvidence"]
]);

/**
 * Validates a request body before anything reaches the database: plain JSON object with exactly { action, input },
 * an allowlisted action, and an input object with exactly the command's fields, each of the right type. Every failure is
 * EngineError 400 with a stable code; the database still re-checks authorization for valid requests.
 */
export function parseCommandRequest(body: unknown): { command: EngineCommandName; input: Record<string, unknown> } {
  if (!isPlainObject(body)) throw new EngineError(400, "invalid_request");
  if (Object.keys(body).some((k) => k !== "action" && k !== "input")) throw new EngineError(400, "invalid_request", "unexpected_field");
  const command = typeof body.action === "string" ? commandActions.get(body.action) : undefined;
  if (!command) throw new EngineError(400, "unknown_action");
  const input = body.input;
  if (!isPlainObject(input)) throw new EngineError(400, "invalid_input");
  const shape = shapes[command];
  const extra = Object.keys(input).filter((k) => !Object.prototype.hasOwnProperty.call(shape, k));
  if (extra.length) throw new EngineError(400, "invalid_input", `unexpected:${extra.sort().join(",")}`);
  for (const [field, rule] of Object.entries(shape)) {
    const present = Object.prototype.hasOwnProperty.call(input, field);
    if (!present && rule.required) throw new EngineError(400, "invalid_input", `missing:${field}`);
    if (present && !rule.valid(input[field])) throw new EngineError(400, "invalid_input", `invalid:${field}`);
  }
  return { command, input };
}

/** Validates and runs one command for the verified actor (used by the voiceup-engine Edge Function). */
export async function dispatchCommand(ctx: CommandContext, body: unknown): Promise<unknown> {
  const { command, input } = parseCommandRequest(body);
  // deno-lint-ignore no-explicit-any
  return (engineCommands[command] as (c: CommandContext, i: any) => Promise<unknown>)(ctx, input);
}
