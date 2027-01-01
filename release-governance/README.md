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

## Shared Development release

Engine and CampaignOS release through one queue. `scripts/release-guard/install-release-control.ps1` installs the lock, the release runner and one push gate for every worktree of this repository. It changes no product file and starts no scheduled task.

    node D:/VoiceUp-Checkpoints/CI-CD/Release-Control/release-lock.mjs status
    node D:/VoiceUp-Checkpoints/CI-CD/Release-Control/release-development.mjs --repo D:/VoiceUp-Integration --owner claude --include <branch>

- The runner merges each named branch onto the current GitHub Development, certifies that exact commit in a separate checkout, pushes without force and reads both hosts.
- A conflict, a failed check or newer work on GitHub stops it. Nothing is overwritten. An interrupted release continues with `--resume <commit>` and never takes newer source.
- Migrations and Edge Functions hold until `--migrations-verified <evidence file>` names their Development evidence: this project, each file by its digest and what was found in the database. An Edge Function also counts as changed when something it imports from `src/` changed. `apply-development-migrations.ps1` applies them from the certified commit and writes the evidence. Engine keeps its own deployment script; its functions can be explained in the file that `-ExplainedFile` names.

### Production stays as it is

- Vercel's project `voiceup-online` is connected to this repository. Its Ignored Build Step cancels Development pushes. That is a dashboard setting and one click can lose it.
- So every build also runs `hosting-guard.mjs`. A Production project, database or branch stops the build unless `VOICEUP_PRODUCTION_RELEASE` names that exact commit. Vercel does not replace a running site by a failed build. An unknown host, project or database stops too.
- Before a push the runner proves that origin is this repository, that `voiceup-online` skipped the last Development push and that the release carries the guard. It records Production (Vercel's deployment record, `main`, and the digest of the live page) before and after. A difference stops the release; an unreadable answer is never a pass.
- A Production release is separate work with its own approval. It sets `VOICEUP_PRODUCTION_RELEASE` to its commit in the Production project for that one release.
- Only the holder of the lock can push Development, and only a certified commit. `main` and Production release branches are refused.
- A lock whose process ended is archived with `release-lock.mjs recover --owner <name>`. A running one is never taken.
- Captain v1 is superseded. Do not enable its scheduled task: it expects an older branch and identical files on both hosts, which are built with different settings.
