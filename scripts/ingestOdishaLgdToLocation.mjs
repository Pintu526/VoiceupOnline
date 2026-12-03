import { createHash as createGraphHash } from "node:crypto";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const expectedProjectRef = "ravweavcfrpiykfgtmbf";
const expectedProjectName = "VoiceUp Development";
const datasetId = "5135d778-a288-4f6a-9a26-26823c4540f5";
const sourceArtifactId = "8a5bed17-cae9-4223-a14a-19eabd2875b4";
const sourceDataset = "india-lgd";
const officialSourceVersion = "lgd-2026-08-27";
const datasetVersion = "lgd-2026-08-27-r2";
const authority = "LGD";
const batchSize = 1000;
const generatedDatasetPath = join(repositoryRoot, "src", "businessOs", "geography", "OdishaLgdGenerated.ts");
const sourceArchivePath = join(repositoryRoot, "data", "lgd-2026-08-27", "LGD-Odisha-National-2026-08-27.zip");
const relativeGeneratedPath = "src/businessOs/geography/OdishaLgdGenerated.ts";
const relativeArchivePath = "data/lgd-2026-08-27/LGD-Odisha-National-2026-08-27.zip";

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function sql(value) {
  if (value === null || value === undefined) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "number") return String(value);
  return `'${String(value).replaceAll("'", "''")}'`;
}

function sqlJson(value) {
  return `${sql(JSON.stringify(value ?? {}))}::jsonb`;
}

function chunks(values, size) {
  const result = [];
  for (let offset = 0; offset < values.length; offset += size) result.push(values.slice(offset, offset + size));
  return result;
}

function requireDevelopmentTarget() {
  const refPath = join(repositoryRoot, "supabase", ".temp", "project-ref");
  const linkedPath = join(repositoryRoot, "supabase", ".temp", "linked-project.json");
  if (!existsSync(refPath) || !existsSync(linkedPath)) {
    throw new Error("Supabase linked-project metadata is unavailable; refusing to run.");
  }
  const ref = readFileSync(refPath, "utf8").trim();
  const linked = JSON.parse(readFileSync(linkedPath, "utf8"));
  if (ref !== expectedProjectRef || linked.ref !== expectedProjectRef || linked.name !== expectedProjectName) {
    throw new Error(`Refusing to run against non-Development project '${ref}' / '${linked.name ?? "unknown"}'.`);
  }
}

function runSql(sqlText, label, tempDirectory) {
  const sqlPath = join(tempDirectory, `${label}.sql`);
  writeFileSync(sqlPath, sqlText, "utf8");
  try {
    return execFileSync(
      process.platform === "win32" ? "supabase.cmd" : "supabase",
      ["db", "query", "--linked", "--output", "json", "--file", sqlPath],
      {
        cwd: repositoryRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        maxBuffer: 16 * 1024 * 1024,
        shell: process.platform === "win32"
      }
    );
  } catch (error) {
    const stdout = error?.stdout?.toString() ?? "";
    const stderr = error?.stderr?.toString() ?? "";
    throw new Error(`${label} failed. SQL evidence retained at ${sqlPath}\n${stdout}\n${stderr}`.trim());
  }
}

function stagedRowCount(table, tempDirectory, label) {
  const output = runSql(
    `select count(*)::integer as row_count from location.${table} where dataset_id = ${sql(datasetId)}::uuid;`,
    label,
    tempDirectory
  );
  const match = output.match(/"row_count":\s*(\d+)/u);
  if (!match) throw new Error(`Could not read staged ${table} row count.`);
  return Number(match[1]);
}

function resumableBatchStart(existingCount, expectedCount, totalBatches) {
  if (existingCount > expectedCount) throw new Error(`Staged row count ${existingCount} exceeds expected ${expectedCount}.`);
  // Replay idempotent batches rather than trusting counts as identity evidence.
  return 0;
}

function normalize(value) {
  return String(value ?? "").normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ");
}

function parentageStatus(node) {
  if (node.kind !== "gram_panchayat") return "not_applicable";
  const status = node.metadata?.blockRelationshipStatus;
  if (status === "supported" || status === "ambiguous" || status === "unresolved") return status;
  throw new Error(`Gram Panchayat ${node.id} has no recognized blockRelationshipStatus.`);
}

function relationshipType(node) {
  return node.metadata?.blockRelationshipStatus === "district_containment"
    ? "official_containment"
    : "administrative_parent";
}

function validateInput(dataset) {
  const levelCounts = Object.fromEntries(dataset.nodes.map((node) => node.level).reduce((counts, level) => {
    counts.set(level, (counts.get(level) ?? 0) + 1);
    return counts;
  }, new Map()));
  const expectedLevels = {
    country: 1,
    state: 1,
    district: 30,
    block: 314,
    local_body: 7253,
    village: 51800,
    ward: 2119
  };
  if (dataset.nodes.length !== 61518 || JSON.stringify(levelCounts) !== JSON.stringify(expectedLevels)) {
    throw new Error(`Unexpected canonical counts: ${JSON.stringify({ total: dataset.nodes.length, levelCounts })}`);
  }
  const ids = new Set();
  const nodesById = new Map();
  for (const node of dataset.nodes) {
    if (ids.has(node.id)) throw new Error(`Duplicate canonical nodeId '${node.id}'.`);
    ids.add(node.id);
    nodesById.set(node.id, node);
    if (!node.code) throw new Error(`Official code is missing for '${node.id}'.`);
    if (node.parentId && (!nodesById.has(node.parentId) && !dataset.nodes.some((candidate) => candidate.id === node.parentId))) {
      throw new Error(`Missing explicit parent '${node.parentId}' for '${node.id}'.`);
    }
    if (node.parentId === node.id) throw new Error(`Self parent relationship '${node.id}'.`);
  }
  const gpStatusCounts = dataset.nodes
    .filter((node) => node.kind === "gram_panchayat")
    .reduce((counts, node) => {
      const status = parentageStatus(node);
      counts.set(status, (counts.get(status) ?? 0) + 1);
      if ((status === "ambiguous" || status === "unresolved") && node.parentId) {
        throw new Error(`Unsupported GP '${node.id}' unexpectedly has a parent.`);
      }
      return counts;
    }, new Map());
  for (const [status, expected] of Object.entries({ supported: 6736, ambiguous: 47, unresolved: 11 })) {
    if (gpStatusCounts.get(status) !== expected) throw new Error(`Expected ${expected} ${status} GPs.`);
  }
  const originalRelationshipCount = dataset.nodes.filter((node) => node.parentId).length;

  if (originalRelationshipCount !== 61429) {
    throw new Error(`Expected 61,429 original relationships, received ${originalRelationshipCount}.`);
  }

  const administrativeRelationshipCount =
    officialAdministrativeEdges(dataset.nodes).length;

  const relationshipCount =
    originalRelationshipCount + administrativeRelationshipCount;

  if (relationshipCount !== 68223) {
    throw new Error(`Expected 68,223 combined relationships, received ${relationshipCount}.`);
  }

  return { expectedLevels, relationshipCount };
}

function nodeRows(nodes, generatedChecksum) {
  return nodes.map((node) => {
    const sourceMetadata = {
      authority,
      sourceDataset,
      sourceDatasetVersion: officialSourceVersion,
      sourceId: node.sourceId,
      countryCode: node.countryCode,
      generatedArtifact: relativeGeneratedPath,
      generatedArtifactSha256: generatedChecksum,
      metadata: node.metadata ?? {}
    };
    return `(${sql(datasetId)}, ${sql(node.id)}, ${sql(node.code ?? null)}, ${sql(node.level)}, ${sql(node.kind)}, ${sql(node.name)}, ${sql(normalize(node.name))}, ${sqlJson(sourceMetadata)}, ${sql(parentageStatus(node))}, ${sql(node.active !== false)})`;
  });
}

function officialAdministrativeEdges(nodes) {
  const samitis = new Map();

  for (const node of nodes) {
    if (node.kind !== "panchayat_samiti") continue;

    const code = String(node.code ?? "").trim();

    if (!code || samitis.has(code)) {
      throw new Error(`Invalid or duplicate Panchayat Samiti code: ${code}`);
    }

    samitis.set(code, node);
  }

  if (samitis.size !== 314) {
    throw new Error("Expected 314 Panchayat Samitis.");
  }

  const edges = [];

  for (const node of nodes) {
    if (node.kind !== "gram_panchayat") continue;

    const code = String(
      node.metadata?.officialPanchayatSamitiCode ?? ""
    ).trim();

    const parent = samitis.get(code);

    if (!parent || parent.id === node.id) {
      throw new Error(`Invalid official parent for ${node.id}`);
    }

    edges.push({
      childNodeId: node.id,
      parentNodeId: parent.id,
      relationshipType: "administrative_parent",
      officialParentCode: code,
      sourceReport: "pri_local_bodies.csv"
    });
  }

  if (edges.length !== 6794) {
    throw new Error("Expected 6,794 official GP relationships.");
  }

  return edges;
}
function relationshipRows(nodes, archiveChecksum) {
  const verifiedGraphTuples = [
    ...nodes.filter(node => node.parentId).map(node => [
      node.id,
      node.parentId,
      node.metadata?.blockRelationshipStatus === "district_containment"
        ? "official_containment"
        : "administrative_parent"
    ]),
    ...officialAdministrativeEdges(nodes).map(edge => [
      edge.childNodeId,
      edge.parentNodeId,
      edge.relationshipType
    ])
  ].map(tuple => JSON.stringify(tuple));

  if (
    verifiedGraphTuples.length !== 68223 ||
    new Set(verifiedGraphTuples).size !== 68223
  ) {
    throw new Error("Relationship graph cardinality mismatch.");
  }

  const actualGraphChecksum = createGraphHash("sha256")
    .update(verifiedGraphTuples.sort().join("\n"), "utf8")
    .digest("hex");

  const expectedGraphChecksum =
    "a661d64f4c6dc64210943037c8ae35f6b7aef91aa4b453111a58409c9b24431c";

  if (actualGraphChecksum !== expectedGraphChecksum) {
    throw new Error(
      `Relationship graph checksum mismatch: ${actualGraphChecksum}`
    );
  }
  const originalEdges = nodes
    .filter((node) => node.parentId)
    .map((node) => ({
      childNodeId: node.id,
      parentNodeId: node.parentId,
      relationshipType: relationshipType(node),
      sourceMetadata: node.metadata ?? {}
    }));

  if (originalEdges.length !== 61429) {
    throw new Error("Original relationship count changed.");
  }

  const administrativeEdges = officialAdministrativeEdges(nodes);
  const edges = [...originalEdges, ...administrativeEdges];

  const unique = new Set();

  for (const edge of edges) {
    const key = JSON.stringify([
      edge.childNodeId,
      edge.parentNodeId,
      edge.relationshipType
    ]);

    if (unique.has(key)) {
      throw new Error(`Duplicate relationship: ${key}`);
    }

    unique.add(key);
  }

  if (edges.length !== 68223) {
    throw new Error("Expected 68,223 combined relationships.");
  }

  return edges.map((edge) => {
    const evidence = {
      authority,
      sourceDataset,
      sourceDatasetVersion: officialSourceVersion,
      sourceArtifact: relativeArchivePath,
      sourceArtifactSha256: archiveChecksum,
      childNodeId: edge.childNodeId,
      parentNodeId: edge.parentNodeId,
      relationshipType: edge.relationshipType,
      sourceMetadata: edge.sourceMetadata ?? {},
      ...(edge.officialParentCode ? {
        officialParentCode: edge.officialParentCode,
        sourceReport: edge.sourceReport
      } : {})
    };

    return `(${sql(datasetId)}, ${sql(edge.childNodeId)}, ${sql(edge.parentNodeId)}, ${sql(edge.relationshipType)}, ${sql(sourceArtifactId)}, ${sqlJson(evidence)})`;
  });
}

function setupSql(generatedChecksum, archiveChecksum) {
  const provenance = {
    canonicalDatasetVersion: datasetVersion,
    derivedFromDatasetId: "b738f479-3c7b-4f8d-8e13-a9a9d11133a0",
    revisionReason: "official_gp_samiti_relationship_enrichment",
    expectedRelationshipGraphSha256: "a661d64f4c6dc64210943037c8ae35f6b7aef91aa4b453111a58409c9b24431c",
    relationshipGraphChecksumAlgorithm: "sha256",
    relationshipGraphSerialization: "sorted-json-tuples-child-parent-type-lf-utf8-v1",
    expectedCanonicalNodeCount: 61518,
    expectedOriginalRelationshipCount: 61429,
    expectedAdditionalRelationshipCount: 6794,
    expectedCombinedRelationshipCount: 68223,
    expectedLineageCount: 256072,
    expectedMaximumGraphDepth: 4,
    authority,
    sourceDataset,
    sourceDatasetVersion: officialSourceVersion,
    sourceArchive: relativeArchivePath,
    sourceArchiveSha256: archiveChecksum,
    canonicalArtifact: relativeGeneratedPath,
    canonicalArtifactSha256: generatedChecksum,
    generatedAt: "2026-08-27"
  };
  return `begin;
do $$
begin
  if exists (
    select 1 from location.datasets
    where authority = ${sql(authority)} and source_dataset = ${sql(sourceDataset)} and dataset_version = ${sql(datasetVersion)}
      and (id <> ${sql(datasetId)}::uuid or checksum <> ${sql(generatedChecksum)} or status <> 'staged')
  ) then
    raise exception 'Existing LGD Odisha dataset does not match the staged ingestion identity.';
  end if;
  if exists (
    select 1 from location.dataset_releases release
    join location.datasets dataset on dataset.id = release.dataset_id
    where dataset.authority = ${sql(authority)} and dataset.source_dataset = ${sql(sourceDataset)} and dataset.dataset_version = ${sql(datasetVersion)}
      and release.is_active
  ) then
    raise exception 'Refusing to ingest an active dataset release.';
  end if;
end $$;

insert into location.datasets (
  id, authority, source_dataset, dataset_version, effective_date, checksum_algorithm, checksum, status, provenance
) values (
  ${sql(datasetId)}::uuid, ${sql(authority)}, ${sql(sourceDataset)}, ${sql(datasetVersion)}, date '2026-08-27', 'sha256', ${sql(generatedChecksum)}, 'staged', ${sqlJson(provenance)}
) on conflict (authority, source_dataset, dataset_version) do nothing;

insert into location.source_artifacts (
  id, dataset_id, source_uri, filename, checksum_algorithm, checksum, retrieved_at, provenance
) values (
  ${sql(sourceArtifactId)}::uuid, ${sql(datasetId)}::uuid, ${sql(`repo://${relativeArchivePath}`)}, ${sql(basename(sourceArchivePath))}, 'sha256', ${sql(archiveChecksum)}, timestamptz '2026-08-27T00:00:00Z', ${sqlJson(provenance)}
) on conflict (dataset_id, checksum) do nothing;

do $$
begin
  if not exists (select 1 from location.datasets where id = ${sql(datasetId)}::uuid and status = 'staged') then
    raise exception 'Staged dataset identity was not created.';
  end if;
  if not exists (select 1 from location.source_artifacts where id = ${sql(sourceArtifactId)}::uuid and dataset_id = ${sql(datasetId)}::uuid and checksum = ${sql(archiveChecksum)}) then
    raise exception 'Source artifact identity was not created.';
  end if;
end $$;
commit;`;
}

function verifyPersistedRelationshipGraph(tempDirectory) {
  const output = runSql(
    `select jsonb_build_object(
      'relationship_count', count(*),
      'graph_sha256', encode(
        sha256(
          convert_to(
            coalesce(
              string_agg(
                tuple,
                chr(10) order by tuple collate "C"
              ),
              ''
            ),
            'UTF8'
          )
        ),
        'hex'
      )
    ) as graph_verification
    from (
      select
        '[' ||
        to_json(child_node_id)::text || ',' ||
        to_json(parent_node_id)::text || ',' ||
        to_json(relationship_type)::text ||
        ']' as tuple
      from location.relationships
      where dataset_id = ${sql(datasetId)}::uuid
    ) graph;`,
    "280-persisted-graph-verification",
    tempDirectory
  );

  const count = output.match(/"relationship_count"\s*:\s*(\d+)/u);
  const checksum = output.match(/"graph_sha256"\s*:\s*"([a-f0-9]{64})"/u);

  if (!count || !checksum) {
    throw new Error("Persisted relationship verification response is invalid.");
  }

  if (
    Number(count[1]) !== 68223 ||
    checksum[1] !== "a661d64f4c6dc64210943037c8ae35f6b7aef91aa4b453111a58409c9b24431c"
  ) {
    throw new Error("Persisted relationship graph integrity mismatch.");
  }

  console.log("Persisted relationship graph SHA256: " + checksum[1]);
  console.log("Persisted relationship graph verification passed.");
}

function relationshipGraphGuardSql() {
  return `do $$
begin
  if exists (
    with recursive walk as (
      select child_node_id as descendant,
             parent_node_id as ancestor,
             array[child_node_id, parent_node_id] as path,
             child_node_id = parent_node_id as cycle,
             1 as depth
      from location.relationships
      where dataset_id = ${sql(datasetId)}::uuid

      union all

      select w.descendant,
             r.parent_node_id,
             w.path || r.parent_node_id,
             r.parent_node_id = any(w.path),
             w.depth + 1
      from walk w
      join location.relationships r
        on r.dataset_id = ${sql(datasetId)}::uuid
       and r.child_node_id = w.ancestor
      where not w.cycle and w.depth < 17
    )
    select 1 from walk
    where cycle or depth > 16
  ) then
    raise exception 'Canonical relationship cycle or excessive depth detected.';
  end if;
end $$;`;
}
function lineageSql() {
  return `with recursive derived_lineage as (
  select dataset_id, child_node_id as descendant_node_id, parent_node_id as ancestor_node_id, 1::smallint as depth
  from location.relationships
  where dataset_id = ${sql(datasetId)}::uuid
  union all
  select derived.dataset_id, derived.descendant_node_id, relationship.parent_node_id, (derived.depth + 1)::smallint
  from derived_lineage derived
  join location.relationships relationship
    on relationship.dataset_id = derived.dataset_id
   and relationship.child_node_id = derived.ancestor_node_id
  where derived.depth < 16
)
insert into location.lineage (dataset_id, descendant_node_id, ancestor_node_id, depth)
select dataset_id, descendant_node_id, ancestor_node_id, min(depth)::smallint as depth
from derived_lineage
group by dataset_id, descendant_node_id, ancestor_node_id
on conflict (dataset_id, descendant_node_id, ancestor_node_id) do nothing;`;
}

function validationSql(expectedLevels, relationshipCount) {
  const countCheck = Object.entries(expectedLevels).map(([level, count]) => `
  if (select count(*) from location.nodes where dataset_id = ${sql(datasetId)}::uuid and level = ${sql(level)}) <> ${count} then
    raise exception 'Unexpected ${level} count.';
  end if;`).join("");
  return `do $$
declare lineage_mismatch_count integer;
begin
  if (select count(*) from location.nodes where dataset_id = ${sql(datasetId)}::uuid) <> 61518 then
    raise exception 'Unexpected total canonical node count.';
  end if;${countCheck}
  if (select count(*) from location.relationships where dataset_id = ${sql(datasetId)}::uuid) <> ${relationshipCount} then
    raise exception 'Unexpected explicit relationship count.';
  end if;
  -- Preserve the original block-mapping classifications.
  if (select count(*) from location.nodes where dataset_id = ${sql(datasetId)}::uuid and entity_kind = 'gram_panchayat' and parentage_status = 'supported') <> 6736 then
    raise exception 'Supported GP classification count is invalid.';
  end if;

  if (select count(*) from location.nodes where dataset_id = ${sql(datasetId)}::uuid and entity_kind = 'gram_panchayat' and parentage_status = 'ambiguous') <> 47 then
    raise exception 'Ambiguous GP classification count is invalid.';
  end if;

  if (select count(*) from location.nodes where dataset_id = ${sql(datasetId)}::uuid and entity_kind = 'gram_panchayat' and parentage_status = 'unresolved') <> 11 then
    raise exception 'Unresolved GP classification count is invalid.';
  end if;

  -- Verify supported development-block relationships.
  if (
    select count(*)
    from location.relationships r
    join location.nodes gp on gp.dataset_id = r.dataset_id and gp.node_id = r.child_node_id
    join location.nodes parent on parent.dataset_id = r.dataset_id and parent.node_id = r.parent_node_id
    where r.dataset_id = ${sql(datasetId)}::uuid
      and gp.entity_kind = 'gram_panchayat'
      and gp.parentage_status = 'supported'
      and parent.entity_kind = 'development_block'
      and r.relationship_type = 'administrative_parent'
  ) <> 6736 then
    raise exception 'Supported GP block relationship count is invalid.';
  end if;

  if exists (
    select 1
    from location.nodes gp
    left join location.relationships r
      on r.dataset_id = gp.dataset_id and r.child_node_id = gp.node_id
    left join location.nodes parent
      on parent.dataset_id = r.dataset_id
      and parent.node_id = r.parent_node_id
      and parent.entity_kind = 'development_block'
    where gp.dataset_id = ${sql(datasetId)}::uuid
      and gp.entity_kind = 'gram_panchayat'
      and gp.parentage_status = 'supported'
    group by gp.node_id
    having count(parent.node_id) <> 1
  ) then
    raise exception 'Supported GP must retain exactly one development block.';
  end if;

  -- Never fabricate a development-block parent.
  if exists (
    select 1
    from location.relationships r
    join location.nodes gp on gp.dataset_id = r.dataset_id and gp.node_id = r.child_node_id
    join location.nodes parent on parent.dataset_id = r.dataset_id and parent.node_id = r.parent_node_id
    where r.dataset_id = ${sql(datasetId)}::uuid
      and gp.entity_kind = 'gram_panchayat'
      and gp.parentage_status in ('ambiguous', 'unresolved')
      and parent.entity_kind = 'development_block'
  ) then
    raise exception 'Unsupported GP block relationship detected.';
  end if;

  -- Independently validate official Panchayat Samiti relationships.
  if (
    select count(*)
    from location.relationships r
    join location.nodes gp on gp.dataset_id = r.dataset_id and gp.node_id = r.child_node_id
    join location.nodes parent on parent.dataset_id = r.dataset_id and parent.node_id = r.parent_node_id
    where r.dataset_id = ${sql(datasetId)}::uuid
      and gp.entity_kind = 'gram_panchayat'
      and parent.entity_kind = 'panchayat_samiti'
      and r.relationship_type = 'administrative_parent'
  ) <> 6794 then
    raise exception 'Official GP Samiti relationship count is invalid.';
  end if;

  if exists (
    select 1
    from location.nodes gp
    left join location.relationships r
      on r.dataset_id = gp.dataset_id and r.child_node_id = gp.node_id
      and r.relationship_type = 'administrative_parent'
    left join location.nodes parent
      on parent.dataset_id = r.dataset_id
      and parent.node_id = r.parent_node_id
      and parent.entity_kind = 'panchayat_samiti'
    where gp.dataset_id = ${sql(datasetId)}::uuid
      and gp.entity_kind = 'gram_panchayat'
    group by gp.node_id
    having count(parent.node_id) <> 1
  ) then
    raise exception 'Every GP must have exactly one official Samiti.';
  end if;

  if exists (
    select 1
    from location.relationships r
    join location.nodes gp on gp.dataset_id = r.dataset_id and gp.node_id = r.child_node_id
    join location.nodes parent on parent.dataset_id = r.dataset_id and parent.node_id = r.parent_node_id
    where r.dataset_id = ${sql(datasetId)}::uuid
      and gp.entity_kind = 'gram_panchayat'
      and parent.entity_kind = 'panchayat_samiti'
      and (
        parent.official_code is distinct from
          (gp.source_metadata -> 'metadata' ->> 'officialPanchayatSamitiCode')
        or (r.source_evidence ->> 'officialParentCode') is distinct from parent.official_code
        or (r.source_evidence ->> 'sourceReport') is distinct from 'pri_local_bodies.csv'
      )
  ) then
    raise exception 'Official GP Samiti provenance mismatch.';
  end if;

  if (select count(*) from location.lineage where dataset_id = ${sql(datasetId)}::uuid) <> 256072 then
    raise exception 'Unexpected combined lineage count.';
  end if;
  if (select count(*) from location.nodes where dataset_id = ${sql(datasetId)}::uuid and official_code is null) <> 0 then
    raise exception 'Official code preservation is invalid.';
  end if;
  if (select count(*) from location.relationships relationship where relationship.dataset_id = ${sql(datasetId)}::uuid and relationship.child_node_id = relationship.parent_node_id) <> 0 then
    raise exception 'Self relationship detected.';
  end if;
  if exists (
    select 1 from location.relationships relationship
    left join location.nodes child on child.dataset_id = relationship.dataset_id and child.node_id = relationship.child_node_id
    left join location.nodes parent on parent.dataset_id = relationship.dataset_id and parent.node_id = relationship.parent_node_id
    where relationship.dataset_id = ${sql(datasetId)}::uuid and (child.node_id is null or parent.node_id is null)
  ) then
    raise exception 'Invalid relationship foreign key detected.';
  end if;
  if (select count(*) from location.nodes node where node.dataset_id = ${sql(datasetId)}::uuid and node.official_code = '250520' and node.entity_kind = 'municipal_corporation' and node.display_name = 'Bhubaneswar') <> 1 then
    raise exception 'BMC identity is invalid.';
  end if;
  if (select count(*) from location.relationships relationship join location.nodes ward on ward.dataset_id = relationship.dataset_id and ward.node_id = relationship.child_node_id where relationship.dataset_id = ${sql(datasetId)}::uuid and relationship.parent_node_id = 'in-state-odisha-ulb-250520' and ward.level = 'ward') <> 67 then
    raise exception 'BMC ward relationship count is invalid.';
  end if;
  if (select count(*) from location.nodes node where node.dataset_id = ${sql(datasetId)}::uuid and node.level = 'district' and node.official_code = '362' and node.display_name = 'Khordha') <> 1 then
    raise exception 'Khordha district identity is invalid.';
  end if;
  if (select count(*) from location.relationships relationship join location.nodes block on block.dataset_id = relationship.dataset_id and block.node_id = relationship.child_node_id where relationship.dataset_id = ${sql(datasetId)}::uuid and relationship.parent_node_id = 'in-state-odisha-district-362' and block.entity_kind = 'development_block') <> 10 then
    raise exception 'Khordha block count is invalid.';
  end if;
  if (select count(*) from location.lineage lineage join location.nodes ward on ward.dataset_id = lineage.dataset_id and ward.node_id = lineage.descendant_node_id where lineage.dataset_id = ${sql(datasetId)}::uuid and lineage.ancestor_node_id = 'in-state-odisha-district-362' and ward.level = 'ward') <> 139 then
    raise exception 'Khordha urban ward count is invalid.';
  end if;
  with recursive expected_lineage as (
    select dataset_id, child_node_id as descendant_node_id, parent_node_id as ancestor_node_id, 1::smallint as depth
    from location.relationships where dataset_id = ${sql(datasetId)}::uuid
    union all
    select expected.dataset_id, expected.descendant_node_id, relationship.parent_node_id, (expected.depth + 1)::smallint
    from expected_lineage expected
    join location.relationships relationship on relationship.dataset_id = expected.dataset_id and relationship.child_node_id = expected.ancestor_node_id
    where expected.depth < 16
  ), mismatch as (
    (select descendant_node_id, ancestor_node_id, depth from location.lineage where dataset_id = ${sql(datasetId)}::uuid
      except select descendant_node_id, ancestor_node_id, min(depth)::smallint as depth from expected_lineage group by descendant_node_id, ancestor_node_id)
    union all
    (select descendant_node_id, ancestor_node_id, min(depth)::smallint as depth from expected_lineage group by descendant_node_id, ancestor_node_id
      except select descendant_node_id, ancestor_node_id, depth from location.lineage where dataset_id = ${sql(datasetId)}::uuid)
  ) select count(*) into lineage_mismatch_count from mismatch;
  if lineage_mismatch_count <> 0 then raise exception 'Lineage is not derived exclusively from explicit relationships.'; end if;
  if (select status from location.datasets where id = ${sql(datasetId)}::uuid) <> 'staged' then raise exception 'Dataset is not staged.'; end if;
  if exists (select 1 from location.dataset_releases where dataset_id = ${sql(datasetId)}::uuid and is_active) then raise exception 'Dataset must not have an active release.'; end if;
end $$;

select jsonb_build_object(
  'datasetId', ${sql(datasetId)},
  'datasetStatus', (select status from location.datasets where id = ${sql(datasetId)}::uuid),
  'datasetVersion', (select dataset_version from location.datasets where id = ${sql(datasetId)}::uuid),
  'authority', (select authority from location.datasets where id = ${sql(datasetId)}::uuid),
  'sourceDataset', (select source_dataset from location.datasets where id = ${sql(datasetId)}::uuid),
  'nodeCounts', (select jsonb_object_agg(level, count) from (select level, count(*) as count from location.nodes where dataset_id = ${sql(datasetId)}::uuid group by level) counts),
  'relationships', (select count(*) from location.relationships where dataset_id = ${sql(datasetId)}::uuid),
  'lineage', (select count(*) from location.lineage where dataset_id = ${sql(datasetId)}::uuid),
  'gpParentage', (select jsonb_object_agg(parentage_status, count) from (select parentage_status, count(*) as count from location.nodes where dataset_id = ${sql(datasetId)}::uuid and entity_kind = 'gram_panchayat' group by parentage_status) statuses),
  'activeReleases', (select count(*) from location.dataset_releases where dataset_id = ${sql(datasetId)}::uuid and is_active)
) as validation;`;
}

async function main() {
  requireDevelopmentTarget();
  if (!existsSync(generatedDatasetPath) || !existsSync(sourceArchivePath)) {
    throw new Error("Required LGD source artifact is missing; refusing to ingest.");
  }
  const [{ odishaLgdDataset }] = await Promise.all([
    import("../src/businessOs/geography/OdishaLgdGenerated.ts")
  ]);
  if (odishaLgdDataset.datasetVersion !== officialSourceVersion || odishaLgdDataset.source?.id !== sourceDataset) {
    throw new Error("Generated dataset provenance does not match the approved Odisha LGD source.");
  }
  const { expectedLevels, relationshipCount } = validateInput(odishaLgdDataset);
  const generatedChecksum = sha256(generatedDatasetPath);
  const archiveChecksum = sha256(sourceArchivePath);

  // Complete all source and graph checks before any database write.
  if (generatedChecksum !== "5b176fb0a95bd991e97f5f9a25077223585d05d230a9213ab90b2f70663676ad") {
    throw new Error("Approved canonical source checksum mismatch.");
  }

  if (archiveChecksum !== "159c9831b3a4f414d929b1b02536312866dcd230e41b86fb102673bc9dba6297") {
    throw new Error("Approved official LGD archive checksum mismatch.");
  }

  const preparedNodeRows = nodeRows(
    odishaLgdDataset.nodes,
    generatedChecksum
  );

  const preparedRelationshipRows = relationshipRows(
    odishaLgdDataset.nodes,
    archiveChecksum
  );

  if (
    preparedNodeRows.length !== 61518 ||
    preparedRelationshipRows.length !== relationshipCount ||
    new Set(preparedRelationshipRows).size !== relationshipCount
  ) {
    throw new Error("Preflight serialized row validation failed.");
  }

  const nodeBatches = chunks(preparedNodeRows, batchSize);
  const relationBatches = chunks(preparedRelationshipRows, batchSize);

  const preparedSetupSql = setupSql(generatedChecksum, archiveChecksum);
  const preparedGraphGuardSql = relationshipGraphGuardSql();
  const preparedLineageSql = lineageSql();
  const preparedValidationSql = validationSql(expectedLevels, relationshipCount);

  console.log("Preflight source, graph and SQL generation checks passed.");
  const tempDirectory = join(tmpdir(), `voiceup-location-ingestion-${randomUUID()}`);
  mkdirSync(tempDirectory, { recursive: true });
  let completed = false;
  try {
    console.log(`Target verified: ${expectedProjectName} (${expectedProjectRef})`);
    console.log(`Canonical artifact: ${relativeGeneratedPath} sha256=${generatedChecksum}`);
    console.log(`Official source archive: ${relativeArchivePath} sha256=${archiveChecksum}`);
    runSql(preparedSetupSql, "000-setup", tempDirectory);


    const existingNodes = stagedRowCount("nodes", tempDirectory, "050-node-count");
    const nodeStart = resumableBatchStart(existingNodes, odishaLgdDataset.nodes.length, nodeBatches.length);
    if (nodeStart > 0) console.log(`Resuming after ${existingNodes} existing staged nodes.`);
    for (let index = nodeStart; index < nodeBatches.length; index += 1) {
      const batch = nodeBatches[index];
      runSql(`insert into location.nodes (dataset_id, node_id, official_code, level, entity_kind, display_name, display_name_normalized, source_metadata, parentage_status, active) values\n${batch.join(",\n")}\non conflict (dataset_id, node_id) do nothing;`, `100-nodes-${String(index + 1).padStart(3, "0")}`, tempDirectory);
      console.log(`Nodes batch ${index + 1}/${nodeBatches.length} complete.`);
    }


    const existingRelationships = stagedRowCount("relationships", tempDirectory, "150-relationship-count");
    const relationshipStart = resumableBatchStart(existingRelationships, relationshipCount, relationBatches.length);
    if (relationshipStart > 0) console.log(`Resuming after ${existingRelationships} existing staged relationships.`);
    for (let index = relationshipStart; index < relationBatches.length; index += 1) {
      const batch = relationBatches[index];
      runSql(`insert into location.relationships (dataset_id, child_node_id, parent_node_id, relationship_type, source_artifact_id, source_evidence) values\n${batch.join(",\n")}\non conflict (dataset_id, child_node_id, parent_node_id, relationship_type) do nothing;`, `200-relationships-${String(index + 1).padStart(3, "0")}`, tempDirectory);
      console.log(`Relationships batch ${index + 1}/${relationBatches.length} complete.`);
    }

    verifyPersistedRelationshipGraph(tempDirectory);
    runSql(preparedGraphGuardSql, "290-relationship-guard", tempDirectory);
    runSql(preparedLineageSql, "300-lineage", tempDirectory);
    const validation = runSql(preparedValidationSql, "400-validate", tempDirectory);
    console.log(validation.trim());
    completed = true;
  } finally {
    if (completed) rmSync(tempDirectory, { recursive: true, force: true });
    else console.error(`Ingestion evidence retained at ${tempDirectory}`);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
