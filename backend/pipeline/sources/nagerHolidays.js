const { httpJson } = require("../shared/httpJson");
const { SourceFailure } = require("../shared/errors");
const { atEndOfLeg } = require("../shared/questions");
const { hasCountry: hasOfficialList } = require("./officialHolidays");

const ADDRESS = "https://date.nager.at/api/v3/PublicHolidays";

// Countries whose nationwide holidays follow simple rules, so that nothing is missing. For any other,
// a day that is not on the list counts as unknown: Egypt lacks both Eid holidays, and Japan the
// Mondays that replace a holiday on a Sunday.
const COMPLETE = ["DE", "FR", "NL"];

const isForEveryone = (holiday) => holiday.global === true && holiday.types?.includes("Public");

function read(data, { country, date }) {
  if (!Array.isArray(data) || data.length === 0 || !data.every((h) => typeof h?.date === "string")) {
    throw new SourceFailure("The answer is not a list of holidays");
  }
  const today = data.filter((holiday) => holiday.date === date);
  const full = today.find(isForEveryone);
  if (full) return { country, date, is_holiday: true, name: full.name };
  if (today.length) {
    // Some states only, or schools and offices but not businesses
    return { country, date, is_holiday: null, name: today[0].name, note: `${today[0].name} is not a holiday for the whole country` };
  }
  if (!COMPLETE.includes(country)) return { country, date, is_holiday: null, note: `The list for ${country} is not complete` };
  return { country, date, is_holiday: false };
}

// Holidays by Nager.Date
module.exports = {
  name: "nager-date",
  kind: "holiday",
  reliability: "published",
  questions: (moment) => atEndOfLeg(moment).filter(({ request }) => !hasOfficialList(request.country)),
  read,
  fetch: async (request, { signal }) =>
    read(await httpJson(`${ADDRESS}/${request.date.slice(0, 4)}/${encodeURIComponent(request.country)}`, { signal }), request),
};
