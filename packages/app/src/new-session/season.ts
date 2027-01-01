export type Hemisphere = "north" | "south"

// Countries that lie wholly or mostly in the southern hemisphere, keyed by ISO 3166-1 region code.
const southernRegions = new Set([
  "AO",
  "AR",
  "AU",
  "BI",
  "BO",
  "BR",
  "BW",
  "CD",
  "CG",
  "CK",
  "CL",
  "FJ",
  "FK",
  "GA",
  "GF",
  "GS",
  "ID",
  "IO",
  "KM",
  "LS",
  "MG",
  "MU",
  "MW",
  "MZ",
  "NA",
  "NC",
  "NF",
  "NR",
  "NU",
  "NZ",
  "PE",
  "PF",
  "PG",
  "PN",
  "PY",
  "RE",
  "RW",
  "SB",
  "SC",
  "SH",
  "SZ",
  "TF",
  "TK",
  "TL",
  "TO",
  "TV",
  "TZ",
  "UY",
  "VU",
  "WF",
  "WS",
  "YT",
  "ZA",
  "ZM",
  "ZW",
])

// Used only when the interface locale carries no region, such as a bare "ar" or "en".
const southernTimeZonePrefixes = ["Australia/", "Antarctica/", "America/Argentina/"]

const southernTimeZones = new Set([
  "Africa/Antananarivo",
  "Africa/Blantyre",
  "Africa/Brazzaville",
  "Africa/Bujumbura",
  "Africa/Dar_es_Salaam",
  "Africa/Gaborone",
  "Africa/Harare",
  "Africa/Johannesburg",
  "Africa/Kigali",
  "Africa/Kinshasa",
  "Africa/Luanda",
  "Africa/Lubumbashi",
  "Africa/Lusaka",
  "Africa/Maputo",
  "Africa/Maseru",
  "Africa/Mbabane",
  "Africa/Nairobi",
  "Africa/Windhoek",
  "America/Araguaina",
  "America/Bahia",
  "America/Belem",
  "America/Campo_Grande",
  "America/Cuiaba",
  "America/Eirunepe",
  "America/Fortaleza",
  "America/Guayaquil",
  "America/La_Paz",
  "America/Lima",
  "America/Maceio",
  "America/Manaus",
  "America/Porto_Velho",
  "America/Punta_Arenas",
  "America/Recife",
  "America/Rio_Branco",
  "America/Santiago",
  "America/Sao_Paulo",
  "America/Asuncion",
  "America/Montevideo",
  "Atlantic/St_Helena",
  "Indian/Antananarivo",
  "Indian/Chagos",
  "Indian/Christmas",
  "Indian/Cocos",
  "Indian/Comoro",
  "Indian/Kerguelen",
  "Indian/Mauritius",
  "Indian/Mayotte",
  "Indian/Reunion",
  "Pacific/Apia",
  "Pacific/Auckland",
  "Pacific/Chatham",
  "Pacific/Easter",
  "Pacific/Efate",
  "Pacific/Fiji",
  "Pacific/Funafuti",
  "Pacific/Galapagos",
  "Pacific/Gambier",
  "Pacific/Guadalcanal",
  "Pacific/Marquesas",
  "Pacific/Nauru",
  "Pacific/Niue",
  "Pacific/Norfolk",
  "Pacific/Noumea",
  "Pacific/Pago_Pago",
  "Pacific/Pitcairn",
  "Pacific/Port_Moresby",
  "Pacific/Rarotonga",
  "Pacific/Tahiti",
  "Pacific/Tongatapu",
  "Pacific/Wallis",
])

function regionOf(tag: string | undefined) {
  if (!tag) return undefined

  try {
    return new Intl.Locale(tag).region?.toUpperCase()
  } catch {
    return undefined
  }
}

function isSouthernTimeZone(timeZone: string) {
  if (southernTimeZones.has(timeZone)) return true

  return southernTimeZonePrefixes.some((prefix) => timeZone.startsWith(prefix))
}

export function detectHemisphere(languages: readonly string[], locale: string, timeZone: string): Hemisphere {
  for (const tag of [...languages, locale]) {
    const region = regionOf(tag)

    if (region) return southernRegions.has(region) ? "south" : "north"
  }

  return isSouthernTimeZone(timeZone) ? "south" : "north"
}

const northernWinterMonths = new Set([11, 0, 1])

const southernWinterMonths = new Set([5, 6, 7])

export function isWinter(date: Date, hemisphere: Hemisphere) {
  const month = date.getMonth()

  return hemisphere === "south" ? southernWinterMonths.has(month) : northernWinterMonths.has(month)
}

export function isNewYear(date: Date) {
  const month = date.getMonth()
  const day = date.getDate()

  return (month === 11 && day >= 25) || (month === 0 && day <= 5)
}

export function snowSeason(date: Date, hemisphere: Hemisphere) {
  return isWinter(date, hemisphere) || isNewYear(date)
}
