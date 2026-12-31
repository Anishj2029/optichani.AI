const RootCause = require("./RootCause");
const { versionsOf } = require("./versions");

module.exports = versionsOf(RootCause, (r) =>
  JSON.stringify([
    r.name,
    r.causes.map((c) => [c.name, Math.round(c.probability * 100)]),
    r.evidence.map((e) => [e.name, e.value]),
    r.action ?? null,
  ])
);
