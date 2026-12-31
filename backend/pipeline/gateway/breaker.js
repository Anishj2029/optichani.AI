const MINUTE = 60 * 1000;
const FAILURES_TO_BLOCK = 3;
const FIRST_WAIT_MS = MINUTE;
const LONGEST_WAIT_MS = 15 * MINUTE;
const LONGEST_ASKED_WAIT_MS = 60 * MINUTE; // when the source itself says how long to wait

// Decides whether a source may be called.
//   working -> blocked   after 3 failures in a row
//   blocked -> testing   one test call, after a wait
//   testing -> working   if it succeeds; otherwise blocked again, for twice as long
function createBreaker({ now = Date.now } = {}) {
  let state = "working";
  let failures = 0;
  let waitMs = FIRST_WAIT_MS;
  let nextTestAt = null;

  const block = (atLeastMs = 0) => {
    const wait = Math.max(waitMs, Math.min(atLeastMs, LONGEST_ASKED_WAIT_MS));
    state = "blocked";
    nextTestAt = now() + wait;
    return wait;
  };

  return {
    // Whether a call may go out now. Allowing the test call uses it up.
    tryCall() {
      if (state === "working") return true;
      if (state === "blocked" && now() >= nextTestAt) {
        state = "testing";
        return true;
      }
      return false;
    },

    canCall: () => state === "working" || (state === "blocked" && now() >= nextTestAt),

    // Returns true if this ended a block
    succeeded() {
      const wasBlocked = state !== "working";
      state = "working";
      failures = 0;
      waitMs = FIRST_WAIT_MS;
      nextTestAt = null;
      return wasBlocked;
    },

    // Returns how long the source is now blocked for, or null if it is not
    failed({ retryAfterMs } = {}) {
      failures++;
      if (state === "testing") {
        waitMs = Math.min(waitMs * 2, LONGEST_WAIT_MS);
        return block(retryAfterMs);
      }
      return failures >= FAILURES_TO_BLOCK || retryAfterMs ? block(retryAfterMs) : null;
    },

    health: () => ({ state, failures, nextTestAt: nextTestAt && new Date(nextTestAt) }),
  };
}

module.exports = { createBreaker, FAILURES_TO_BLOCK, FIRST_WAIT_MS, LONGEST_WAIT_MS };
