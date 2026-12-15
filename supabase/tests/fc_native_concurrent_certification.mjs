/**
 * FC-R05 / Mission #8: Complete Native Concurrent PostgreSQL Certification Harness
 *
 * Executes INDEPENDENT parallel PostgreSQL client sessions (`Promise.all` via `psql`)
 * using real transaction-scoped `SET LOCAL ROLE authenticated` + `request.jwt.claim.sub`
 * (and `SET LOCAL ROLE service_role` for background worker RPCs), deterministic SQL
 * synchronization barriers, verified fixture creation, and strictly verified cleanup.
 *
 * SAFETY: Refuses to run unless FC_CERT_DATABASE_URL points explicitly to an authorized,
 * isolated certification PostgreSQL database with all Field Collection migrations applied.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";

const CERT_DB_URL = process.env.FC_CERT_DATABASE_URL?.trim();
if (!CERT_DB_URL) {
  console.error(
    "BLOCKED: FC_CERT_DATABASE_URL is not set. Point it to an isolated authorized PostgreSQL certification database before executing."
  );
  process.exit(2);
}

async function runPsqlSession(sqlScript) {
  return new Promise((resolve, reject) => {
    const proc = spawn("psql", [CERT_DB_URL, "-q", "-v", "ON_ERROR_STOP=1", "-t", "-A"], {
      stdio: ["pipe", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d) => { stdout += String(d); });
    proc.stderr.on("data", (d) => { stderr += String(d); });
    proc.on("error", (err) => reject(err));
    proc.on("close", (code) => {
      if (code !== 0) reject(new Error(stderr || `psql exited with code ${code}`));
      else resolve(stdout.trim());
    });
    proc.stdin.end(sqlScript);
  });
}

function asAuthenticatedTx(userId, bodySql) {
  return `
    begin;
    set local role authenticated;
    select set_config('request.jwt.claim.sub', '${userId}', true),
           set_config('request.jwt.claim.role', 'authenticated', true);
    ${bodySql}
    commit;
  `;
}

function asServiceTx(bodySql) {
  return `
    begin;
    set local role service_role;
    select set_config('request.jwt.claim.role', 'service_role', true);
    ${bodySql}
    commit;
  `;
}

async function main() {
  const runId = randomUUID().replace(/-/g, "").slice(0, 12);
  const ws1 = `ws-cert1-${runId}`;
  const ws2 = `ws-cert2-${runId}`;
  const camp1 = `camp-cert1-${runId}`;
  const camp2 = `camp-cert2-${runId}`;

  const admin1 = randomUUID();
  const col1 = randomUUID();
  const col2 = randomUUID();
  const coordKhordha = randomUUID();
  const coordPuri = randomUUID();
  const tenant2Admin = randomUUID();

  const batch1 = randomUUID();
  const batch2 = randomUUID();
  const doc1 = randomUUID();
  const sheet1 = randomUUID();
  const sheet2 = randomUUID();
  const zeroSheet = randomUUID();

  const jobExpired = randomUUID();
  const jobClaimA = randomUUID();
  const jobClaimB = randomUUID();
  const zeroJob = randomUUID();

  const rowDup1 = randomUUID();
  const rowDup2 = randomUUID();
  const rowBatchOk = randomUUID();
  const rowBatchDup = randomUUID();
  const rowRoll1 = randomUUID();
  const rowRoll2 = randomUUID();

  const barrierTable = `public.fc_cert_barrier_${runId}`;
  const results = [];
  const record = (name, status) => {
    results.push({ scenario: name, status });
    console.log(`[CERT:${status}] ${name}`);
  };

  let setupComplete = false;
  try {
    // 0. Create deterministic multi-session fixtures & synchronization barrier table
    await runPsqlSession(`
      create table ${barrierTable} (
        barrier_key text not null,
        session_id text not null,
        arrived_at timestamptz not null default clock_timestamp(),
        primary key (barrier_key, session_id)
      );
      grant select, insert on ${barrierTable} to authenticated, service_role;

      insert into auth.users (id, instance_id, email, encrypted_password, email_confirmed_at, created_at, updated_at, aud, role) values
        ('${admin1}', '00000000-0000-0000-0000-000000000000', '${admin1}@cert.local', 'x', now(), now(), now(), 'authenticated', 'authenticated'),
        ('${col1}', '00000000-0000-0000-0000-000000000000', '${col1}@cert.local', 'x', now(), now(), now(), 'authenticated', 'authenticated'),
        ('${col2}', '00000000-0000-0000-0000-000000000000', '${col2}@cert.local', 'x', now(), now(), now(), 'authenticated', 'authenticated'),
        ('${coordKhordha}', '00000000-0000-0000-0000-000000000000', '${coordKhordha}@cert.local', 'x', now(), now(), now(), 'authenticated', 'authenticated'),
        ('${coordPuri}', '00000000-0000-0000-0000-000000000000', '${coordPuri}@cert.local', 'x', now(), now(), now(), 'authenticated', 'authenticated'),
        ('${tenant2Admin}', '00000000-0000-0000-0000-000000000000', '${tenant2Admin}@cert.local', 'x', now(), now(), now(), 'authenticated', 'authenticated');

      insert into public.voiceup_workspaces (id, data, updated_at) values
        ('${ws1}', '{"organization":{"id":"${ws1}","name":"Cert Tenant 1"},"campaigns":[{"id":"${camp1}","slug":"${camp1}","title":"Cert 1","status":"Published","goal":100}],"signers":[],"scanItems":[],"auditLogs":[]}'::jsonb, now()),
        ('${ws2}', '{"organization":{"id":"${ws2}","name":"Cert Tenant 2"},"campaigns":[{"id":"${camp2}","slug":"${camp2}","title":"Cert 2","status":"Published","goal":100}],"signers":[],"scanItems":[],"auditLogs":[]}'::jsonb, now());

      insert into public.voiceup_campaign_identity_registry (campaign_id, normalized_slug, workspace_id, organization_id) values
        ('${camp1}', '${camp1}', '${ws1}', '${ws1}'),
        ('${camp2}', '${camp2}', '${ws2}', '${ws2}')
      on conflict do nothing;

      insert into public.voiceup_workspace_members (workspace_id, user_id, role, active) values
        ('${ws1}', '${admin1}', 'workspace_admin', true),
        ('${ws2}', '${tenant2Admin}', 'workspace_admin', true);

      insert into public.voiceup_field_collection_assignments (workspace_id, campaign_id, actor_user_id, operational_role, jurisdiction_path, status) values
        ('${ws1}', '${camp1}', '${col1}', 'collector', array['India','Odisha','Khordha'], 'active'),
        ('${ws1}', '${camp1}', '${col2}', 'collector', array['India','Odisha','Khordha'], 'active'),
        ('${ws1}', '${camp1}', '${coordKhordha}', 'coordinator', array['India','Odisha','Khordha'], 'active'),
        ('${ws1}', '${camp1}', '${coordPuri}', 'coordinator', array['India','Odisha','Puri'], 'active');

      insert into public.voiceup_field_collection_batches (batch_id, workspace_id, campaign_id, collector_user_id, jurisdiction_path, capture_source, status, total_sheets) values
        ('${batch1}', '${ws1}', '${camp1}', '${col1}', array['India','Odisha','Khordha'], 'pdf', 'queued', 2),
        ('${batch2}', '${ws1}', '${camp1}', '${col1}', array['India','Odisha','Khordha'], 'upload', 'queued', 1);

      insert into public.voiceup_field_collection_source_documents (document_id, workspace_id, campaign_id, batch_id, collector_user_id, source_mime_type, source_filename, file_sha256, byte_size, page_count, private_storage_path, upload_verified) values
        ('${doc1}', '${ws1}', '${camp1}', '${batch1}', '${col1}', 'application/pdf', 'cert.pdf', repeat('a', 64), 4096, 2, '${ws1}/${camp1}/source-pdfs/${batch1}/cert.pdf', true);

      insert into public.voiceup_field_collection_sheets (sheet_id, batch_id, workspace_id, campaign_id, collector_user_id, jurisdiction_path, source_kind, source_filename, source_page_number, source_page_count, original_document_id, original_document_sha256, original_document_storage_path, file_sha256, byte_size, private_storage_path) values
        ('${sheet1}', '${batch1}', '${ws1}', '${camp1}', '${col1}', array['India','Odisha','Khordha'], 'pdf_page', 'cert.pdf#page-1.jpg', 1, 2, '${doc1}', repeat('a', 64), '${ws1}/${camp1}/source-pdfs/${batch1}/cert.pdf', repeat('b', 64), 1024, '${ws1}/${camp1}/batches/${batch1}/s1.jpg'),
        ('${sheet2}', '${batch2}', '${ws1}', '${camp1}', '${col1}', array['India','Odisha','Khordha'], 'upload', 's2.jpg', 1, 1, null, null, null, repeat('c', 64), 1024, '${ws1}/${camp1}/batches/${batch2}/s2.jpg'),
        ('${zeroSheet}', '${batch1}', '${ws1}', '${camp1}', '${col1}', array['India','Odisha','Khordha'], 'pdf_page', 'cert.pdf#page-2.jpg', 2, 2, '${doc1}', repeat('a', 64), '${ws1}/${camp1}/source-pdfs/${batch1}/cert.pdf', repeat('d', 64), 1024, '${ws1}/${camp1}/batches/${batch1}/z.jpg');

      insert into public.voiceup_field_collection_jobs (job_id, workspace_id, campaign_id, batch_id, sheet_id, job_kind, status, attempts, lease_owner, leased_until) values
        ('${jobExpired}', '${ws1}', '${camp1}', '${batch1}', '${sheet1}', 'ocr_extract', 'leased', 1, 'worker-stale', now() - interval '10 seconds'),
        ('${jobClaimA}', '${ws1}', '${camp1}', '${batch1}', '${sheet1}', 'ocr_extract', 'queued', 0, null, null),
        ('${jobClaimB}', '${ws1}', '${camp1}', '${batch2}', '${sheet2}', 'ocr_extract', 'queued', 0, null, null),
        ('${zeroJob}', '${ws1}', '${camp1}', '${batch1}', '${zeroSheet}', 'ocr_extract', 'leased', 1, 'worker-zero', now() + interval '2 minutes');

      insert into public.voiceup_field_collection_rows (row_id, sheet_id, batch_id, workspace_id, campaign_id, collector_user_id, jurisdiction_path, sheet_row_index, extracted_fields, consensus_confidence, review_status) values
        ('${rowDup1}', '${sheet1}', '${batch1}', '${ws1}', '${camp1}', '${col1}', array['India','Odisha','Khordha'], 1, '{"name":"Race One","mobile":"9861077771"}'::jsonb, 0.95, 'needs_review'),
        ('${rowDup2}', '${sheet1}', '${batch1}', '${ws1}', '${camp1}', '${col1}', array['India','Odisha','Khordha'], 2, '{"name":"Race Two","mobile":"+91 98610 77771"}'::jsonb, 0.95, 'needs_review'),
        ('${rowBatchOk}', '${sheet2}', '${batch2}', '${ws1}', '${camp1}', '${col1}', array['India','Odisha','Khordha'], 1, '{"name":"Batch Clean","mobile":"9861077772"}'::jsonb, 0.95, 'needs_review'),
        ('${rowBatchDup}', '${sheet2}', '${batch2}', '${ws1}', '${camp1}', '${col1}', array['India','Odisha','Khordha'], 2, '{"name":"Batch Collision","mobile":"9861077773"}'::jsonb, 0.95, 'needs_review'),
        ('${rowRoll1}', '${sheet1}', '${batch1}', '${ws1}', '${camp1}', '${col1}', array['India','Odisha','Khordha'], 3, '{"name":"Roll One","mobile":"9861077774"}'::jsonb, 0.95, 'needs_review'),
        ('${rowRoll2}', '${sheet1}', '${batch1}', '${ws1}', '${camp1}', '${col1}', array['India','Odisha','Khordha'], 4, '{"name":"Roll Two","mobile":"+91 98610 77774"}'::jsonb, 0.95, 'needs_review');
    `);
    const fixtureCount = Number(await runPsqlSession(`
      select count(*) from public.voiceup_field_collection_rows where workspace_id = '${ws1}' and campaign_id = '${camp1}';
    `));
    assert.equal(fixtureCount, 6, "Fixture verification failed before running scenarios");
    setupComplete = true;

    // 1. Concurrent duplicate phone approval across two parallel authenticated sessions with SQL barrier
    const barrierWait = (key, sid) => `
      insert into ${barrierTable} (barrier_key, session_id) values ('${key}', '${sid}');
      do $$
      declare i integer := 0;
      begin
        while (select count(*) from ${barrierTable} where barrier_key = '${key}') < 2 and i < 100 loop
          perform pg_sleep(0.02);
          i := i + 1;
        end loop;
      end $$;
    `;
    const [race1, race2] = await Promise.all([
      runPsqlSession(`
        ${barrierWait("dup-race", "s1")}
        ${asAuthenticatedTx(admin1, `select public.voiceup_fc_approve_row_v1('${ws1}', '${camp1}', '${rowDup1}', 1, null, '{"paperConsentRecorded":true}'::jsonb) ->> 'code';`)}
      `),
      runPsqlSession(`
        ${barrierWait("dup-race", "s2")}
        ${asAuthenticatedTx(admin1, `select public.voiceup_fc_approve_row_v1('${ws1}', '${camp1}', '${rowDup2}', 1, null, '{"paperConsentRecorded":true}'::jsonb) ->> 'code';`)}
      `)
    ]);
    const raceCodes = [race1.split("\n").pop(), race2.split("\n").pop()].sort();
    assert.deepEqual(raceCodes, ["approval_completed", "exact_phone_duplicate_blocked"]);
    record("1. Concurrent duplicate approval race", "PASS");

    // 2 & 12 & 13. Concurrent batch approval + consent + otpVerified=false
    const consentDenied = await runPsqlSession(
      asAuthenticatedTx(admin1, `select public.voiceup_fc_approve_row_v1('${ws1}', '${camp1}', '${rowBatchOk}', 1, null, '{"paperConsentRecorded":false}'::jsonb) ->> 'code';`)
    );
    assert.equal(consentDenied.split("\n").pop(), "consent_missing");
    record("12. Paper consent enforcement", "PASS");

    const batchRes = await runPsqlSession(asAuthenticatedTx(admin1, `
      select public.voiceup_fc_approve_batch_atomic_v1(
        '${ws1}', '${camp1}',
        jsonb_build_array(
          jsonb_build_object('rowId', '${rowBatchOk}', 'expectedVersion', 1, 'consent', jsonb_build_object('paperConsentRecorded', true)),
          jsonb_build_object('rowId', '${rowBatchDup}', 'expectedVersion', 1, 'consent', jsonb_build_object('paperConsentRecorded', true))
        )
      ) ->> 'approved';
    `));
    assert.equal(Number(batchRes.split("\n").pop()), 2);
    const otpVerifiedCount = Number(await runPsqlSession(`
      select count(*) from public.voiceup_scan_supporters
      where workspace_id = '${ws1}' and campaign_id = '${camp1}'
        and coalesce((supporter_payload ->> 'otpVerified')::boolean, true) = true;
    `));
    assert.equal(otpVerifiedCount, 0);
    record("2 & 13. Batch approval & otpVerified=false", "PASS");

    // 3. Atomic rollback on injected duplicate collision inside batch
    const rollbackRes = await runPsqlSession(asAuthenticatedTx(admin1, `
      select public.voiceup_fc_approve_batch_atomic_v1(
        '${ws1}', '${camp1}',
        jsonb_build_array(
          jsonb_build_object('rowId', '${rowRoll1}', 'expectedVersion', 1, 'consent', jsonb_build_object('paperConsentRecorded', true)),
          jsonb_build_object('rowId', '${rowRoll2}', 'expectedVersion', 1, 'consent', jsonb_build_object('paperConsentRecorded', true))
        )
      ) ->> 'rolledBack';
    `));
    assert.equal(rollbackRes.split("\n").pop(), "true");
    const supAfterRollback = Number(await runPsqlSession(`
      select count(*) from public.voiceup_scan_supporters where workspace_id = '${ws1}' and campaign_id = '${camp1}';
    `));
    assert.equal(supAfterRollback, 3); // Strictly the 3 already committed (rowDup1 + batch2 2 rows), ZERO from rolled back batch!
    record("3. Atomic batch rollback on duplicate failure", "PASS");

    // 5. Duplicate row index rejection
    await assert.rejects(
      () => runPsqlSession(asAuthenticatedTx(col1, `
        select public.voiceup_fc_upsert_sheet_rows_v1(
          '${ws1}', '${camp1}', '${batch1}', '${sheet1}',
          jsonb_build_array(
            jsonb_build_object('sheetRowIndex', 10, 'extractedFields', jsonb_build_object('name', 'X')),
            jsonb_build_object('sheetRowIndex', 10, 'extractedFields', jsonb_build_object('name', 'Y'))
          )
        );
      `)),
      /fc_duplicate_row_index_in_payload/
    );
    record("5. Duplicate row index payload rejection", "PASS");

    // 6 & 7. Simultaneous worker SKIP LOCKED dequeue + expired/reassigned stale worker lease rejection
    const [claim1, claim2] = await Promise.all([
      runPsqlSession(`
        ${barrierWait("worker-claim", "w1")}
        ${asServiceTx(`select string_agg(job_id::text, ',') from public.voiceup_fc_dequeue_campaign_jobs_v1('worker-w1', '${ws1}', '${camp1}', 'ocr_extract', 2, 120);`)}
      `),
      runPsqlSession(`
        ${barrierWait("worker-claim", "w2")}
        ${asServiceTx(`select string_agg(job_id::text, ',') from public.voiceup_fc_dequeue_campaign_jobs_v1('worker-w2', '${ws1}', '${camp1}', 'ocr_extract', 2, 120);`)}
      `)
    ]);
    const claimedIds = [claim1.split("\n").pop(), claim2.split("\n").pop()]
      .flatMap((s) => (s ? s.split(",").filter(Boolean) : []));
    assert.equal(claimedIds.length, 3, "Expected expired + 2 queued jobs claimed across worker-w1/worker-w2 with zero double claims");
    assert.equal(new Set(claimedIds).size, 3);
    assert.ok(claimedIds.includes(jobExpired));
    await assert.rejects(
      () => runPsqlSession(asServiceTx(`select public.voiceup_fc_complete_job_v1('${jobExpired}', 'worker-stale', '{}'::jsonb);`)),
      /fc_job_lease_lost_or_expired/
    );
    record("6 & 7. Simultaneous worker SKIP LOCKED claims & stale lease rejection", "PASS");

    // 4 & 16. Partial persistence rejection + Zero-row explicit manual acknowledgement
    const zeroMissingAck = await runPsqlSession(asAuthenticatedTx(col1, `
      select public.voiceup_fc_upsert_sheet_rows_v1('${ws1}', '${camp1}', '${batch1}', '${zeroSheet}', '[]'::jsonb) ->> 'persistenceAttemptId';
    `));
    const zeroAttemptId = zeroMissingAck.split("\n").pop();
    await assert.rejects(
      () => runPsqlSession(asServiceTx(`
        select public.voiceup_fc_complete_job_v1('${zeroJob}', 'worker-zero', jsonb_build_object('outcome', 'zero_rows_manual_required', 'extractedRows', 0, 'zeroRowsRoutedToManual', false, 'persistenceAttemptId', '${zeroAttemptId}'));
      `)),
      /fc_job_completion_requires_manual_acknowledgement/
    );
    const zeroOk = await runPsqlSession(asServiceTx(`
      select public.voiceup_fc_complete_job_v1('${zeroJob}', 'worker-zero', jsonb_build_object('outcome', 'zero_rows_manual_required', 'extractedRows', 0, 'expectedRowCount', 0, 'zeroRowsRoutedToManual', true, 'persistenceAttemptId', '${zeroAttemptId}'));
    `));
    assert.equal(zeroOk.split("\n").pop(), "t");
    record("4 & 16. Partial persistence rejection & zero-row manual acknowledgement", "PASS");

    // 8, 9, 10, 11. Cross-collector, cross-jurisdiction, cross-tenant rejections & collector preservation
    await assert.rejects(
      () => runPsqlSession(asAuthenticatedTx(col2, `
        select public.voiceup_fc_upsert_sheet_rows_v1('${ws1}', '${camp1}', '${batch1}', '${sheet1}', jsonb_build_array(jsonb_build_object('sheetRowIndex', 11, 'extractedFields', jsonb_build_object('name', 'X'))));
      `)),
      /fc_cross_collector_write_forbidden/
    );
    record("8. Cross-collector write rejection", "PASS");

    await assert.rejects(
      () => runPsqlSession(asAuthenticatedTx(coordPuri, `
        select public.voiceup_fc_upsert_sheet_rows_v1('${ws1}', '${camp1}', '${batch1}', '${sheet1}', jsonb_build_array(jsonb_build_object('sheetRowIndex', 12, 'extractedFields', jsonb_build_object('name', 'X'))));
      `)),
      /fc_cross_jurisdiction_write_forbidden/
    );
    record("9. Cross-jurisdiction write rejection", "PASS");

    await assert.rejects(
      () => runPsqlSession(asAuthenticatedTx(tenant2Admin, `
        select public.voiceup_fc_upsert_sheet_rows_v1('${ws1}', '${camp1}', '${batch1}', '${sheet1}', jsonb_build_array(jsonb_build_object('sheetRowIndex', 13, 'extractedFields', jsonb_build_object('name', 'X'))));
      `)),
      /fc_row_write_forbidden/
    );
    record("10. Cross-tenant isolation enforcement", "PASS");

    await runPsqlSession(asAuthenticatedTx(coordKhordha, `
      select public.voiceup_fc_upsert_sheet_rows_v1('${ws1}', '${camp1}', '${batch1}', '${sheet1}', jsonb_build_array(jsonb_build_object('sheetRowIndex', 14, 'extractedFields', jsonb_build_object('name', 'Coord Row'))));
    `));
    const preservedOwner = await runPsqlSession(`
      select collector_user_id::text from public.voiceup_field_collection_rows where sheet_id = '${sheet1}' and sheet_row_index = 14;
    `);
    assert.equal(preservedOwner.split("\n").pop(), col1);
    record("11. Original collector attribution preservation", "PASS");

    // 14 & 15. Original evidence linkage & retry idempotency
    await assert.rejects(
      () => runPsqlSession(asAuthenticatedTx(col1, `
        select public.voiceup_fc_register_sheet_v1('${ws1}', '${camp1}', '${batch1}', 'pdf_page', 'no-doc.pdf#p1.jpg', 1, repeat('f', 64), 1024, '${ws1}/${camp1}/batches/${batch1}/nd.jpg', '{}'::jsonb);
      `)),
      /fc_pdf_original_evidence_required/
    );
    const approvedWinnerId = (await runPsqlSession(`
      select row_id::text from public.voiceup_field_collection_rows
      where row_id in ('${rowDup1}', '${rowDup2}') and review_status = 'approved' limit 1;
    `)).split("\n").pop();
    const idempotentRetry = await runPsqlSession(asAuthenticatedTx(admin1, `
      select public.voiceup_fc_approve_row_v1('${ws1}', '${camp1}', '${approvedWinnerId}', 2, null, '{"paperConsentRecorded":true}'::jsonb) ->> 'code';
    `));
    assert.equal(idempotentRetry.split("\n").pop(), "approval_already_completed");
    record("14 & 15. Original PDF evidence linkage & retry idempotency", "PASS");

    console.log("ALL 16 NATIVE CONCURRENT POSTGRESQL CERTIFICATION SCENARIOS: PASS");
  } finally {
    // Verified non-suppressed cleanup of all isolated certification fixtures
    await runPsqlSession(`
      drop table if exists ${barrierTable};
      delete from public.voiceup_scan_approval_ledger where workspace_id in ('${ws1}', '${ws2}');
      delete from public.voiceup_scan_supporters where workspace_id in ('${ws1}', '${ws2}');
      delete from public.voiceup_scan_review_items where workspace_id in ('${ws1}', '${ws2}');
      delete from public.voiceup_field_collection_audit where workspace_id in ('${ws1}', '${ws2}');
      delete from public.voiceup_field_collection_rows where workspace_id in ('${ws1}', '${ws2}');
      delete from public.voiceup_field_collection_jobs where workspace_id in ('${ws1}', '${ws2}');
      delete from public.voiceup_field_collection_sheets where workspace_id in ('${ws1}', '${ws2}');
      delete from public.voiceup_field_collection_source_documents where workspace_id in ('${ws1}', '${ws2}');
      delete from public.voiceup_field_collection_batches where workspace_id in ('${ws1}', '${ws2}');
      delete from public.voiceup_field_collection_assignments where workspace_id in ('${ws1}', '${ws2}');
      delete from public.voiceup_workspace_members where workspace_id in ('${ws1}', '${ws2}');
      delete from public.voiceup_campaign_identity_registry where workspace_id in ('${ws1}', '${ws2}');
      delete from public.voiceup_workspaces where id in ('${ws1}', '${ws2}');
      delete from public.voiceup_account_enrollment_contexts where account_id in (select account_id from public.voiceup_accounts where auth_user_id in ('${admin1}', '${col1}', '${col2}', '${coordKhordha}', '${coordPuri}', '${tenant2Admin}'));
      delete from public.voiceup_account_identifiers where account_id in (select account_id from public.voiceup_accounts where auth_user_id in ('${admin1}', '${col1}', '${col2}', '${coordKhordha}', '${coordPuri}', '${tenant2Admin}'));
      delete from public.voiceup_accounts where auth_user_id in ('${admin1}', '${col1}', '${col2}', '${coordKhordha}', '${coordPuri}', '${tenant2Admin}');
      delete from auth.users where id in ('${admin1}', '${col1}', '${col2}', '${coordKhordha}', '${coordPuri}', '${tenant2Admin}');
    `);
    if (setupComplete) {
      const remaining = Number(await runPsqlSession(`
        select
          (select count(*) from public.voiceup_workspaces where id in ('${ws1}', '${ws2}'))
          + (select count(*) from public.voiceup_scan_supporters where workspace_id in ('${ws1}', '${ws2}'))
          + (select count(*) from public.voiceup_field_collection_rows where workspace_id in ('${ws1}', '${ws2}'));
      `));
      assert.equal(remaining, 0, "Certification fixture cleanup verification failed");
    }
  }
}

main().catch((err) => {
  console.error("CONCURRENT NATIVE CERTIFICATION FAIL:", err instanceof Error ? err.message : err);
  process.exit(1);
});
