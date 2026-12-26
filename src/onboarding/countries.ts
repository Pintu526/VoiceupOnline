// The country a person works in: every country, named in the reader's language, saved under its English name as before.
const codes = "AF AL DZ AS AD AO AI AG AR AM AW AU AT AZ BS BH BD BB BY BE BZ BJ BM BT BO BA BW BR VG BN BG BF BI KH CM CA CV KY CF TD CL CN CO KM CG CD CK CR CI HR CU CW CY CZ DK DJ DM DO EC EG SV GQ ER EE SZ ET FK FO FJ FI FR GF PF GA GM GE DE GH GI GR GL GD GP GU GT GG GN GW GY HT HN HK HU IS IN ID IR IQ IE IM IL IT JM JP JE JO KZ KE KI KW KG LA LV LB LS LR LY LI LT LU MO MG MW MY MV ML MT MH MQ MR MU YT MX FM MD MC MN ME MS MA MZ MM NA NR NP NL NC NZ NI NE NG NU KP MK MP NO OM PK PW PS PA PG PY PE PH PL PT PR QA RE RO RU RW WS SM ST SA SN RS SC SL SG SX SK SI SB SO ZA KR SS ES LK BL SH KN LC MF PM VC SD SR SE CH SY TW TJ TZ TH TL TG TK TO TT TN TR TM TC TV UG UA AE GB US UY UZ VU VE VN VI WF YE ZM ZW".split(" ");
/** Names that were saved before this list existed stay exactly as they were. */
const kept: Record<string, string> = { IN: "India", US: "United States", GB: "United Kingdom", CA: "Canada", AU: "Australia", ZA: "South Africa", BR: "Brazil", ID: "Indonesia", NG: "Nigeria", DE: "Germany", FR: "France" };
const names = (language: string) => { try { return new Intl.DisplayNames([language], { type: "region" }); } catch { return undefined; } };
const english = names("en");
export const countryName = (code: string) => kept[code] ?? english?.of(code) ?? code;

/** Value to save and words to show. India stands first, the rest in the reader's own order; "Other" is always last. */
export function countryChoices(language: string): { value: string; label: string }[] {
  const own = names(language), usable = own?.resolvedOptions().locale.startsWith(language);
  const list = codes.map((code) => ({ value: countryName(code), label: (code === "IN" && language === "or" ? "ଭାରତ" : usable ? own!.of(code) : undefined) ?? countryName(code) }));
  const order = new Intl.Collator(language);
  return [...list.filter((c) => c.value === "India"), ...list.filter((c) => c.value !== "India").sort((a, b) => order.compare(a.label, b.label))];
}

/** Where the device is set up: its time zone says more than the language of the browser, which is often American English in India. */
export function deviceCountry(zone: string, language: string): string {
  if (zone === "Asia/Kolkata" || zone === "Asia/Calcutta") return "India";
  // The same zone has older and newer names (Katmandu, Kathmandu): compare the one name the browser keeps.
  const one = (name: string) => { try { return new Intl.DateTimeFormat("en", { timeZone: name }).resolvedOptions().timeZone; } catch { return name; } };
  const mine = zone ? one(zone) : "";
  for (const code of zone ? codes : []) {
    const place = new Intl.Locale("und", { region: code }) as Intl.Locale & { getTimeZones?: () => string[] | undefined; timeZones?: string[] };
    if ((place.getTimeZones?.() ?? place.timeZones)?.some((name) => name === zone || name === mine || one(name) === mine)) return countryName(code);
  }
  const region = language.split("-")[1]?.toUpperCase() ?? "";
  return codes.includes(region) ? countryName(region) : "";
}
