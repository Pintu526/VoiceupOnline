# What was brought together, and how to go back

## Versions
| | |
|---|---|
| Base | `8a8c16fb038810e0d64726ce4004f5a86cb0082a`, `development/voiceup-master` |
| Milestone | `255e8c28d87766fb49896a27100f12ec930b50d5`, 52 commits on the base |
| After the milestone | Final addresses, Antigravity's corrected portal backend, the owner's scripts and these documents |
| Recovery folder | `D:\VoiceUp-Recovery\CONSOLIDATION-20261227-0840`: every changed and new file of the shared folder as it was at 08:41, the Git history, the milestone. Checked with SHA-256 |

## Areas
| Area | Main places in the source | Made by |
|---|---|---|
| New design, 44 screens, three languages | `src/pages`, `src/design`, `src/i18n`, `src/engine` | Claude |
| Odisha: 147 MLAs, 314 blocks | `src/businessOs/electoral`, `src/utils/authority.ts`, `src/pages/PublicCampaignPage.tsx`, `src/pages/app/CampaignsTab.tsx` | Antigravity; connected to the new design by Claude |
| Customer's homepage and list of campaigns | `src/movement` | Claude |
| Its backend | `supabase/functions/_shared/publicPortal.ts`, `supabase/functions/voiceup-public-campaign`, `20261227010000_public_portal_directory.sql` | Antigravity, unchanged |
| Addresses | `src/utils/routing.ts`, `src/utils/links.ts`, `src/engine/owner/routes.ts` | Both |
| The day in India | `src/utils/indiaDay.ts`, `20261226001000_engine_india_day.sql` | Claude |
| Owner's scripts | `scripts/owner`, `.vscode/tasks.json` | Claude |
| CampaignOS records | `docs/campaignos`, six files in `docs/owner` | Antigravity, unchanged |

## Where Antigravity's files were changed on purpose
| Place | Now | Why |
|---|---|---|
| Records of the 147 MLAs | Loaded only where they are used | Every other page starts lighter |
| Constituency 139 | "Bissam Cuttack (ST)" | The source said "Bissam", GEN |
| Block names | Count only inside their district | Two blocks each are called Rayagada and Nuagaon |
| Towns | 101 towns from the official ward lists; the signer always chooses | Bhubaneswar Central could not be reached |
| `tests/publicRoutingConvention.test.mjs` | One line: new links on VoiceUp's addresses use `/campaignOS/` | Otherwise all buttons and codes would go on using `/c/` |
| `tests/publicSigningConsentEnforcement.test.mjs` | The original, stricter test | It passes |

Antigravity's own versions of these files are in the recovery folder, readable under `source-changes\`.

## Not in the product, on purpose
The practice service with invented records (`design-preview`), its practice sign-in, and sample customers. They stay in the design package.

## Left uncommitted in the folder
Old packages, evidence and tools that are not part of the application: `release-packages/`, `docs/requirements/`, `dist-acceptance/`,
`.campaignos-validation-9f0a1c4/`, `data/fc-storage-04-recovery-20261218/`, `*.traineddata`, `scripts/.dbg*.mjs`, `.digit-tmp.mjs`,
`ENGINE_GLOBAL_COMPETITIVE_PRODUCT_PROFILE.md`. Nothing of it was deleted or changed.

## Go back
**One change:** `git revert <commit>`.
**The whole consolidation, keeping the history:** `git revert --no-edit 8a8c16f..HEAD`. The application is then as before; nothing hosted changes.
**The folder exactly as on 27 December, 08:41:** follow `README.md` in the recovery folder. It restores into a new folder, so nothing is lost.
No database or hosted system was changed, so there is nothing to go back to there.

## Bring it into another copy of the repository
`git fetch "D:\VoiceUp-Recovery\CONSOLIDATION-20261227-0840\consolidated.bundle" integration/unified-design-20261226`
`git merge --ff-only FETCH_HEAD`

## All changed files against the base
A = new, M = changed, D = removed.

359 files: 164 new, 195 changed, 0 removed.

- M `.gitignore`
- A `.vscode/tasks.json`
- A `docs/LEGAL_CONTENT_NEEDED.md`
- M `docs/campaignos/MASTER_COMPLETION_TRACKER.md`
- M `docs/campaignos/OWNER_INTEGRATED_ACCEPTANCE_PACKAGE.md`
- M `docs/campaignos/PERMANENT_REQUIREMENTS_AND_COMPLETION_REGISTER.md`
- A `docs/owner/BACKEND_DEPENDENCIES.md`
- A `docs/owner/CAMPAIGNOS_CUSTOMER_JOURNEY.md`
- A `docs/owner/CAMPAIGNOS_DEFECT_REGISTER.md`
- A `docs/owner/DATABASE_MIGRATION_REGISTER.md`
- A `docs/owner/ENGINE_OWNER_JOURNEY.md`
- A `docs/owner/INTEGRATION_CHANGE_REGISTER.md`
- A `docs/owner/KNOWN_DEFECTS.md`
- A `docs/owner/LOCAL_START_AND_STOP.md`
- A `docs/owner/MASTER_APPLICATION_STATUS.md`
- A `docs/owner/ODISHA_CAMPAIGN_READINESS.md`
- A `docs/owner/ROUTE_REGISTER.md`
- A `docs/owner/THIRTY_MINUTE_CUSTOMER_DEMO.md`
- M `engine-shell.html`
- A `hosting/README.md`
- A `hosting/sharePreview.js`
- A `public/brands/gau-samman/gau-samman-card.webp`
- M `public/engine-home/index.html`
- M `public/engine-home/style.css`
- A `public/fonts/OFL-Anek.txt`
- A `public/fonts/anek-devanagari.woff2`
- A `public/fonts/anek-latin-ext.woff2`
- A `public/fonts/anek-latin.woff2`
- A `public/fonts/anek-odia.woff2`
- A `public/site/builder.webp`
- A `public/site/command.webp`
- A `public/site/petition-phone.webp`
- A `public/site/shop-phone.webp`
- M `scripts/engine/compose-engine-dev-apply.mjs`
- M `scripts/engine/engine-live.mjs`
- A `scripts/owner/Start VoiceUp.cmd`
- A `scripts/owner/Start-VoiceUp.ps1`
- A `scripts/owner/Stop-VoiceUp.ps1`
- A `scripts/owner/Test-VoiceUpHealth.ps1`
- A `scripts/owner/serve.mjs`
- M `src/App.tsx`
- A `src/authPages/say.ts`
- M `src/authorityDirectory.ts`
- M `src/backend.ts`
- M `src/businessOs/design/tokens.css`
- A `src/businessOs/electoral/electoralAuthorityResolver.ts`
- A `src/businessOs/electoral/electoralAuthorityTypes.ts`
- A `src/businessOs/electoral/electoralGateway.ts`
- A `src/businessOs/electoral/odishaAssemblyDataset.ts`
- A `src/businessOs/electoral/odishaTownConstituencies.ts`
- M `src/businessOs/geography/GeographicIntelligenceModel.ts`
- M `src/businessOs/geography/OrganiseMapView.tsx`
- M `src/businessOs/governance/GovernanceAdministrationPanel.tsx`
- M `src/businessOs/individualAppeal.ts`
- M `src/businessOs/individualAppealPdf.ts`
- M `src/businessOs/location/ui/CanonicalLocationPicker.tsx`
- M `src/businessOs/location/ui/PublicCampaignCanonicalLocationDisplay.tsx`
- M `src/businessOs/location/ui/SaasLocationGovernancePicker.tsx`
- M `src/businessOs/location/ui/WorkspaceCanonicalLocationPicker.tsx`
- M `src/businessOs/masterData/ResourceLocationManager.tsx`
- M `src/businessOs/roles/supabaseRoleService.ts`
- A `src/campaignStudio/StudioNotices.tsx`
- A `src/campaignStudio/keptDraft.ts`
- A `src/campaignStudio/publishChecks.ts`
- A `src/campaignStudio/useKeptDraft.ts`
- M `src/certificates/CampaignCertificateSettingsPanel.tsx`
- M `src/certificates/CertificatePreview.tsx`
- M `src/certificates/CertificateVerificationPage.tsx`
- M `src/certificates/MyCertificatesPanel.tsx`
- M `src/certificates/copy.ts`
- A `src/communication/consent.ts`
- M `src/components/AccountLoginIdentifiers.tsx`
- M `src/components/AppToast.tsx`
- M `src/components/CampaignInlineAuthPanel.tsx`
- M `src/components/CampaignNotificationSettingsPanel.tsx`
- M `src/components/CitizenReminderPreferencesPanel.tsx`
- M `src/components/DependentAccountDashboard.tsx`
- M `src/components/DonationCard.tsx`
- M `src/components/EmptyWorkspace.tsx`
- M `src/components/ErrorBoundary.tsx`
- M `src/components/FieldCollectionRoute.tsx`
- M `src/components/GlobalLocationFields.tsx`
- M `src/components/IndiaLocationFields.tsx`
- M `src/components/IndividualAppealLetter.tsx`
- M `src/components/InlineAddOption.tsx`
- M `src/components/ParticipantProfileCompletion.tsx`
- M `src/components/PlatformCampaignCatalogPanel.tsx`
- M `src/components/ReferralQrPreview.tsx`
- M `src/components/SupporterAccountClaimPanel.tsx`
- M `src/components/SupporterMediaModerationPanel.tsx`
- M `src/config/publicCampaignPresentation.ts`
- A `src/design/fonts.css`
- A `src/design/index.css`
- A `src/design/kit.css`
- A `src/design/kit.tsx`
- A `src/design/more.tsx`
- A `src/design/problem.tsx`
- A `src/design/problemKind.ts`
- A `src/design/run.css`
- A `src/design/tokens.css`
- A `src/design/workspace.css`
- M `src/documentCamera/DocumentCamera.tsx`
- M `src/engine/home/mount.ts`
- M `src/engine/owner/CreateApplication.tsx`
- M `src/engine/owner/EngineAdmin.tsx`
- M `src/engine/owner/EngineApplicationManager.tsx`
- M `src/engine/owner/LiveApplications.tsx`
- M `src/engine/owner/OwnerApplication.tsx`
- A `src/engine/owner/adminWords.ts`
- M `src/engine/owner/copy.ts`
- A `src/engine/owner/engineAdmin.css`
- M `src/engine/owner/main.tsx`
- M `src/engine/owner/owner.css`
- M `src/engine/owner/routes.ts`
- A `src/engine/platform/fault.ts`
- M `src/engine/runtime/RuntimeApplication.tsx`
- M `src/engine/runtime/copy.ts`
- M `src/engine/runtime/runtime.css`
- M `src/engine/saas/MarketplaceAreas.tsx`
- M `src/engine/saas/PlatformPanel.tsx`
- M `src/engine/saas/SaasConsole.tsx`
- M `src/engine/saas/buying/Buying.tsx`
- M `src/engine/saas/catalogue/copy.ts`
- M `src/engine/saas/catalogue/use.ts`
- M `src/engine/saas/commerce/Shop.tsx`
- M `src/engine/saas/commerce/commerce.css`
- M `src/engine/saas/commerce/parts.tsx`
- M `src/engine/saas/copy.ts`
- M `src/engine/saas/growth/Growth.tsx`
- M `src/engine/saas/helper/Helper.tsx`
- M `src/engine/saas/insight/insight.css`
- M `src/engine/saas/look/look.css`
- A `src/engine/saas/make/ShopPreview.tsx`
- M `src/engine/saas/media/media.css`
- M `src/engine/saas/pages/PageView.tsx`
- M `src/engine/saas/pages/pages.css`
- M `src/engine/saas/partners/Partners.tsx`
- A `src/engine/saas/ready/Ready.tsx`
- A `src/engine/saas/ready/copy.ts`
- A `src/engine/saas/ready/readiness.ts`
- A `src/engine/saas/ready/ready.css`
- M `src/engine/saas/saas.css`
- M `src/engine/saas/shared.tsx`
- M `src/engine/saas/team/team.css`
- A `src/engine/saas/today.ts`
- M `src/engine/saas/ways/Ways.tsx`
- M `src/fieldCollection/DocumentArchivePanel.tsx`
- M `src/fieldCollection/FieldCollectionPortal.tsx`
- M `src/fieldCollection/MobileEvidenceReview.tsx`
- M `src/fieldCollection/OperationsCommandCenter.tsx`
- M `src/fieldCollection/PreparedDocumentsPanel.tsx`
- M `src/fieldCollection/SessionCollectionGeography.tsx`
- A `src/fieldCollection/deskAccess.ts`
- M `src/growth/celebrations/components/CelebrationCard.tsx`
- M `src/growth/commands/commandRegistry.ts`
- M `src/growth/components/GrowthConfigurationStudio.tsx`
- M `src/growth/components/GrowthFunnelCohortsPanel.tsx`
- M `src/growth/components/actionCenter/ActionCenter.tsx`
- M `src/growth/components/engagement/CampaignEngagementHub.tsx`
- M `src/growth/gauPoints/GauPointsAdminPanel.tsx`
- M `src/growth/gauPoints/GauPointsPanel.tsx`
- M `src/growth/services/analyticsService.ts`
- M `src/growth/supporter/SupporterGrowthPortalPage.tsx`
- M `src/growth/supporter/ViralPostSignExperience.tsx`
- M `src/growth/ui/MiniTrend.tsx`
- M `src/i18n/index.ts`
- M `src/i18n/locales/en.json`
- M `src/i18n/locales/hi.json`
- M `src/i18n/locales/or.json`
- A `src/i18n/odiaDates.ts`
- A `src/i18n/odiaDatesInstall.ts`
- A `src/i18n/phraseTables/account.ts`
- A `src/i18n/phraseTables/figures.ts`
- A `src/i18n/phraseTables/legal.ts`
- A `src/i18n/phraseTables/messages.ts`
- A `src/i18n/phraseTables/money.ts`
- A `src/i18n/phraseTables/ownPlaces.ts`
- A `src/i18n/phraseTables/people.ts`
- A `src/i18n/phraseTables/places.ts`
- A `src/i18n/phraseTables/proof.ts`
- A `src/i18n/phraseTables/reports.ts`
- A `src/i18n/phraseTables/settings.ts`
- A `src/i18n/phraseTables/start.ts`
- A `src/i18n/phraseTables/studio.ts`
- A `src/i18n/phraseTables/team.ts`
- A `src/i18n/phraseTables/told.ts`
- A `src/i18n/phraseTables/type.ts`
- A `src/i18n/phraseTables/wide1.ts`
- A `src/i18n/phraseTables/wide2.ts`
- A `src/i18n/phrases.ts`
- M `src/i18n/provider.tsx`
- M `src/layouts/AppShell.tsx`
- A `src/layouts/shellCopy.ts`
- A `src/legal/legalText.ts`
- M `src/lib.ts`
- M `src/main.tsx`
- A `src/metrics/HowCounted.tsx`
- A `src/metrics/campaignFigures.ts`
- A `src/movement/CampaignWayBack.tsx`
- A `src/movement/MovementPortal.tsx`
- A `src/movement/PortalSettings.tsx`
- A `src/movement/customerAddress.ts`
- A `src/movement/directory.ts`
- A `src/movement/movement.css`
- A `src/movement/organiserSettings.ts`
- A `src/movement/portalHost.ts`
- A `src/movement/words.ts`
- A `src/onboarding/countries.ts`
- A `src/organise/InvitationCard.tsx`
- A `src/organise/InvitePeople.tsx`
- A `src/organise/invitation.ts`
- A `src/organise/words.ts`
- A `src/pages/AdminPortalPage.tsx`
- M `src/pages/CampaignAdminLoginPage.tsx`
- M `src/pages/CampaignOsLandingPage.tsx`
- M `src/pages/LegalPage.tsx`
- M `src/pages/MarketingHomePage.tsx`
- M `src/pages/OnboardingWizard.tsx`
- M `src/pages/PublicCampaignPage.tsx`
- M `src/pages/PublicCampaignRouteStates.tsx`
- M `src/pages/SaasAdminPasswordResetPage.tsx`
- M `src/pages/SaasAppLoginPage.tsx`
- M `src/pages/SharedMediaPage.tsx`
- M `src/pages/SupporterDashboardV2.tsx`
- M `src/pages/VoiceupAccountPage.tsx`
- M `src/pages/VoiceupLoginPage.tsx`
- M `src/pages/app/ActHubTab.tsx`
- M `src/pages/app/ActivityTab.tsx`
- A `src/pages/app/CampaignPreview.tsx`
- M `src/pages/app/CampaignStudioConfigurationFields.tsx`
- M `src/pages/app/CampaignStudioRevisionEditor.tsx`
- M `src/pages/app/CampaignsTab.tsx`
- M `src/pages/app/CommandCenterTab.tsx`
- M `src/pages/app/CoordinatorNetworkTab.tsx`
- M `src/pages/app/DashboardTab.tsx`
- M `src/pages/app/EngagementTab.tsx`
- M `src/pages/app/ExecutiveCommandOverview.tsx`
- M `src/pages/app/ExecutiveIntelligencePanel.tsx`
- A `src/pages/app/FieldDesk.tsx`
- M `src/pages/app/FundModuleTab.tsx`
- M `src/pages/app/GrowthDashboardTab.tsx`
- A `src/pages/app/MoreAuthorities.tsx`
- M `src/pages/app/MovementCrmTab.tsx`
- M `src/pages/app/PlanHubTab.tsx`
- M `src/pages/app/PlanWorkAllocation.tsx`
- M `src/pages/app/ProveModuleTab.tsx`
- M `src/pages/app/ReportsTab.tsx`
- M `src/pages/app/SaasTab.tsx`
- M `src/pages/app/ScansTab.tsx`
- M `src/pages/app/SubscriptionEntitlementsPanel.tsx`
- A `src/pages/app/campaignStudio.css`
- A `src/pages/app/command/CampaignPace.tsx`
- A `src/pages/app/command/CampaignPlaces.tsx`
- A `src/pages/app/command/command.css`
- A `src/pages/app/command/copy.ts`
- M `src/pages/app/executiveIntelligence.ts`
- M `src/pages/app/executiveIntelligenceCopy.ts`
- M `src/pages/app/executiveMetrics.ts`
- A `src/pages/app/fieldDesk.css`
- M `src/pages/civic-ink.css`
- M `src/pages/civicInkCopy.ts`
- A `src/pages/petition/PetitionLetter.tsx`
- A `src/pages/petition/petition.css`
- A `src/pages/site/DirectoryPage.tsx`
- A `src/pages/site/HomePage.tsx`
- A `src/pages/site/PlainPage.tsx`
- A `src/pages/site/SiteFrame.tsx`
- A `src/pages/site/account.css`
- A `src/pages/site/adminPortal.css`
- A `src/pages/site/campaignos.css`
- A `src/pages/site/copy.ts`
- A `src/pages/site/legal.css`
- A `src/pages/site/plain.css`
- A `src/pages/site/signIn.css`
- A `src/pages/site/site.css`
- M `src/pages/voiceUpProducts.ts`
- M `src/pdfExports.ts`
- A `src/publicPage/ConstituencyChoice.tsx`
- A `src/publicPage/PublicPageTools.tsx`
- A `src/publicPage/mla.css`
- A `src/publicPage/poster.ts`
- M `src/styles.css`
- A `src/support/SupportContact.tsx`
- A `src/support/SupportView.tsx`
- A `src/support/contact.ts`
- M `src/supporterEmailConfirmation.ts`
- M `src/supporterPasswordResetPage.ts`
- M `src/types.ts`
- M `src/ui/NoCampaignPanel.tsx`
- M `src/ui/PlanCard.tsx`
- M `src/ui/SectionTabs.tsx`
- M `src/utils/authority.ts`
- A `src/utils/indiaDay.ts`
- M `src/utils/links.ts`
- M `src/utils/routing.ts`
- M `src/utils/seo.ts`
- A `supabase/functions/_shared/publicPortal.ts`
- M `supabase/functions/voiceup-public-campaign/index.ts`
- A `supabase/migrations/20261226001000_engine_india_day.sql`
- A `supabase/migrations/20261227010000_public_portal_directory.sql`
- A `supabase/rollbacks/20261226001000_engine_india_day.rollback.sql`
- M `supabase/verification/engine_foundation_dev_preflight.sql`
- M `supabase/verification/engine_foundation_dev_smoke.sql`
- M `supabase/verification/participant_services_dev_ledger_reconciliation.sql`
- M `supabase/verification/participant_services_dev_ledger_reconciliation_sql_editor.sql`
- M `supporter-email-confirmed.html`
- M `supporter-reset-password.html`
- M `tests/accountSessionLifecycle.test.mjs`
- M `tests/authorityIntelligenceWorkflow.test.mjs`
- M `tests/campaignAdminSecureStorageAuth.test.mjs`
- A `tests/campaignFigures.test.mjs`
- M `tests/campaignOsLandingLocalization.test.mjs`
- A `tests/campaignStudioPublishing.test.mjs`
- M `tests/coordinatorNetwork.test.mjs`
- M `tests/documentManualAiPrompt.test.mjs`
- A `tests/electoralRouting.test.mjs`
- M `tests/engineDeployScript.test.mjs`
- M `tests/engineGrowth.test.mjs`
- A `tests/engineIndiaDay.test.mjs`
- A `tests/engineReadiness.test.mjs`
- A `tests/engineToday.test.mjs`
- A `tests/everyLinkLeadsSomewhere.test.mjs`
- A `tests/fieldDeskAccess.test.mjs`
- M `tests/gauPointRemoteAndUi.test.mjs`
- M `tests/homepageCorrections.test.mjs`
- A `tests/indiaDay.test.mjs`
- M `tests/manual/engine-commerce-browser.mjs`
- M `tests/manual/engine-growth-browser.mjs`
- A `tests/manual/engine-readiness-browser.mjs`
- M `tests/manual/engine-rehearsal-browser.mjs`
- M `tests/manual/engine-saas-browser.mjs`
- M `tests/manual/engine-services-browser.mjs`
- M `tests/manual/engine-ways-browser.mjs`
- A `tests/messageConsent.test.mjs`
- A `tests/movementPortal.test.mjs`
- A `tests/noCodeOnScreen.test.mjs`
- A `tests/odiaDates.test.mjs`
- A `tests/odishaElectoralAuthority.test.mjs`
- A `tests/onboardingCountry.test.mjs`
- M `tests/onboardingLifecycle.test.mjs`
- M `tests/operationalHubMetrics.test.mjs`
- M `tests/organiseViewIdentity.test.mjs`
- A `tests/ownerScripts.test.mjs`
- A `tests/phraseTables.test.mjs`
- A `tests/publicAddresses.test.mjs`
- M `tests/publicCampaignLocationSync.test.mjs`
- A `tests/publicPagePoster.test.mjs`
- A `tests/publicPortalDirectory.test.mjs`
- A `tests/publicRoutingConvention.test.mjs`
- A `tests/roleInvitation.test.mjs`
- A `tests/roleInvitationDatabase.test.mjs`
- M `tests/saasAdminPasswordRecovery.test.mjs`
- A `tests/sameBuildEverywhere.test.mjs`
- A `tests/sharePreview.test.mjs`
- M `tests/signerAnalytics.test.mjs`
- M `tests/support/engineCommerce.mjs`
- M `tests/support/engineDb.mjs`
- A `tests/supportAndLegal.test.mjs`
- M `vite.config.ts`
