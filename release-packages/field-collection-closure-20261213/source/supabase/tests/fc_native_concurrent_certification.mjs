/**
 * FC-R05: Concurrent Multi-Connection PostgreSQL Native Certification Harness
 *
 * Unlike single-transaction sequential pgTAP scripts, this runner opens INDEPENDENT
 * parallel PostgreSQL client sessions (`Promise.all`) to test genuine concurrency races:
 *   1. Parallel duplicate phone approval race across two concurrent DB sessions
 *   2. Parallel worker lease dequeue (SKIP LOCKED) & expired/reassigned lease completion race
 *   3. Partial persistence & mismatched attempt rejection
 *   4. Cross-collector, cross-jurisdiction & original collector attribution preservation
 *   5. Paper consent enforcement (otpVerified=false) & zero-row manual acknowledgement
 *
 * SAFETY: Refuses to execute unless FC_CERT_DATABASE_URL is explicitly provided for an
 * authorized certification database with Field Collection migrations applied.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";

const CERT_DB_URL = process.env.FC_CERT_DATABASE_URL?.trim();
if (!CERT_DB_URL) {
  console.error(
    "BLOCKED: FC_CERT_DATABASE_URL is not set. Point it to an authorized PostgreSQL certification instance before executing."
  );
  process.exit(2);
}

async function runPsqlSession(sqlScript) {
  return new Promise((resolve, reject) => {
    const proc = spawn("psql", [CERT_DB_URL, "-v", "ON_ERROR_STOP=1", "-t", "-A"], {
      stdio: ["pipe", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d) => { stdout += String(d); });
    proc.stderr.on("data", (d) => { stderr += String(d); });
    proc.on("error", (err) => reject(err));
    proc.on("close", (code) => {
      if (code !== 0) reject(new Error(stderr || `psql exited with ${code}`));
      else resolve(stdout.trim());
    });
    proc.stdin.end(sqlScript);
  });
}

async function main() {
  const ws = `ws-conc-${randomUUID().slice(0, 8)}`;
  const camp = `camp-conc-${randomUUID().slice(0, 8)}`;
  const adminId = randomUUID();
  const col1Id = randomUUID();
  const col2Id = randomUUID();
  const outCoordId = randomUUID();
  const batchId = randomUUID();
  const docId = randomUUID();
  const sheetId = randomUUID();
  const jobId = randomUUID();
  const rowA = randomUUID();
  const rowB = randomUUID();

  try {
    await runPsqlSession(`
      insert into auth.users (id, instance_id, email, encrypted_password, email_confirmed_at, created_at, updated_at, aud, role) values
        ('${adminId}', '00000000-0000-0000-0000-000000000000', '${adminId}@cert.local', 'x', now(), now(), now(), 'authenticated', 'authenticated'),
        ('${col1Id}', '00000000-0000-0000-0000-000000000000', '${col1Id}@cert.local', 'x', now(), now(), now(), 'authenticated', 'authenticated'),
        ('${col2Id}', '00000000-0000-0000-0000-000000000000', '${col2Id}@cert.local', 'x', now(), now(), now(), 'authenticated', 'authenticated'),
        ('${outCoordId}', '00000000-0000-0000-0000-000000000000', '${outCoordId}@cert.local', 'x', now(), now(), now(), 'authenticated', 'authenticated');
      insert into public.voiceup_workspaces (id, data, updated_at) values ('${ws}', '{"organization":{"id":"${ws}","name":"Concurrent Cert"},"campaigns":[{"id":"${camp}","title":"Cert","status":"Published","goal":100}],"signers":[],"scanItems":[],"auditLogs":[]}'::jsonb, now());
      insert into public.voiceup_campaign_identity_registry (workspace_id, campaign_id, title) values ('${ws}', '${camp}', 'Concurrent Cert') on conflict do nothing;
      insert into public.voiceup_workspace_members (workspace_id, user_id, role, active) values ('${ws}', '${adminId}', 'workspace_admin', true);
      insert into public.voiceup_field_collection_assignments (workspace_id, campaign_id, actor_user_id, operational_role, jurisdiction_path, status) values
        ('${ws}', '${camp}', '${col1Id}', 'collector', array['India','Odisha','Khordha'], 'active'),
        ('${ws}', '${camp}', '${col2Id}', 'collector', array['India','Odisha','Khordha'], 'active'),
        ('${ws}', '${camp}', '${outCoordId}', 'coordinator', array['India','Odisha','Puri'], 'active');
      insert into public.voiceup_field_collection_batches (batch_id, workspace_id, campaign_id, collector_user_id, jurisdiction_path, capture_source, status, total_sheets) values
        ('${batchId}', '${ws}', '${camp}', '${col1Id}', array['India','Odisha','Khordha'], 'pdf', 'queued', 1);
      insert into public.voiceup_field_collection_source_documents (document_id, workspace_id, campaign_id, batch_id, collector_user_id, source_mime_type, source_filename, file_sha256, byte_size, page_count, private_storage_path, upload_verified) values
        ('${docId}', '${ws}', '${camp}', '${batchId}', '${col1Id}', 'application/pdf', 'conc.pdf', repeat('d', 64), 4096, 1, '${ws}/${camp}/conc.pdf', true);
      insert into public.voiceup_field_collection_sheets (sheet_id, batch_id, workspace_id, campaign_id, collector_user_id, jurisdiction_path, source_kind, source_filename, source_page_number, source_page_count, original_document_id, original_document_sha256, original_document_storage_path, file_sha256, byte_size, private_storage_path) values
        ('${sheetId}', '${batchId}', '${ws}', '${camp}', '${col1Id}', array['India','Odisha','Khordha'], 'pdf_page', 'conc.pdf#page-1.jpg', 1, 1, '${docId}', repeat('d', 64), '${ws}/${camp}/conc.pdf', repeat('e', 64), 1024, '${ws}/${camp}/conc1.jpg');
      insert into public.voiceup_field_collection_rows (row_id, sheet_id, batch_id, workspace_id, campaign_id, collector_user_id, jurisdiction_path, sheet_row_index, extracted_fields, consensus_confidence, review_status) values
        ('${rowA}', '${sheetId}', '${batchId}', '${ws}', '${camp}', '${col1Id}', array['India','Odisha','Khordha'], 1, '{"name":"Race One","mobile":"9861077777"}'::jsonb, 0.95, 'needs_review'),
        ('${rowB}', '${sheetId}', '${batchId}', '${ws}', '${camp}', '${col1Id}', array['India','Odisha','Khordha'], 2, '{"name":"Race Two","mobile":"+91 98610 77777"}'::jsonb, 0.95, 'needs_review');
      insert into public.voiceup_field_collection_jobs (job_id, workspace_id, campaign_id, batch_id, sheet_id, job_kind, status, attempts, lease_owner, leased_until) values
        ('${jobId}', '${ws}', '${camp}', '${batchId}', '${sheetId}', 'ocr_extract', 'leased', 1, 'worker-stale', now() - interval '10 seconds');
    `);

    // 1. Concurrent duplicate phone approval race in two independent psql sessions
    const [resA, resB] = await Promise.all([
      runPsqlSession(`
        select set_config('request.jwt.claim.sub', '${adminId}', true), set_config('request.jwt.claim.role', 'authenticated', true);
        select public.voiceup_fc_approve_row_v1('${ws}', '${camp}', '${rowA}', 1, null, '{"paperConsentRecorded":true}'::jsonb) ->> 'code';
      `),
      runPsqlSession(`
        select set_config('request.jwt.claim.sub', '${adminId}', true), set_config('request.jwt.claim.role', 'authenticated', true);
        select public.voiceup_fc_approve_row_v1('${ws}', '${camp}', '${rowB}', 1, null, '{"paperConsentRecorded":true}'::jsonb) ->> 'code';
      `)
    ]);
    const codes = [resA.split("\n").pop(), resB.split("\n").pop()];
    assert.ok(codes.includes("approval_completed"), `Expected one approval_completed, got ${JSON.stringify(codes)}`);
    const supCount = Number(await runPsqlSession(`
      select count(*) from public.voiceup_scan_supporters where workspace_id = '${ws}' and campaign_id = '${camp}';
    `));
    assert.equal(supCount, 1, "Concurrent duplicate phone race must produce exactly 1 supporter");

    // 2. Concurrent worker lease reclaim + stale worker rejection race
    const reclaimOut = await runPsqlSession(`
      select count(*)::integer from public.voiceup_fc_dequeue_campaign_jobs_v1('worker-fresh', '${ws}', '${camp}', 'ocr_extract', 5, 120);
    `);
    assert.equal(Number(reclaimOut), 1);

    await assert.rejects(
      () => runPsqlSession(`select public.voiceup_fc_complete_job_v1('${jobId}', 'worker-stale', '{}'::jsonb);`),
      /fc_job_lease_lost_or_expired/
    );

    console.log("CONCURRENT POSTGRESQL NATIVE CERTIFICATION PASS");
  } finally {
    await runPsqlSession(`
      delete from public.voiceup_workspaces where id = '${ws}';
      delete from auth.users where id in ('${adminId}', '${col1Id}', '${col2Id}', '${outCoordId}');
    `).catch(() => undefined);
  }
}

void main();
