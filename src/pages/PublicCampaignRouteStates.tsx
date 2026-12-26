import { tell } from "../i18n/phrases";
import { useTranslation } from "../i18n";
import { PlainPage } from "./site/PlainPage";

export function PublicCampaignNotFound({ onRetry }: { onRetry?: () => void }) {
  const { t } = useTranslation();
  return <PlainPage alert><h1>{t("public.notFound.title")}</h1><p>{t("public.notFound.description")}</p>
    <div className="v-plain-ways">
      <button className="primary-button" type="button" onClick={onRetry ?? (() => window.location.reload())}>{t("public.notFound.retry")}</button>
      <a className="secondary-link-button" href="/">{t("public.notFound.home")}</a>
    </div></PlainPage>;
}

export function PublicCampaignLoading({ message }: { message: string }) {
  const { t } = useTranslation();
  return <PlainPage><h1>{t("public.loading.title")}</h1><p role="status">{tell(message)}</p></PlainPage>;
}
