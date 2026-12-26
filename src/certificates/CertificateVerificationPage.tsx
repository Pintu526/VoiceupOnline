import { useEffect, useState } from "react";
import { CheckCircle2, XCircle } from "lucide-react";
import { useTranslation } from "../i18n";
import { here } from "../i18n/phrases";
import { PlainPage } from "../pages/site/PlainPage";
import { verifyPublicCertificate } from "./api";
import { certificateCopy } from "./copy";
import type { PublicCertificateVerification } from "./types";

/** Behind the QR code on a certificate. A lost connection is told as that, never as "this certificate does not exist". */
export function CertificateVerificationPage({ certificateId, verificationReference }: { certificateId: string; verificationReference: string }) {
  const { language } = useTranslation(), copy = certificateCopy[language];
  const [result, setResult] = useState<PublicCertificateVerification | "unreachable" | null>(null), [again, setAgain] = useState(0);
  useEffect(() => { let active = true; setResult(null); void verifyPublicCertificate(certificateId, verificationReference).then((next) => { if (active) setResult(next); }).catch(() => { if (active) setResult("unreachable"); }); return () => { active = false; }; }, [certificateId, verificationReference, again]);
  const day = (at?: string) => at ? new Date(at).toLocaleDateString(`${language}-IN`, { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" }) : "—", about = here("Campaign Management");
  if (!result) return <PlainPage about={about}><h1>{copy.verifyTitle}</h1><p role="status">{copy.verifying}</p></PlainPage>;
  if (result === "unreachable") return <PlainPage about={about} alert><h1>{here("The certificate cannot be checked just now")}</h1><p>{here("This says nothing about the certificate itself. Check your connection and try again.")}</p><div className="v-plain-ways"><button type="button" className="primary-button" onClick={() => setAgain((n) => n + 1)}>{here("Try again")}</button></div></PlainPage>;
  if (result.status === "not_found") return <PlainPage about={about}><p className="v-plain-mark" data-kind="no"><XCircle size={22} aria-hidden="true" />{copy.notFound}</p><h1>{here("VoiceUp did not give a certificate with this code")}</h1><p>{here("Scan the code on the certificate again. If the same answer comes, ask the campaign that is named on it.")}</p></PlainPage>;
  const valid = result.status === "valid";
  return <PlainPage about={about}><p className="v-plain-mark" data-kind={valid ? "ok" : "no"}>{valid ? <CheckCircle2 size={22} aria-hidden="true" /> : <XCircle size={22} aria-hidden="true" />}{copy[valid ? "valid" : "revoked"]}</p><h1>{valid ? copy.verified : copy.revokedMessage}</h1>
    <dl className="v-pairs"><div><dt>{copy.campaign}</dt><dd>{result.campaignName}</dd></div><div><dt>{copy.certificateId}</dt><dd>{result.certificateId}</dd></div><div><dt>{copy.participation}</dt><dd>{day(result.participationDate)}</dd></div><div><dt>{copy.issuance}</dt><dd>{day(result.issuedAt)}</dd></div></dl>
    <p>{here("Compare this with the paper in front of you.")} {copy.publicSafe}</p></PlainPage>;
}
