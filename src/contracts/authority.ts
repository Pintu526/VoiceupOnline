// Contracts that the browser and the Edge functions share. Every import here names one existing file with its extension: the function
// packager follows type-only imports too, and cannot read a directory ("./growth/configuration") or a name without ".ts".
// src/types.ts hands these on, so there is one definition. Nothing here may import src/types.ts.
import type { InstitutionLevel } from "../authority/levels.ts";
import type { AuthorityIntelligence } from "../businessOs/authorityIntelligence.ts";
import type { PersistedLocationReference } from "../businessOs/location/persistence/PersistedLocationReference.ts";

export type CampaignCategory =
  | "Civic"
  | "Environment"
  | "Education"
  | "Health"
  | "Transport"
  | "Housing"
  | "Other";
export type AuthorityTargetLevel = "district" | "state" | "country";

export interface AuthorityRule {
  id: string;
  name: string;
  department: string;
  position: string;
  level: AuthorityTargetLevel | "any";
  state: string;
  district: string;
  block?: string;
  panchayat?: string;
  address: string;
  phone: string;
  category: CampaignCategory | "Any";
  locationKeyword: string;
  postalPrefix: string;
  email: string;
  submissionMethod: "Email" | "Portal" | "Physical office";
  confidence: number;
  /** Additive jurisdiction identity; legacy labels remain available to older readers. */
  jurisdictionLocationReference?: PersistedLocationReference | null;
  /** Optional additive electoral constituency metadata for reusable MP/MLA routing. */
  constituencyCode?: string;
  constituencyName?: string;
  constituencyReservation?: "GEN" | "SC" | "ST";
  party?: string;
  electoralVerification?: {
    status: "verified" | "conflict" | "unverified";
    sourceUrl: string;
    jurisdictionSourceUrl: string;
    retrievedOn: string;
  };
  intelligence?: AuthorityIntelligence;
  /** What kind of institution this is. `level` above only routes signatures. Absent on older entries. */
  institutionLevel?: InstitutionLevel;
}

/** What a recommendation reads of a campaign. Every Campaign has it. */
export interface CampaignSubject { title: string; description: string; appealContent?: string; state: string; district: string }
