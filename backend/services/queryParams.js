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

module.exports = { badRequest, readQuery };
