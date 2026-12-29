import type { AuthorityRule, Signer } from "../types.ts";

export interface ConstituencyDossierRow {
  acCode: string;
  constituencyName: string;
  district: string;
  authorityId: string;
  authorityName: string;
  total: number;
  verified: number;
  pending: number;
  duplicate: number;
  rejected: number;
  online: number;
  paper: number;
}

function csvCell(value: unknown): string {
  const raw = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

/**
 * Builds deterministic constituency-level rows across every configured electoral authority
 * (including zero-signature constituencies so coverage gaps across all 147 ACs stay visible).
 */
export function buildConstituencyDossierRows(
  authorities: readonly AuthorityRule[],
  perAuthoritySigners: ReadonlyMap<string, readonly Signer[]>,
  unplacedSigners: readonly Signer[] = []
): ConstituencyDossierRow[] {
  const seen = new Set<string>();
  const rows: ConstituencyDossierRow[] = [];

  const summarize = (
    meta: Pick<ConstituencyDossierRow, "acCode" | "constituencyName" | "district" | "authorityId" | "authorityName">,
    signers: readonly Signer[]
  ): ConstituencyDossierRow => {
    let verified = 0;
    let pending = 0;
    let duplicate = 0;
    let rejected = 0;
    let online = 0;
    let paper = 0;
    for (const signer of signers) {
      if (signer.status === "verified") verified += 1;
      else if (signer.status === "duplicate") duplicate += 1;
      else if (signer.status === "rejected") rejected += 1;
      else pending += 1;

      if (signer.source === "scan" || signer.source === "field") paper += 1;
      else online += 1;
    }
    return { ...meta, total: signers.length, verified, pending, duplicate, rejected, online, paper };
  };

  for (const authority of authorities) {
    if (!authority.id.startsWith("electoral-") && !perAuthoritySigners.has(authority.id)) continue;
    if (seen.has(authority.id)) continue;
    seen.add(authority.id);
    rows.push(
      summarize(
        {
          acCode: authority.constituencyCode ?? "",
          constituencyName: authority.constituencyName ?? "",
          district: authority.district ?? "",
          authorityId: authority.id,
          authorityName: authority.name ?? ""
        },
        perAuthoritySigners.get(authority.id) ?? []
      )
    );
  }

  // Include any mapped authority IDs that were present in perAuthoritySigners but not in the filtered list
  for (const [authorityId, signers] of perAuthoritySigners.entries()) {
    if (seen.has(authorityId)) continue;
    seen.add(authorityId);
    rows.push(
      summarize(
        { acCode: "", constituencyName: "", district: "", authorityId, authorityName: authorityId },
        signers
      )
    );
  }

  rows.sort((a, b) => (a.acCode || a.authorityName).localeCompare(b.acCode || b.authorityName));

  if (unplacedSigners.length > 0) {
    rows.push(
      summarize(
        {
          acCode: "UNPLACED",
          constituencyName: "Unassigned / split-block pending",
          district: "",
          authorityId: "",
          authorityName: ""
        },
        unplacedSigners
      )
    );
  }

  return rows;
}

/** Exports constituency dossier summary as Excel-safe UTF-8 CSV with BOM and formula neutralization. */
export function constituencyDossierToCsv(rows: readonly ConstituencyDossierRow[]): string {
  const header = [
    "ac_code",
    "constituency_name",
    "district",
    "authority_id",
    "authority_name",
    "total_signatures",
    "verified_signatures",
    "pending_signatures",
    "duplicate_signatures",
    "rejected_signatures",
    "online_signatures",
    "paper_signatures"
  ];
  const lines = [header.map(csvCell).join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.acCode,
        row.constituencyName,
        row.district,
        row.authorityId,
        row.authorityName,
        row.total,
        row.verified,
        row.pending,
        row.duplicate,
        row.rejected,
        row.online,
        row.paper
      ]
        .map(csvCell)
        .join(",")
    );
  }
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}
