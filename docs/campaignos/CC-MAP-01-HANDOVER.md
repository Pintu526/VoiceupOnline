# CC-MAP-01 handover

## Baseline

Development branch development/voiceup-master. Local base 89f48448127a2b94324597599cb7523272330c12. Preserve the existing 13 unrelated Desktop files. Both prior handover locations were absent. The approved directive is the 15 December CC-MAP-01 attachment. It prioritizes the executive landing, existing workflow preservation, the shared map, trustworthy metrics, and authenticated demonstration.

## Design and implementation

The live Command Center uses CommandCenterTab.tsx. Preserve its existing actions, health rules, module directory, completion evidence and access checks in a separate view. Use OrganiseMapView and the existing LGD assets and authorized catalog. Derive executive metrics from currently loaded authorized campaign records without a new full-supporter read. Clearly label available data and unavailable regional metrics. Use compact cards, a shared map, a dated trend chart and the current Action Center.

## Status

No SIGN-01 implementation files were modified. This increment updates the frontend and adds no database or Edge Function changes.

## Release checkpoint

- Executive dashboard and shared Organise map implemented. Existing Command Center details, action links and evidence remain available in Details and evidence.
- Authenticated localhost evidence showed 18 supporters, 18 verified, 8 in the 30-day window and a campaign target of 1,000,000. The map opened Odisha and showed its districts. The dashboard counts verified signature status. The existing map also recognizes recorded OTP verification.
- Final targeted regression passed 24 of 24, including metric reconciliation, map behavior and workspace hydration. Semantic TypeScript passed. The production build passed in 24.51 seconds. Vite reported the existing large geography chunk, approximately 21.8 MB minified and 1.0 MB gzip.
- Regional Plan, Fund and Grow metrics are unavailable in the current data contracts. Geography outside the loaded canonical catalog can show reference boundaries. Levels without verified polygons use the canonical list.

## Separate data-quality defect CC-MAP-DQ-01

Status open. In the inspected Development campaign, 18 of 18 supporters lacked usable verified canonical LGD attribution. Campaign totals include all 18. The map correctly shows all 18 as unmatched and excludes them from location rollups. The cause of the missing attribution was not established. Any correction must verify historical capture and persisted location references before attributing records. No location inference or backfill was performed.

## Demonstration route

Open CampaignOS Admin and choose Command Center. Open Geography, select Odisha, then choose a district. Open Performance to change the reporting window and daily/cumulative mode. Open Organise, then Map View to use the full shared map and switch to active volunteer assignments.
