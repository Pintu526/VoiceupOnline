// How people reach VoiceUp. Nothing is written into the program: the contact is given when the site is built, and while there is none, none is shown.
//   VITE_VOICEUP_SUPPORT_EMAIL, VITE_VOICEUP_SUPPORT_PHONE, VITE_VOICEUP_SUPPORT_WHATSAPP (numbers with country code), VITE_VOICEUP_SUPPORT_HOURS
export interface SupportContact { email?: string; phone?: string; whatsapp?: string; hours?: string }
type Given = Readonly<Record<string, string | boolean | undefined>>;
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const example = /(^|[@.])(example\.(com|org|net|in)|test|invalid|localhost|local)$/i;

/** Only a contact that can really be used: a wrong or an example value is left out rather than shown. */
export function readSupportContact(given: Given): SupportContact {
  const email = text(given.VITE_VOICEUP_SUPPORT_EMAIL).toLowerCase(), number = (value: unknown) => { const digits = text(value).replace(/[\s()-]/g, ""); return /^\+[1-9]\d{7,14}$/.test(digits) ? digits : undefined; };
  const phone = number(given.VITE_VOICEUP_SUPPORT_PHONE), whatsapp = number(given.VITE_VOICEUP_SUPPORT_WHATSAPP), hours = text(given.VITE_VOICEUP_SUPPORT_HOURS).slice(0, 80);
  const contact: SupportContact = { ...(/^[^\s@<>"']+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email) && !example.test(email.split("@")[1]) ? { email } : {}), ...(phone ? { phone } : {}), ...(whatsapp ? { whatsapp } : {}) };
  return hours && Object.keys(contact).length ? { ...contact, hours } : contact;
}
export const hasContact = (contact: SupportContact) => Boolean(contact.email || contact.phone || contact.whatsapp);
/** +919812345678 → +91 98123 45678, easier to read out. Other countries stay as they are. */
export const showNumber = (number: string) => number.replace(/^\+91(\d{5})(\d{5})$/, "+91 $1 $2");
