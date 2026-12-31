// Public holidays of countries that Nager.Date does not have, copied from government lists into
// officialHolidays.json. Add each new year there, when the government publishes it.
const { atEndOfLeg } = require("../shared/questions");
const lists = require("./officialHolidays.json");

const hasCountry = (country) => Object.hasOwn(lists, country);

function lookUp({ country, date }) {
  const { everyYear, completeYears } = lists[country];
  const year = date.slice(0, 4);
  const name = everyYear[date.slice(5)] ?? completeYears[year]?.[date];
  if (name) return { country, date, is_holiday: true, name };
  // Not being on an incomplete list proves nothing
  if (!completeYears[year]) return { country, date, is_holiday: null, note: `The list for ${country} in ${year} is not complete` };
  return { country, date, is_holiday: false };
}

module.exports = {
  name: "official-holidays",
  kind: "holiday",
  reliability: "published",
  hasCountry,
  questions: (moment) => atEndOfLeg(moment).filter(({ request }) => hasCountry(request.country)),
  fetch: async (request) => lookUp(request),
};
