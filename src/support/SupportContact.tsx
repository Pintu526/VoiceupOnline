import { useTranslation } from "../i18n/useTranslation";
import { hasContact, readSupportContact, showNumber } from "./contact.ts";

export const supportContact = readSupportContact((import.meta.env ?? {}) as Record<string, string>);
/** The way to reach VoiceUp. Shows nothing at all until a contact has been set. */
export function SupportContactLine({ topic, contact = supportContact }: { topic?: string; contact?: typeof supportContact }) {
  const { language } = useTranslation();
  if (!hasContact(contact)) return null;
  const about = topic ? `?subject=${encodeURIComponent(topic)}` : "";
  return <address className="v-support"><strong>{language === "hi" ? "मदद चाहिए? VoiceUp से संपर्क करें" : language === "or" ? "ସାହାଯ୍ୟ ଦରକାର? VoiceUp ସହ ଯୋଗାଯୋଗ କରନ୍ତୁ" : "Need help? Reach VoiceUp"}</strong>
    {contact.email && <a href={`mailto:${contact.email}${about}`}>{contact.email}</a>}
    {contact.phone && <a href={`tel:${contact.phone}`}>{showNumber(contact.phone)}</a>}
    {contact.whatsapp && <a href={`https://wa.me/${contact.whatsapp.slice(1)}`} rel="noopener noreferrer" target="_blank">WhatsApp {showNumber(contact.whatsapp)}</a>}
    {contact.hours && <span>{contact.hours}</span>}</address>;
}
