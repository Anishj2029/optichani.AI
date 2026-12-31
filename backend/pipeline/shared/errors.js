// The source is not working: no answer, a server error, or an answer that makes no sense.
class SourceFailure extends Error {
  constructor(message, { retryAfterMs } = {}) {
    super(message);
    this.retryAfterMs = retryAfterMs;
  }
}

// The source works but will never have this fact, for example because the date is too old,
// or because our request is wrong. Asking again would not help.
class NoSuchFact extends Error {}

module.exports = { SourceFailure, NoSuchFact };
