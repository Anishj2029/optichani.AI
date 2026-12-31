// The limits that turn measurements into a yes or a no. They are starting values, taken from the
// definitions named beside them. accuracy/realStorms.js checks them against real storms.

// A value at its limit counts as a yes. The weather covers the 7 hours up to the event.
const WEATHER = {
  road: [
    { field: "max_gust_kmh", atLeast: 75, name: "gusts", unit: "km/h", why: "Tall, light trucks can tip over" },
    { field: "precipitation_mm", atLeast: 30, name: "rain", unit: "mm", why: "Local flooding becomes likely" },
    { field: "snowfall_cm", atLeast: 5, name: "snowfall", unit: "cm", why: "Roads need clearing" },
    { field: "min_visibility_m", atMost: 200, name: "visibility", unit: "m", why: "Dense fog, as defined by the India Meteorological Department" },
  ],
  sea: [
    { field: "max_wind_kmh", atLeast: 62, name: "wind", unit: "km/h", why: "Gale, Beaufort 8" },
    { field: "max_gust_kmh", atLeast: 80, name: "gusts", unit: "km/h", why: "The Met Office also calls it a gale when gusts reach 43 knots" },
    { field: "min_visibility_m", atMost: 1000, name: "visibility", unit: "m", why: "The international definition of fog" },
  ],
  air: [
    { field: "max_gust_kmh", atLeast: 75, name: "gusts", unit: "km/h", why: "Beyond the crosswind limit of common airliners" },
    { field: "min_visibility_m", atMost: 550, name: "visibility", unit: "m", why: "The minimum for a standard instrument landing" },
    { field: "snowfall_cm", atLeast: 5, name: "snowfall", unit: "cm", why: "The runway needs clearing" },
    { field: "thunderstorm", is: true, name: "a thunderstorm", why: "Loading and refuelling stop" },
  ],
};

const SEA_STATE = [
  { field: "max_wave_m", atLeast: 4, name: "waves", unit: "m", why: "Very rough, sea state 6 of the World Meteorological Organization" },
];

module.exports = {
  WEATHER,
  SEA_STATE,
  HOURS_NEEDED: 4, // of the 7; with fewer, "nothing happened" cannot be claimed
  FACT_WITHIN_HOURS: 3, // how far an outside fact may be from the moment in question
  REPORT_WITHIN_HOURS: 6, // how old a position may be and still count as the current one
  INCIDENT_WITHIN_HOURS: 24, // how long a reported fault or traffic incident counts
  STOPPED_HOURS: 3,
  STOPPED_WITHIN_KM: 5, // drifting at anchor, or crawling in a jam, still counts as stopped
  BEHIND_HOURS: 1, // behind schedule by at least this, and
  BEHIND_SHARE: 0.1, // by at least this share of the planned time
};
