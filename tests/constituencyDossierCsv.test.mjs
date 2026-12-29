import assert from "node:assert/strict";
import test from "node:test";
import { ODISHA_ASSEMBLY_CONSTITUENCIES, constituencyToAuthorityRule } from "../src/businessOs/electoral/electoralAuthorityResolver.ts";
import { buildConstituencyDossierRows, constituencyDossierToCsv } from "../src/utils/constituencyDossierCsv.ts";

test("DEF-DOSSIER-01: covers all 147 Odisha constituencies including zero-signature rows and reconciles counts", () => {
  const rules = ODISHA_ASSEMBLY_CONSTITUENCIES.map((record) => constituencyToAuthorityRule(record, "Civic"));
  const nuapadaId = "electoral-od-ac-071";
  const mapped = new Map([
    [nuapadaId, [
      { status: "verified", source: "online" },
      { status: "pending", source: "scan" },
      { status: "duplicate", source: "field" },
      { status: "rejected", source: "online" }
    ]]
  ]);
  const unplaced = [{ status: "pending", source: "scan" }];
  const rows = buildConstituencyDossierRows(rules, mapped, unplaced);

  assert.equal(rows.length, 148, "147 constituencies + 1 UNPLACED row");
  const nuapada = rows.find((r) => r.authorityId === nuapadaId);
  assert.ok(nuapada);
  assert.deepEqual(
    { total: nuapada.total, verified: nuapada.verified, pending: nuapada.pending, duplicate: nuapada.duplicate, rejected: nuapada.rejected, online: nuapada.online, paper: nuapada.paper },
    { total: 4, verified: 1, pending: 1, duplicate: 1, rejected: 1, online: 2, paper: 2 }
  );

  const zeroRow = rows.find((r) => r.authorityId === "electoral-od-ac-001");
  assert.ok(zeroRow);
  assert.equal(zeroRow.total, 0);

  const unplacedRow = rows.at(-1);
  assert.equal(unplacedRow.acCode, "UNPLACED");
  assert.equal(unplacedRow.total, 1);
  assert.equal(unplacedRow.paper, 1);
});

test("DEF-DOSSIER-01: CSV export includes UTF-8 BOM, CRLF, and neutralizes spreadsheet formulas", () => {
  const csv = constituencyDossierToCsv([
    {
      acCode: "OD-AC-001",
      constituencyName: "=HYPERLINK(\"bad\")",
      district: "+Bargarh",
      authorityId: "electoral-od-ac-001",
      authorityName: "Shri Test \"Name\"",
      total: 2,
      verified: 1,
      pending: 1,
      duplicate: 0,
      rejected: 0,
      online: 1,
      paper: 1
    }
  ]);
  assert.ok(csv.startsWith("\uFEFF\"ac_code\""));
  assert.match(csv, /"'=HYPERLINK\(""bad""\)"/);
  assert.match(csv, /"'\+Bargarh"/);
  assert.match(csv, /"Shri Test ""Name"""/);
  assert.equal(csv.trim().split("\r\n").length, 2);
});
