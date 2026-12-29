/** Google's free plan may not serve people in the EEA, the UK and Switzerland. Unknown counts as one of them. */
const CLOSED = new Set("AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO GB CH GF GP MQ RE YT MF AX SJ GI JE GG IM".split(" "));
const OPEN = new Set(Intl.supportedValuesOf("timeZone").filter((z) => z.includes("/") && !/^(?:Europe|Arctic|Etc)\//.test(z)));
for (const z of ["Asia/Nicosia", "Asia/Famagusta", "Atlantic/Canary", "Atlantic/Madeira", "Atlantic/Azores", "Atlantic/Reykjavik", "Atlantic/Faroe", "Africa/Ceuta", "America/Cayenne", "America/Guadeloupe", "America/Martinique", "America/Marigot", "Indian/Reunion", "Indian/Mayotte"]) OPEN.delete(z);
for (const z of ["Europe/Istanbul", "Europe/Kiev", "Europe/Kyiv", "Europe/Moscow", "Europe/Belgrade", "Europe/Sarajevo", "Europe/Skopje", "Europe/Tirane", "Europe/Podgorica", "Europe/Chisinau", "Europe/Minsk"]) OPEN.add(z);
const names = new Intl.DisplayNames("en", { type: "region", fallback: "none" });

export const isCountry = (code: unknown): code is string => typeof code === "string" && /^[A-Z]{2}$/.test(code) && !["XX", "ZZ", "EU", "UN", "QO", "XA", "XB"].includes(code) && names.of(code) !== undefined;

/** Both the country the person chose and their time zone have to be fine. */
export const withoutGoogle = (country: string, zone: string): boolean => !isCountry(country) || CLOSED.has(country) || !OPEN.has(zone);
