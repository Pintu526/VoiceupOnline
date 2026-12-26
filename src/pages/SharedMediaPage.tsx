import { useEffect, useState } from "react";
import { here } from "../i18n/phrases";
import { PlainPage } from "./site/PlainPage";

/** Behind a link that a supporter shared: one approved picture or film. */
export default function SharedMediaPage() {
  const code = window.location.pathname.match(/^\/m\/([0-9a-f]{24})\/?$/)?.[1] ?? "";
  const [media, setMedia] = useState<{ url: string; caption: string; mediaType: string } | null>(null);
  const [state, setState] = useState<"loading" | "gone" | "unreachable">("loading"), [again, setAgain] = useState(0);
  useEffect(() => {
    let active = true;
    const endpoint = import.meta.env.VITE_SUPABASE_URL;
    if (!code || !endpoint || !/^https:\/\//.test(endpoint)) { setState("gone"); return; }
    setState("loading");
    fetch(`${endpoint}/functions/v1/voiceup-media-share?code=${encodeURIComponent(code)}`, { cache: "no-store" })
      .then(async (response) => { if (active) { if (response.ok) setMedia(await response.json()); else setState(response.status >= 500 ? "unreachable" : "gone"); } })
      .catch(() => { if (active) setState("unreachable"); });
    return () => { active = false; };
  }, [code, again]);
  if (media) return <PlainPage><figure>
    {media.mediaType === "video" ? <video src={media.url} controls playsInline /> : <img src={media.url} alt={media.caption || here("Approved campaign media")} />}
    {media.caption && <figcaption>{media.caption}</figcaption>}</figure><p>{here("Shared with permission by a VoiceUp supporter.")}</p></PlainPage>;
  if (state === "loading") return <PlainPage><p role="status">{here("Opening the picture…")}</p></PlainPage>;
  return state === "gone"
    ? <PlainPage alert><h1>{here("This picture is no longer shared")}</h1><p>{here("The person who sent it, or the campaign team, has taken it back, or the address is not complete.")}</p><div className="v-plain-ways"><a className="primary-link-button" href="/">{here("Go to VoiceUp")}</a></div></PlainPage>
    : <PlainPage alert><h1>{here("The picture cannot be opened now")}</h1><p>{here("Check your connection and try again.")}</p><div className="v-plain-ways"><button type="button" className="primary-button" onClick={() => setAgain((n) => n + 1)}>{here("Try again")}</button></div></PlainPage>;
}
