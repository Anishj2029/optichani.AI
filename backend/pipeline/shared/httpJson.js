const { NoSuchFact, SourceFailure } = require("./errors");

// Free services ask callers to say who they are
const USER_AGENT = "OptiChain.ai student project (https://github.com/Anishj2029/optichani.AI)";

// Seconds, or a date
function retryAfterMs(header) {
  if (!header) return undefined;
  const ms = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  return ms > 0 ? ms : undefined;
}

// Fetches JSON for a source, and sorts every way it can go wrong into the two errors
// the gateway understands.
async function httpJson(url, { signal }) {
  let res;
  let data;
  try {
    res = await fetch(url, { signal, headers: { "User-Agent": USER_AGENT } });
    data = await res.json().catch((error) => {
      if (signal.aborted) throw error;
      return null;
    });
  } catch (error) {
    if (signal.aborted) throw new SourceFailure("No answer in time");
    throw new SourceFailure(`Cannot connect: ${error.cause?.code ?? error.message}`);
  }

  if (res.status === 429 || res.status === 408 || res.status >= 500) {
    throw new SourceFailure(`Answered ${res.status}`, { retryAfterMs: retryAfterMs(res.headers.get("retry-after")) });
  }
  if (!res.ok) throw new NoSuchFact(`Refused our request with ${res.status}: ${data?.reason ?? data?.message ?? "no reason given"}`);
  if (res.status === 204) throw new NoSuchFact("It has nothing about this");
  if (data === null) throw new SourceFailure("The answer is not JSON");
  return data;
}

module.exports = { httpJson };
