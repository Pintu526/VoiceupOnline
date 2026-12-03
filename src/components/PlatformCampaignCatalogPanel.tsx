import { useEffect, useState } from "react";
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
        if (active) setError("Unable to load the authorized campaign catalog.");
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
      setManageError("Campaign access could not be verified.");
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
    <section aria-label="Platform campaign catalog">
      <header>
        <h2>All campaigns</h2>
        <p>Platform-wide campaign inventory across organizations.</p>
        {catalog && <p>Total campaigns: {catalog.campaignCount}</p>}
        <button
          type="button"
          disabled={loading}
          onClick={() => setRevision((value) => value + 1)}
        >
          Refresh campaigns
        </button>
      </header>

      {loading && <p role="status">Loading campaigns...</p>}
      {error && <p role="alert">{error}</p>}
      {manageError && <p role="alert">{manageError}</p>}

      {!loading && !error && catalog && (
        <>
          <label>
            Search campaigns
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Campaign, organization or status"
            />
          </label>

          <p>{campaigns.length} campaigns found</p>

          <div style={{ overflowX: "auto" }}>
            <table>
              <thead>
                <tr>
                  <th scope="col">Campaign</th>
                  <th scope="col">Organization</th>
                  <th scope="col">Status</th>
                  <th scope="col">Public page</th>
                  <th scope="col">Administration</th>
                </tr>
              </thead>
              <tbody>
                {campaigns.map((entry) => (
                  <tr key={JSON.stringify([entry.workspaceId, entry.campaignId])}>
                    <td>{entry.campaignTitle}</td>
                    <td>{entry.workspaceName}</td>
                    <td>{entry.campaignStatus}</td>
                    <td>
                      {entry.campaignStatus.toLowerCase() === "published"
                        && entry.campaignSlug.trim() ? (
                        <a
                          href={`/c/${encodeURIComponent(entry.campaignSlug)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          View public page
                        </a>
                      ) : "Not published"}
                    </td>
                    <td>
                      <button
                        type="button"
                        disabled={Boolean(managingIdentity)}
                        onClick={() => void manageCampaign(entry)}
                      >
                        {managingIdentity === JSON.stringify([entry.workspaceId, entry.campaignId])
                          ? "Verifying access..."
                          : "Manage campaign"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {campaigns.length === 0 && <p>No matching campaigns.</p>}
        </>
      )}
    </section>
  );
}
