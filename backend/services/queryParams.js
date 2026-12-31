const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

const badRequest = (message) => Object.assign(new Error(message), { status: 400 });

// Reads ?limit=, and any of the `names` given, from a request. Throws a 400 error if one is not
// a single piece of text, which also keeps MongoDB queries out of the filters.
function readQuery(query, names = []) {
  const { limit = DEFAULT_LIMIT } = query;
  const count = Number(limit);
  if (!Number.isInteger(count) || count < 1 || count > MAX_LIMIT) {
    throw badRequest(`limit must be a whole number from 1 to ${MAX_LIMIT}`);
  }
  const result = { limit: count };
  for (const name of names) {
    if (query[name] !== undefined && typeof query[name] !== "string") throw badRequest(`${name} must be a single value`);
    result[name] = query[name];
  }
  return result;
}

// Reads a whole number from the text of a query parameter, or undefined if it was not given
function readNumber(text, name, min, max) {
  if (text === undefined) return undefined;
  const number = Number(text);
  if (!Number.isInteger(number) || number < min || number > max) throw badRequest(`${name} must be a whole number from ${min} to ${max}`);
  return number;
}

function readDate(text, name) {
  if (text === undefined) return undefined;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) throw badRequest(`${name} must be a date, such as 2027-01-26T09:00:00Z`);
  return date;
}

function readChoice(text, name, choices) {
  if (text !== undefined && !choices.includes(text)) throw badRequest(`${name} can only be ${choices.join(", ")}`);
  return text;
}

module.exports = { badRequest, readChoice, readDate, readNumber, readQuery };
