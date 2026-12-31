import type { PublicCampaignPayload } from "../../backend";
import { blankSigner } from "../../constants";
import { emptyLocationDeletions } from "../../geography";
import { TranslationContext, type TranslationContextValue } from "../../i18n/provider";

function escapeAttribute(value: string) {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** A static render uses the public component without running its authentication or signing effects. */
export async function renderCampaignStudioPublicPreview(
  payload: PublicCampaignPayload,
  locale: TranslationContextValue
): Promise<string> {
  const [{ renderToStaticMarkup }, { PublicCampaignPage }] = await Promise.all([
    import("react-dom/server"), import("../PublicCampaignPage")
  ]);
  const markup = renderToStaticMarkup(
    <TranslationContext.Provider value={locale}>
      <PublicCampaignPage staticStudioPreview campaign={payload.campaign} organization={payload.organization}
        authorities={payload.authorities} metrics={payload.metrics} campaignSigners={[]}
        publicForm={blankSigner} setPublicForm={() => undefined} publicMessage="" lastSignedSigner={null}
        otpInput="" setOtpInput={() => undefined} otpMessage="" locationOverrides={{}}
        locationDeletions={emptyLocationDeletions} customLocations={payload.customLocations}
        onSendOtp={() => false} onVerifyOtp={() => "verification_failed"} onStartNewJourney={() => undefined}
        onSubmit={event => event.preventDefault()} />
    </TranslationContext.Provider>
  );
  const linkedStyles = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')]
    .filter(link => new URL(link.href).origin === window.location.origin)
    .map(link => '<link rel="stylesheet" href="' + escapeAttribute(link.href) + '">').join("");
  const localStyles = [...document.querySelectorAll("style[data-vite-dev-id]")]
    .map(style => "<style>" + (style.textContent ?? "").replace(/<\/style/gi, "<\\/style") + "</style>").join("");
  const origin = escapeAttribute(window.location.origin);
  return '<!doctype html><html lang="' + locale.language + '"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1">'
    + '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\' '
    + origin + '; font-src ' + origin + ' data:; img-src ' + origin
    + ' data: https:; form-action \'none\'; base-uri ' + origin + '">'
    + '<base href="' + origin + '/">' + linkedStyles + localStyles
    + '</head><body><main class="public-only-shell" inert>' + markup + '</main></body></html>';
}
