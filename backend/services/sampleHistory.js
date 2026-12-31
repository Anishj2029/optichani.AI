// Makes the past deliveries of the sample vendors, from the figures in data/Vendors.json. They are
// invented, but they are records like any other: every score is counted from them.
const HOUR = 60 * 60 * 1000;
const BLOCK_DAYS = 30;

// Numbers from 0 to 1 that look random but are the same every time
function numbersFrom(text) {
  let state = [...text].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) >>> 0, 7);
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const spread = (weights) => Object.entries(weights).flatMap(([name, n]) => Array(n).fill(name));

function historyOf({ id: vendorId, history }, now) {
  const next = numbersFrom(vendorId);
  const pick = (list) => list[Math.floor(next() * list.length)];
  const causes = spread(history.causes);
  const lateRoutes = history.routes.flatMap((r) => Array(r.often_late ? 4 : 1).fill(r));
  const hoursAgo = (h) => new Date(now.getTime() - h * HOUR);
  const blocks = history.on_time_by_month.length;
  const legs = [];

  const add = (recordId, shipmentId, route, arrivedAt, delayHours, cause) =>
    legs.push({
      recordId, shipmentId, vendorId, type: route.type, origin: route.origin, destination: route.destination,
      arrivedAt, promisedETA: new Date(arrivedAt.getTime() - delayHours * HOUR), delayHours, cause, isSample: true,
    });

  // The best known delays, spread over the last months in their own order
  history.incidents.forEach((incident, i) => {
    const age = (i + 1) * 20 * 24;
    add(incident.id, incident.shipment_id, incident, hoursAgo(age), incident.delay_hours, incident.cause);
  });

  history.on_time_by_month.forEach((rate, block) => {
    const start = (blocks - block) * BLOCK_DAYS * 24; // hours ago
    const isInBlock = (l) => l.arrivedAt >= hoursAgo(start) && l.arrivedAt < hoursAgo(start - BLOCK_DAYS * 24);
    const incidents = legs.filter(isInBlock).length;
    const total = history.legs_per_month - incidents;
    const late = Math.max(0, Math.round(history.legs_per_month * (1 - rate / 100)) - incidents);
    for (let i = 0; i < total; i++) {
      const isLate = i < late;
      const number = String(legs.length + 1).padStart(4, "0");
      const delayHours = isLate ? Math.max(1, Math.round(history.avg_delay_hours * (0.4 + 1.2 * next()) * 2) / 2) : 0;
      const cause = isLate ? pick(causes) : null;
      add(
        `PAST-${vendorId}-${number}`, `PAST-${vendorId.slice(2)}${number}`, pick(isLate ? lateRoutes : history.routes),
        hoursAgo(start - 1 - next() * (BLOCK_DAYS * 24 - 2)), delayHours, cause === "unknown" ? null : cause
      );
    }
  });
  return legs;
}

const buildSampleHistory = (vendors, now = new Date()) => vendors.flatMap((v) => historyOf(v, now));

module.exports = { buildSampleHistory };
