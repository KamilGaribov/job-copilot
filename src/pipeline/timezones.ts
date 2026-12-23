import { TIME_ZONE_ALIASES } from "@config/filters";

/*
 * Time arithmetic for the hours filter. The normalizer copies times and zone names as
 * the posting writes them ("9am–5pm EST"); this module turns them into minutes in the
 * candidate's zone. It lives in code, not in the prompt, because daylight saving makes
 * the answer depend on the date, and code gets that right every time.
 */

const MINUTES_PER_DAY = 24 * 60;

/** "09:00", "9:30", "9am", "5 pm", "17h", "noon" → minutes after midnight, or null. */
export function parseClock(text: string | null | undefined): number | null {
  const value = text?.trim().toLowerCase();
  if (!value) return null;
  if (value === "noon") return 12 * 60;
  if (value === "midnight") return 0;
  const match = /^(\d{1,2})(?:[:.h](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.|h)?$/.exec(value);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2] ?? 0);
  const suffix = match[3]?.replaceAll(".", "");
  if (suffix === "am" && hours === 12) hours = 0;
  if (suffix === "pm" && hours < 12) hours += 12;
  if (hours > 24 || minutes > 59 || (hours === 24 && minutes > 0)) return null;
  return (hours * 60 + minutes) % MINUTES_PER_DAY;
}

export function formatClock(minutes: number): string {
  const normalized = ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const hours = Math.floor(normalized / 60);
  return `${String(hours).padStart(2, "0")}:${String(normalized % 60).padStart(2, "0")}`;
}

const FIXED_OFFSET = /^(?:utc|gmt)\s*([+\-−])\s*(\d{1,2})(?::?(\d{2}))?$/i;

function isIanaZone(name: string): boolean {
  if (!name.includes("/")) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/**
 * A zone name as written in a posting → an IANA zone or "UTC±HH:MM". null when the
 * name is unknown or ambiguous (IST), which the filter treats as "not stated".
 */
export function resolveTimeZone(name: string | null | undefined): string | null {
  const raw = name?.trim();
  if (!raw) return null;
  if (isIanaZone(raw)) return raw;

  const fixed = FIXED_OFFSET.exec(raw.replace(/\s+/g, ""));
  if (fixed) return fixedOffsetZone(fixed[1] === "+" ? 1 : -1, Number(fixed[2]), Number(fixed[3] ?? 0));

  // "Pacific Time (PT)", "CET / CEST": try the whole name, the parts outside and inside
  // the brackets, then each alternative.
  const clean = (text: string) =>
    text
      .toLowerCase()
      .replaceAll(".", "")
      .replace(/\b(time|standard|daylight|zone|hours?|business|working|office)\b/g, "")
      .replace(/\s+/g, " ")
      .trim();
  const inside = /\(([^)]*)\)/.exec(raw)?.[1] ?? "";
  const whole = [raw.replace(/[()]/g, " "), raw.replace(/\([^)]*\)/g, " "), inside];
  const parts = whole.flatMap((text) => text.split(/[/,]|\bor\b/));
  const keys = [...whole, ...parts].map(clean).filter(Boolean);
  const alias = keys.map((key) => TIME_ZONE_ALIASES[key]).find((value) => value !== undefined);
  return alias ? resolveTimeZone(alias) : null;
}

function fixedOffsetZone(sign: number, hours: number, minutes: number): string | null {
  if (hours > 14 || minutes > 59) return null;
  const total = sign * (hours * 60 + minutes);
  const abs = Math.abs(total);
  return `UTC${total < 0 ? "-" : "+"}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}

/** UTC offset of a resolved zone at a moment, in minutes (EST → -300, CEST → 120). */
export function utcOffsetMinutes(zone: string, at: Date): number {
  const fixed = /^UTC([+-])(\d{2}):(\d{2})$/.exec(zone);
  if (fixed) return (fixed[1] === "-" ? -1 : 1) * (Number(fixed[2]) * 60 + Number(fixed[3]));
  const part = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" })
    .formatToParts(at)
    .find((p) => p.type === "timeZoneName")?.value;
  // "GMT-05:00", or plain "GMT" for UTC itself.
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(part ?? "");
  if (!match) return 0;
  return (match[1] === "-" ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3]));
}

/** A clock time in one zone → the same moment's clock time in another, on the given date. */
export function convertClock(minutes: number, fromZone: string, toZone: string, at: Date): number {
  const shifted = minutes - utcOffsetMinutes(fromZone, at) + utcOffsetMinutes(toZone, at);
  return ((shifted % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
}

/**
 * Longest stretch shared by two daily windows, in minutes. Windows may cross
 * midnight (21:00–05:00), so each is unrolled onto a 48-hour line and compared
 * against the other shifted by a day either way.
 */
export function dailyOverlapMinutes(a: { from: number; to: number }, b: { from: number; to: number }): number {
  const unroll = (w: { from: number; to: number }) => ({ from: w.from, to: w.to <= w.from ? w.to + MINUTES_PER_DAY : w.to });
  const x = unroll(a);
  const y = unroll(b);
  let best = 0;
  for (const shift of [-MINUTES_PER_DAY, 0, MINUTES_PER_DAY]) {
    const overlap = Math.min(x.to, y.to + shift) - Math.max(x.from, y.from + shift);
    best = Math.max(best, overlap);
  }
  return best;
}
