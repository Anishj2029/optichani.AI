// Keeps every answer of an engine as a version that is never changed. `fingerprint(answer)` tells
// whether two answers differ enough to be worth a new version.
function versionsOf(Model, fingerprint) {
  const newest = (about) => Model.findOne(about).sort({ version: -1 }).lean();
  return {
    // `about` names what the answer is about, such as { shipmentId }.
    // Returns { saved, before }, or null if nothing changed.
    async save(about, answer, at) {
      const before = await newest(about);
      if (before && fingerprint(before) === fingerprint(answer)) return null;
      const saved = await Model.create({ ...answer, ...about, at, version: (before?.version ?? 0) + 1 });
      return { saved: saved.toObject(), before };
    },
    // Newest first
    read: ({ limit, ...filter }) =>
      Model.find(Object.fromEntries(Object.entries(filter).filter(([, v]) => v !== undefined))).sort({ at: -1, _id: -1 }).limit(limit).lean(),
    forget: (shipmentIds) => Model.deleteMany({ shipmentId: { $in: shipmentIds } }),
  };
}

module.exports = { versionsOf };
