import { campaignPathHere } from "../utils/links";
import { useEffect, useState } from "react";
import { useTranslation } from "../i18n";
import {
  loadPlatformCampaignCatalog,
  type PlatformCampaignCatalog,
  type PlatformCampaignCatalogEntry
} from "../platformCampaignCatalog";

export type PlatformCampaignCatalogPanelProps = {
  client: Parameters<typeof loadPlatformCampaignCatalog>[0];
  refreshRevision: number;
  onManageCampaign: (entry: PlatformCampaignCatalogEntry) => void | Promise<void>;
};

export function PlatformCampaignCatalogPanel({
  client,
  refreshRevision,
  onManageCampaign
}: PlatformCampaignCatalogPanelProps) {
  const { t } = useTranslation(); const tx = (key: string) => t("cp2Functional." + key);
  const [catalog, setCatalog] = useState<PlatformCampaignCatalog | null>(null);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [managingIdentity, setManagingIdentity] = useState("");
  const [manageError, setManageError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setCatalog(null);

    loadPlatformCampaignCatalog(client)
      .then((result) => {
        if (active) setCatalog(result);
      })
      .catch(() => {
        if (active) setError("catalogueLoadFailed");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [client, refreshRevision, revision]);

  async function manageCampaign(entry: PlatformCampaignCatalogEntry) {
    const identity = JSON.stringify([entry.workspaceId, entry.campaignId]);
    setManagingIdentity(identity);
    setManageError("");
    try {
      await onManageCampaign(entry);
    } catch {
      setManageError("catalogueAccessFailed");
    } finally {
      setManagingIdentity((current) => current === identity ? "" : current);
    }
  }

  const search = query.trim().toLowerCase();

  const campaigns = (catalog?.campaigns ?? []).filter((entry) =>
    [
      entry.campaignTitle,
      entry.workspaceName,
      entry.campaignSlug,
      entry.campaignStatus
    ].some((value) => value.toLowerCase().includes(search))
  );

  return (
    <section aria-label={tx("catalogue")}>
      <header>
        <h2>{tx("allCampaigns")}</h2>
        <p>{tx("catalogueHelp")}</p>
        {catalog && <p>{tx("totalCampaigns")}: {catalog.campaignCount}</p>}
        <button
          type="button"
          disabled={loading}
          onClick={() => setRevision((value) => value + 1)}
        >
          {tx("refreshCampaigns")}
        </button>
      </header>

      {loading && <p role="status">{tx("loadingCampaigns")}</p>}
      {error && <p role="alert">{tx(error)}</p>}
      {manageError && <p role="alert">{tx(manageError)}</p>}

      {!loading && !error && catalog && (
        <>
          <label>
            {tx("searchCampaigns")}
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={tx("searchPlaceholder")}
            />
          </label>

          <p>{tx("campaignsFound")}: {campaigns.length}</p>

          <div style={{ overflowX: "auto" }}>
            <table>
              <thead>
                <tr>
                  <th scope="col">{tx("campaign")}</th>
                  <th scope="col">{tx("organization")}</th>
                  <th scope="col">{tx("status")}</th>
                  <th scope="col">{tx("publicPage")}</th>
                  <th scope="col">{tx("administration")}</th>
                </tr>
              </thead>
              <tbody>
                {campaigns.map((entry) => (
                  <tr key={JSON.stringify([entry.workspaceId, entry.campaignId])}>
                    <td>{entry.campaignTitle}</td>
                    <td>{entry.workspaceName}</td>
                    <td>{t("campaignAdmin.status." + entry.campaignStatus.toLowerCase())}</td>
                    <td>
                      {entry.campaignStatus.toLowerCase() === "published"
                        && entry.campaignSlug.trim() ? (
                        <a
                          href={campaignPathHere(entry.campaignSlug)}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {tx("viewPublicPage")}
                        </a>
                      ) : tx("notPublished")}
                    </td>
                    <td>
                      <button
                        type="button"
                        disabled={Boolean(managingIdentity)}
                        onClick={() => void manageCampaign(entry)}
                      >
                        {managingIdentity === JSON.stringify([entry.workspaceId, entry.campaignId])
                          ? tx("verifyingAccess")
                          : tx("manageCampaign")}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {campaigns.length === 0 && <p>{tx("noMatchingCampaigns")}</p>}
        </>
      )}
    </section>
  );
}
