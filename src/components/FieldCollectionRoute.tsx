import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useTranslation } from "../i18n/useTranslation";
import { getCurrentSupporterIdentity, logoutSupporter } from "../supporterAuth.ts";
import { subscribeWorkspaceEditingContextInvalidation } from "../backend";
import { clearAccountFieldCollectionRecovery } from "../fieldCollectionRecovery";
import type { FieldCollectionRoute as RequestedRoute } from "../utils/routing";
import { GuestLocalPreparation } from "../fieldCollection/GuestLocalPreparation";
import { resolvePublicUploadScope } from "../fieldCollection/portalClient";

const Portal = lazy(() => import("../fieldCollection/FieldCollectionPortal.tsx")
  .then(module => ({ default: module.FieldCollectionPortal })));

const AUTH_CHECK_TIMEOUT_MS = 12_000;

function withTimeout<T>(promise: Promise<T>, label: string): Promise<T> {
  if (typeof globalThis.setTimeout !== "function") return promise;
  let timer: ReturnType<typeof globalThis.setTimeout> | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = globalThis.setTimeout(() => reject(new Error(`${label}_timeout`)), AUTH_CHECK_TIMEOUT_MS);
    promise.then(
      value => { if (timer !== undefined) globalThis.clearTimeout(timer); resolve(value); },
      error => { if (timer !== undefined) globalThis.clearTimeout(timer); reject(error); }
    );
  });
}

// Core-owned route boundary. URL scope is a request; the FC server remains the
// authority for assignments, geography, capture, review and approval permissions.
export function FieldCollectionRoute({ route: requested }: { route: RequestedRoute }) {
  // Homepage entry: the workspace/campaign come from SERVER-SIDE resolution of the public slug (published + opted in),
  // never from URL ids. Without a resolvable slug the legacy explicit-scope behaviour is unchanged.
  const slugEntry = Boolean(requested.intent && requested.campaignSlug);
  const [resolved, setResolved] = useState<{ workspaceId: string; campaignId: string } | null | undefined>(slugEntry ? undefined : null);
  useEffect(() => {
    if (!slugEntry || !requested.campaignSlug) return;
    let live = true;
    void withTimeout(resolvePublicUploadScope(requested.campaignSlug), "fc_scope")
      .then((r) => { if (live) setResolved(r); })
      .catch(() => { if (live) setResolved(null); });
    return () => { live = false; };
  }, [slugEntry, requested.campaignSlug]);
  const route: RequestedRoute = slugEntry
    ? { invalid: false, intent: requested.intent, campaignSlug: requested.campaignSlug,
        ...(resolved ? { initialWorkspaceId: resolved.workspaceId, initialCampaignId: resolved.campaignId } : {}) }
    : requested;
  const { t } = useTranslation();
  const [principal, setPrincipal] = useState<string | null>();
  const [generation, setGeneration] = useState(0);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const requestRef = useRef(0);
  const signingOut = useRef(false);

  useEffect(() => {
    let mounted = true;
    async function check() {
      const request = ++requestRef.current;
      setPrincipal(undefined);
      setGeneration(current => current + 1);
      setError(false);
      if (signingOut.current) return;
      try {
        const identity = await withTimeout(getCurrentSupporterIdentity(), "fc_identity");
        if (mounted && request === requestRef.current) setPrincipal(identity?.id ?? null);
      } catch {
        if (mounted && request === requestRef.current) setError(true);
      }
    }
    void check();
    const unsubscribe = subscribeWorkspaceEditingContextInvalidation(reason => {
      if (reason === "logout") {
        requestRef.current += 1;
        setPrincipal(null);
        setGeneration(current => current + 1);
        setError(false);
      } else if (reason === "authentication_changed") void check();
    });
    return () => { mounted = false; requestRef.current += 1; unsubscribe(); };
  }, [retry]);

  async function signOut() {
    if (signingOut.current) return;
    signingOut.current = true;
    const request = ++requestRef.current;
    setPrincipal(undefined);
    setError(false);
    try {
      const identity = await getCurrentSupporterIdentity();
      if (!identity || identity.id !== principal || request !== requestRef.current) throw new Error("account_changed");
      await clearAccountFieldCollectionRecovery(identity.permanentAccountId ? { accountKey: identity.permanentAccountId } : undefined);
      if (request !== requestRef.current) throw new Error("account_changed");
      await logoutSupporter();
      if (await getCurrentSupporterIdentity()) throw new Error("sign_out_not_confirmed");
      window.location.assign("/login");
    } catch {
      setError(true);
    } finally {
      signingOut.current = false;
    }
  }

  return <main className="public-only-shell" style={{ maxWidth: 980, margin: "0 auto", padding: "24px 16px" }}>
    <nav className="account-card-actions" aria-label={t("fieldCollectionAccess.navigation")} style={{ marginBottom: 16 }}>
      <a className="secondary-link-button" href="/account">{t("fieldCollectionAccess.account")}</a>
      <a className="secondary-link-button" href="/login">{t("fieldCollectionAccess.signIn")}</a>
    </nav>
    {route.invalid
      ? <section className="panel" role="alert" style={{ padding: 24 }}><h1>{t("fieldCollectionAccess.title")}</h1><p>{t("fieldCollectionAccess.invalidScope")}</p><a className="secondary-link-button" href="/field-collection">{t("fieldCollectionAccess.chooseCampaign")}</a></section>
      : error
        ? <section className="panel" role="alert" style={{ padding: 24 }}><p>{t("fieldCollectionAccess.checkFailed")}</p><button className="primary-button" type="button" onClick={() => setRetry(value => value + 1)}>{t("fieldCollectionAccess.retry")}</button></section>
        : principal === undefined
          ? <p role="status">{t("fieldCollectionAccess.checking")}</p>
          : !principal
            ? (route.intent ? <GuestLocalPreparation route={route} scopeResolved={resolved !== undefined} /> : <section className="panel" style={{ padding: 24 }}><h1>{t("fieldCollectionAccess.title")}</h1><p>{t("fieldCollectionAccess.signInRequired")}</p><a className="primary-link-button" href="/login">{t("fieldCollectionAccess.signIn")}</a></section>)
            : slugEntry && resolved === undefined
              ? <p role="status">{t("fieldCollectionAccess.checking")}</p>
              : slugEntry && resolved === null
                ? <section className="panel" role="alert" style={{ padding: 24 }}><h1>{t("fieldCollectionAccess.title")}</h1><p>{t("fieldCollectionAccess.notOpen")}</p><a className="secondary-link-button" href="/field-collection">{t("fieldCollectionAccess.chooseCampaign")}</a></section>
                : <Suspense fallback={<p role="status">{t("fieldCollectionAccess.checking")}</p>}>
              <Portal key={JSON.stringify([principal, generation, route.initialWorkspaceId ?? null, route.initialCampaignId ?? null])} initialWorkspaceId={route.initialWorkspaceId}
                initialCampaignId={route.initialCampaignId} initialCampaignSlug={route.campaignSlug} onSignOut={signOut} />
            </Suspense>}
  </main>;
}
