/**
 * Rules that decide which jobs are worth an LLM call and a place in the list.
 * Pure configuration: the code that applies it lives in src/pipeline/prescreen.ts
 * (before the LLM) and src/pipeline/filters.ts (hard filters, after normalization).
 *
 * The rules follow one principle from the spec: unknown values pass. A filter only
 * rejects what the posting states. Missing a fitting job costs more than reading
 * one that does not fit.
 */
import type { Region } from "@/schemas/job";

/** Postings older than this are skipped: applications to old postings rarely get answers. */
export const MAX_POSTING_AGE_DAYS = 30;

/** Where the candidate lives. Baku has no daylight saving time: UTC+4 all year. */
export const CANDIDATE = {
  countryCode: "AZ",
  countryName: "Azerbaijan",
  timeZone: "Asia/Baku",
} as const;

// ---------------------------------------------------------------------------
// Working hours (all times are Baku time, 24-hour HH:MM)
// ---------------------------------------------------------------------------

export const HOURS = {
  /** A posting with fixed hours passes only if the workday starts in this window (no US hours). */
  fixedStartWindow: { from: "08:00", to: "13:00" },
  /** For "N hours of overlap" postings: the overlap must fit inside a normal Baku workday. */
  workdayWindow: { from: "08:00", to: "21:00" },
  /** Overlap asked for without a number ("overlap with US Eastern hours"). */
  defaultOverlapHours: 2,
  /** Hours assumed when a posting names only a time zone ("work EST hours"). */
  assumedBusinessHours: { from: "09:00", to: "17:00" },
  /** "Candidates in UTC-3 to UTC+3": allow being this many hours outside the range. */
  candidateRangeToleranceHours: 1,
} as const;

/**
 * Time zone names as postings write them → IANA zones (DST-aware) or fixed UTC offsets.
 * Keys are lowercase with "time", "standard", "daylight" and "zone" removed.
 * "IST" is left out on purpose: India, Israel and Ireland all use it.
 */
export const TIME_ZONE_ALIASES: Record<string, string> = {
  pt: "America/Los_Angeles",
  pst: "America/Los_Angeles",
  pdt: "America/Los_Angeles",
  pacific: "America/Los_Angeles",
  "us pacific": "America/Los_Angeles",
  mt: "America/Denver",
  mst: "America/Denver",
  mdt: "America/Denver",
  mountain: "America/Denver",
  ct: "America/Chicago",
  cst: "America/Chicago",
  cdt: "America/Chicago",
  central: "America/Chicago",
  "us central": "America/Chicago",
  et: "America/New_York",
  est: "America/New_York",
  edt: "America/New_York",
  eastern: "America/New_York",
  "us eastern": "America/New_York",
  "new york": "America/New_York",
  "east coast": "America/New_York",
  "us east coast": "America/New_York",
  // "US hours" without a zone: Eastern, the US zone closest to Baku (the most generous reading).
  us: "America/New_York",
  "west coast": "America/Los_Angeles",
  akst: "America/Anchorage",
  hst: "Pacific/Honolulu",
  brt: "America/Sao_Paulo",
  brasilia: "America/Sao_Paulo",
  art: "America/Argentina/Buenos_Aires",
  gmt: "UTC+0",
  utc: "UTC+0",
  bst: "Europe/London",
  uk: "Europe/London",
  london: "Europe/London",
  british: "Europe/London",
  wet: "Europe/Lisbon",
  west: "Europe/Lisbon",
  cet: "Europe/Berlin",
  cest: "Europe/Berlin",
  "central european": "Europe/Berlin",
  // "European hours" without a zone: CET, where most European teams are.
  european: "Europe/Berlin",
  europe: "Europe/Berlin",
  berlin: "Europe/Berlin",
  germany: "Europe/Berlin",
  amsterdam: "Europe/Amsterdam",
  paris: "Europe/Paris",
  france: "Europe/Paris",
  madrid: "Europe/Madrid",
  spain: "Europe/Madrid",
  warsaw: "Europe/Warsaw",
  poland: "Europe/Warsaw",
  lisbon: "Europe/Lisbon",
  portugal: "Europe/Lisbon",
  kyiv: "Europe/Kyiv",
  kiev: "Europe/Kyiv",
  ukraine: "Europe/Kyiv",
  istanbul: "Europe/Istanbul",
  turkey: "Europe/Istanbul",
  tbilisi: "Asia/Tbilisi",
  dubai: "Asia/Dubai",
  israel: "Asia/Jerusalem",
  eet: "Europe/Athens",
  eest: "Europe/Athens",
  "eastern european": "Europe/Athens",
  msk: "Europe/Moscow",
  moscow: "Europe/Moscow",
  gst: "Asia/Dubai",
  gulf: "Asia/Dubai",
  azt: "Asia/Baku",
  baku: "Asia/Baku",
  india: "Asia/Kolkata",
  sgt: "Asia/Singapore",
  jst: "Asia/Tokyo",
  aest: "Australia/Sydney",
  aedt: "Australia/Sydney",
  aet: "Australia/Sydney",
  nzst: "Pacific/Auckland",
  nzt: "Pacific/Auckland",
};

// ---------------------------------------------------------------------------
// Region
// ---------------------------------------------------------------------------

/**
 * Does a region the posting allows include Azerbaijan? "ambiguous" passes with a
 * warning: companies differ on whether Azerbaijan counts as Europe or Asia.
 */
export const REGION_POLICY: Record<Region, "includes" | "excludes" | "ambiguous"> = {
  worldwide: "includes",
  emea: "includes",
  cis_caucasus: "includes",
  europe: "ambiguous",
  asia: "ambiguous",
  middle_east: "ambiguous",
  americas: "excludes",
  north_america: "excludes",
  usa: "excludes",
  canada: "excludes",
  latam: "excludes",
  eu_eea: "excludes",
  uk: "excludes",
  africa: "excludes",
  apac: "excludes",
  oceania: "excludes",
};

// ---------------------------------------------------------------------------
// Seniority, work mode, pay
// ---------------------------------------------------------------------------

export const REJECTED_SENIORITY: readonly string[] = ["junior"];
export const REJECTED_REMOTE: readonly string[] = ["onsite", "hybrid"];
export const REJECTED_EMPLOYMENT: readonly string[] = ["internship"];

/** Hard minimum when pay is stated (the target is $40/h). Compared with the top of the stated range. */
export const MIN_USD_PER_HOUR = 35;

/** Working hours per pay period, for converting stated pay to an hourly rate. */
export const HOURS_PER_PERIOD = { hour: 1, day: 8, week: 40, month: 2080 / 12, year: 2080 } as const;

/**
 * Approximate USD value of one unit of each currency (December 2026). A hard floor
 * tolerates a few percent of error; refresh these now and then. A currency missing
 * here is "unknown" and passes with a warning.
 */
export const USD_PER_UNIT: Record<string, number> = {
  USD: 1,
  EUR: 1.1,
  GBP: 1.3,
  CHF: 1.15,
  CAD: 0.72,
  AUD: 0.66,
  NZD: 0.6,
  SGD: 0.75,
  PLN: 0.26,
  CZK: 0.044,
  HUF: 0.0029,
  RON: 0.22,
  SEK: 0.1,
  NOK: 0.095,
  DKK: 0.15,
  UAH: 0.024,
  AZN: 0.59,
  ILS: 0.28,
  INR: 0.012,
  BRL: 0.18,
  MXN: 0.055,
  JPY: 0.0067,
  ZAR: 0.055,
};

// ---------------------------------------------------------------------------
// Pre-screen (code only, before any LLM call)
// ---------------------------------------------------------------------------

/**
 * The pre-screen only rejects what is certain from the source's own fields, so the
 * LLM is not paid to read a sales job or a "US only" posting. Anything unclear goes on
 * to normalization. Patterns match the title, case-insensitive.
 */
export const PRESCREEN = {
  /** The title must name an engineering role. */
  titleInclude: /\b(engineers?|engineering|developers?|programmers?|swe|cto|architect|tech(nical)? lead|software|full[\s-]?stack|front[\s-]?end|back[\s-]?end)\b/i,
  /** Never a fit, whatever else the title says. */
  titleExclude: [
    /\b(junior|jr\.?|intern|internship|graduate|trainee|apprentice|entry[\s-]level|working student|werkstudent)\b/i,
    /\b(manager|director|vp|vice president|head of (?!engineering)|recruit\w*|sales|marketing|business develop\w*|designer|writer|analyst)\b/i,
    /\b(ai|llm|coding|model)\s+(trainer|training|tutor)\b|\btrainer\b|\bannotat\w*/i,
    /\b(ios|android|swift|kotlin|embedded|firmware|hardware|fpga|asic|rtl|silicon|verification|electrical|mechanical|civil|manufacturing)\b/i,
    /\b(devops|sre|site reliability|infrastructure|network|security|appsec|data engineer|analytics engineer|data scientist|research scientist)\b/i,
    /\b(qa|quality|test|tester|testing|sdet|support|helpdesk|solutions? (engineer|architect)|sales engineer|customer|field|technical account)\b/i,
    /\b(salesforce|sap|servicenow|workday|oracle|mainframe|cobol|unity|unreal|game|gameplay|solidity|smart contract)\b/i,
  ],
  /** Excluded only when the title has none of the target keywords below. */
  // ".NET", "C#" and "C++" start or end with a symbol, where \b cannot match.
  otherStack:
    /\b(java|php|ruby|rails|golang|go|rust|scala|elixir|fortran|perl|delphi|abap|matlab|1c|bitrix|odoo|sharepoint|wordpress|drupal|magento|shopify)\b|\.net\b|\bc#|\bc\+\+/i,
  targetStack: /\b(react|typescript|javascript|node(\.?js)?|next(\.?js)?|full[\s-]?stack|front[\s-]?end|python|ai|llm|product)\b/i,
  /** Source fields that state the work mode. A matching value means not remote. */
  workplaceFields: ["Location Type", "Workplace type"],
  notRemoteValues: /^(on[\s-]?site|hybrid)/i,
  /** A location naming the candidate's region (or none) is never pre-screened out. */
  locationFriendly: /\b(worldwide|anywhere|global(ly)?|international|emea|europe|asia|azerbaijan|baku|caucasus|cis)\b/i,
} as const;

/**
 * Places that never include Azerbaijan. A location made only of these (after removing
 * words like "remote" and "only") is pre-screened out. US state codes are matched
 * separately; "AZ" is left out because in a location it means Arizona or Azerbaijan.
 */
export const NON_AZ_PLACES: ReadonlySet<string> = new Set([
  // countries
  "us", "usa", "u.s.", "u.s.a.", "united states", "united states of america", "america", "canada", "mexico",
  "uk", "u.k.", "united kingdom", "great britain", "england", "scotland", "wales", "ireland",
  "brazil", "argentina", "colombia", "chile", "peru", "uruguay", "costa rica",
  "india", "japan", "south korea", "korea", "china", "taiwan", "hong kong", "singapore", "philippines",
  "vietnam", "indonesia", "malaysia", "thailand", "pakistan", "bangladesh", "sri lanka", "nepal",
  "australia", "new zealand",
  "germany", "france", "spain", "portugal", "italy", "netherlands", "belgium", "austria", "switzerland",
  "sweden", "norway", "denmark", "finland", "iceland", "poland", "czech republic", "czechia", "slovakia",
  "hungary", "romania", "bulgaria", "greece", "croatia", "serbia", "slovenia", "estonia", "latvia",
  "lithuania", "luxembourg", "ukraine", "israel", "south africa", "nigeria", "kenya", "egypt", "morocco",
  // regions
  "eu", "european union", "eea", "dach", "nordics", "benelux", "latam", "latin america", "south america",
  "north america", "americas", "apac", "oceania", "anz",
  // cities that appear as posting locations
  "san francisco", "san francisco bay area", "bay area", "new york", "new york city", "nyc", "seattle",
  "austin", "boston", "chicago", "los angeles", "denver", "atlanta", "miami", "washington", "toronto",
  "vancouver", "montreal", "ottawa", "london", "berlin", "munich", "paris", "amsterdam", "dublin",
  "madrid", "barcelona", "lisbon", "stockholm", "copenhagen", "zurich", "warsaw", "krakow", "prague",
  "bangalore", "bengaluru", "hyderabad", "pune", "noida", "gurgaon", "chennai", "delhi", "mumbai", "tokyo",
  "sydney", "melbourne", "sao paulo", "tel aviv",
  // US states and Canadian provinces written out
  "california", "texas", "massachusetts", "illinois", "colorado", "virginia", "north carolina", "florida",
  "oregon", "pennsylvania", "new jersey", "ontario", "british columbia", "quebec",
]);

export const US_STATE_CODES: ReadonlySet<string> = new Set(
  ("AL AK AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK " +
    "OR PA RI SC SD TN TX UT VT VA WA WV WI WY").split(" "),
);
