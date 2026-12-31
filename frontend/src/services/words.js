// How the values of the API are put into words
export const CAUSE_LABEL = {
  weather: "Bad weather",
  breakdown: "Breakdown",
  customs: "Customs",
  congestion: "Congestion",
  operations: "Carrier's own operations",
  other: "Something else",
  unknown: "Not known",
};

export const percent = (p) => `${Math.round(p * 100)}%`;
export const count = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export const dateTime = (iso) =>
  new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
export const day = (iso) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
export const shortDay = (iso) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

// "in 4 min" or "4 min ago"
export function fromNow(iso, now = Date.now()) {
  const seconds = Math.round((new Date(iso) - now) / 1000);
  const size = Math.abs(seconds);
  const text = size < 60 ? `${size} s` : size < 3600 ? `${Math.round(size / 60)} min` : size < 86400 ? `${Math.round(size / 3600)} h` : count(Math.round(size / 86400), "day");
  return seconds > 0 ? `in ${text}` : `${text} ago`;
}

const FIELD = {
  max_wind_kmh: ["wind up to", "km/h"],
  max_gust_kmh: ["gusts up to", "km/h"],
  precipitation_mm: ["rain", "mm"],
  snowfall_cm: ["snow", "cm"],
  min_visibility_m: ["visibility down to", "m"],
  hours_covered: ["hours covered", ""],
  max_wave_m: ["waves up to", "m"],
  max_swell_m: ["swell up to", "m"],
  distance_km: ["distance", "km"],
  normal_hours: ["normal driving time", "h"],
  delay_hours: ["delay", "h"],
  event_type: ["event", ""],
  leg_status: ["status", ""],
  is_holiday: ["public holiday", ""],
};

// The value of an evidence record as one line
export const valueInWords = (value) =>
  Object.entries(value ?? {})
    .filter(([, v]) => v !== null && v !== "")
    .map(([field, v]) => {
      const [label, unit] = FIELD[field] ?? [field.replaceAll("_", " "), ""];
      const text = typeof v === "boolean" ? (v ? "yes" : "no") : String(v).replaceAll("_", " ");
      return `${label}: ${text}${unit && ` ${unit}`}`;
    })
    .join(", ");
