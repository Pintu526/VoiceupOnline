# Development release guard

> **Owner amendment effective 15 December 2026.** Development validation is available for engineering feedback. The master rules permit normal Development changes and testing under the owner’s standing authority. [Master recovery and release rules](MASTER-DEVELOPMENT-RULES.md) take precedence over earlier backup and restore conditions.

Run from the repository root with explicit Development environment variables:

    node scripts/release-guard/validate-development.mjs --mode release --expected-branch <branch> --expected-commit <sha> --manifest <output.json>

The guard never deploys or writes to Git, Supabase, Vercel, or GitHub. It writes only the requested local manifest.
It exits nonzero on a failed, blocked, or unknown mandatory check.

Evidence rules:

- Migration evidence is blocked unless authoritative remote history is available.
- Edge evidence must match ACTIVE status, JWT enforcement, exact bundle hashes, and downloaded source-file hashes.
- Vercel Preview evidence must be tied to an exact source revision; a READY deployment alone is insufficient.
- The Production mode requires explicit Production deployment authorization and a verified Production recovery receipt.
