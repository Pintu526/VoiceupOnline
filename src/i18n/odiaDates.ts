// Chrome and Edge carry no Odia dates or numbers and quietly use the device's own language instead ("December 25, 2026" in an
// Odia sentence). Where Odia is missing, this gives Odia month and day names, in Indian order and grouping.
const months = ["ଜାନୁଆରୀ", "ଫେବୃଆରୀ", "ମାର୍ଚ୍ଚ", "ଅପ୍ରେଲ", "ମଇ", "ଜୁନ", "ଜୁଲାଇ", "ଅଗଷ୍ଟ", "ସେପ୍ଟେମ୍ବର", "ଅକ୍ଟୋବର", "ନଭେମ୍ବର", "ଡିସେମ୍ବର"];
const english = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const days = ["ରବି", "ସୋମ", "ମଙ୍ଗଳ", "ବୁଧ", "ଗୁରୁ", "ଶୁକ୍ର", "ଶନି"], englishDays = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

export function odiaParts<T extends { type: string; value: string }>(parts: T[]): T[] {
  return parts.map((part) => {
    const key = part.value.slice(0, 3).toLowerCase();
    if (part.type === "month" && english.includes(key)) return { ...part, value: months[english.indexOf(key)] };
    if (part.type === "weekday" && englishDays.includes(key)) return { ...part, value: days[englishDays.indexOf(key)] + (part.value.length > 4 ? "ବାର" : "") };
    if (part.type === "dayPeriod") return { ...part, value: key.startsWith("p") ? "ଅପରାହ୍ନ" : "ପୂର୍ବାହ୍ନ" };
    return part;
  });
}
const isOdia = (locales: unknown) => /^or\b/i.test(String(Array.isArray(locales) ? locales[0] : locales ?? ""));

export function installOdiaDates(): void {
  if (Intl.DateTimeFormat.supportedLocalesOf("or").length > 0) return;
  const Dates = Intl.DateTimeFormat, Numbers = Intl.NumberFormat;
  const make = (locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) => {
    if (!isOdia(locales)) return new Dates(locales, options);
    const inner = new Dates("en-IN", options), parts = (value?: number | Date) => odiaParts(inner.formatToParts(value));
    return Object.defineProperties(new Dates("en-IN", options), { formatToParts: { value: parts }, format: { value: (value?: number | Date) => parts(value).map((part) => part.value).join("") } });
  };
  Intl.DateTimeFormat = new Proxy(Dates, { construct: (_, [locales, options]) => make(locales, options), apply: (_, __, [locales, options]) => make(locales, options) });
  const numbers = (locales?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions) => new Numbers(isOdia(locales) ? "en-IN" : locales, options);
  Intl.NumberFormat = new Proxy(Numbers, { construct: (_, [locales, options]) => numbers(locales, options), apply: (_, __, [locales, options]) => numbers(locales, options) });
  const usual = { toLocaleDateString: { year: "numeric", month: "numeric", day: "numeric" }, toLocaleTimeString: { hour: "numeric", minute: "2-digit", second: "2-digit" }, toLocaleString: { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" } } as const;
  for (const name of ["toLocaleDateString", "toLocaleTimeString", "toLocaleString"] as const) {
    const native = Date.prototype[name] as (this: Date, locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) => string;
    Date.prototype[name] = function (this: Date, locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) { return isOdia(locales) && !Number.isNaN(this.getTime()) ? make(locales, options ?? usual[name]).format(this) : native.call(this, locales, options); };
  }
  const count = Number.prototype.toLocaleString;
  Number.prototype.toLocaleString = function (this: number, locales?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions) { return count.call(this, isOdia(locales) ? "en-IN" : locales, options); };
}
