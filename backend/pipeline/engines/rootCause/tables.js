// The probabilities behind the root cause engine, with the reason for each.
//
// There are only 8 past incidents in the sample data, too few to learn from. These are estimates.
// Where published figures exist, they set the order of size. `npm run accuracy` measures how well they work.

const CAUSES = {
  weather: "Bad weather",
  breakdown: "Breakdown",
  customs: "Customs",
  congestion: "Congestion",
  operations: "Carrier's own operations",
  other: "Something else",
};

// How common each cause is among delays, before anything is known about this one
const PRIOR = {
  road: {
    weather: [0.1, "Seldom closes a road for hours"],
    breakdown: [0.18, "Common for trucks, and it takes hours to repair"],
    customs: [0.1, "Only at ports, airports and borders"],
    congestion: [0.22, "Frequent, but it seldom costs many hours"],
    operations: [0.3, "A study for India's road ministry found trucks losing up to a day each on loading and unloading"],
    other: [0.1, "Accidents, strikes, closed roads"],
  },
  sea: {
    weather: [0.15, "Ships slow down or go around a storm"],
    breakdown: [0.1, "Engines are well maintained, and failures are rare"],
    customs: [0.12, "Papers are checked at every port"],
    congestion: [0.38, "Studies of liner shipping since Notteboom (2006) name port congestion as the main cause"],
    operations: [0.15, "Late loading, or a changed route"],
    other: [0.1, "Canal closures, strikes, accidents"],
  },
  air: {
    weather: [0.15, "US figures: 5% extreme weather, and part of the 23% for the air traffic system"],
    breakdown: [0.15, "Part of the 32% within the airline's control"],
    customs: [0.1, "Papers are checked at both airports"],
    congestion: [0.22, "US figures: about 23% for the air traffic system, which includes busy airports"],
    operations: [0.3, "US figures: 32% within the airline's control, and 40% because the aircraft came in late"],
    other: [0.08, "Security, strikes"],
  },
};

// What the carrier says, given the real cause. Each row adds up to 1. A carrier rather blames
// something outside its control than itself, and nobody invents a breakdown of their own.
//          says:   weather breakdown customs congestion another reason
const CLAIM_VALUES = ["weather", "breakdown", "customs", "congestion", "another"];
const CLAIM = {
  weather: [[0.82, 0.01, 0.03, 0.09, 0.05], "Nothing to hide, so usually true"],
  breakdown: [[0.25, 0.55, 0.03, 0.1, 0.07], "Its own fault, so one in four times it is put down to the weather"],
  customs: [[0.06, 0.01, 0.81, 0.08, 0.04], "On paper, so usually true"],
  congestion: [[0.13, 0.01, 0.04, 0.74, 0.08], "Outside its control, so usually true"],
  operations: [[0.27, 0.05, 0.1, 0.33, 0.25], "Rarely admitted: weather and traffic sound better"],
  other: [[0.15, 0.05, 0.1, 0.2, 0.5], "Usually described in other words"],
};

// Where the goods are when the leg runs late. Each row adds up to 1.
//          waiting at either end, stopped on the way, moving
const PLACE_VALUES = ["waiting", "stopped", "moving"];
const PLACE = {
  road: {
    weather: [[0.2, 0.35, 0.45], "Waits it out, or drives slowly"],
    breakdown: [[0.1, 0.75, 0.15], "A broken truck stands still, mostly on the way"],
    customs: [[0.9, 0.02, 0.08], "Inspections are at the port or airport"],
    congestion: [[0.3, 0.12, 0.58], "Traffic crawls, but seldom stands for 3 hours"],
    operations: [[0.6, 0.2, 0.2], "Late loading at the start, or a long rest on the way"],
    other: [[0.35, 0.25, 0.4], "No pattern"],
  },
  sea: {
    weather: [[0.25, 0.15, 0.6], "Ships slow down in a storm, but keep moving"],
    breakdown: [[0.3, 0.6, 0.1], "A ship without its engine drifts. Some failures are found in port"],
    customs: [[0.93, 0.02, 0.05], "Inspections are in port"],
    congestion: [[0.8, 0.06, 0.14], "Ships wait at anchor near the port"],
    operations: [[0.6, 0.05, 0.35], "Late loading, or slow steaming"],
    other: [[0.4, 0.12, 0.48], "Includes waiting for a canal"],
  },
  air: {
    weather: [[0.88, 0, 0.12], "Aircraft wait on the ground"],
    breakdown: [[0.92, 0, 0.08], "Found before take-off"],
    customs: [[0.95, 0, 0.05], "Inspections are at the airport"],
    congestion: [[0.8, 0, 0.2], "Some wait in the air to land"],
    operations: [[0.88, 0, 0.12], "The aircraft or crew is late"],
    other: [[0.8, 0, 0.2], "No pattern"],
  },
};

// How likely a yes is for each cause. A no is as likely as the rest.
const YES = {
  bad_conditions: {
    weather: [0.75, "Measured: the service showed 9 of 12 real storms. It missed dense fog and a cloudburst"],
    breakdown: [0.08, "By chance: about 1 day in 12"],
    customs: [0.08, "By chance"],
    congestion: [0.12, "Bad weather elsewhere fills up ports and roads"],
    operations: [0.08, "By chance"],
    other: [0.08, "By chance"],
  },
  holiday: {
    weather: [0.05, "By chance: about 15 days a year"],
    breakdown: [0.05, "By chance"],
    customs: [0.25, "Customs offices close"],
    congestion: [0.12, "Cargo piles up around a holiday"],
    operations: [0.15, "Fewer staff"],
    other: [0.08, "Little more than chance"],
  },
  schedule_too_short: {
    weather: [0.08, "By chance"],
    breakdown: [0.08, "By chance"],
    customs: [0.08, "By chance"],
    congestion: [0.1, "A tight timetable has no room for traffic"],
    operations: [0.5, "A timetable that cannot be kept is a planning mistake"],
    other: [0.08, "By chance"],
  },
  // Only a yes is used for the last two: not reported does not mean it did not happen
  fault_reported: {
    weather: [0.03, "A coincidence"],
    breakdown: [0.6, "Many breakdowns are reported by the vehicle or the crew"],
    customs: [0.02, "A coincidence"],
    congestion: [0.02, "A coincidence"],
    operations: [0.05, "Poor maintenance causes small faults too"],
    other: [0.05, "An accident can be reported as a fault"],
  },
  traffic_reported: {
    weather: [0.1, "Bad weather causes accidents"],
    breakdown: [0.03, "A coincidence"],
    customs: [0.02, "A coincidence"],
    congestion: [0.6, "The usual way to hear about it"],
    operations: [0.03, "A coincidence"],
    other: [0.1, "The goods' own accident can be reported this way"],
  },
};

module.exports = {
  CAUSES, PRIOR, CLAIM, CLAIM_VALUES, PLACE, PLACE_VALUES, YES,

  // When a cause may be named
  PROBABILITY_NEEDED: 0.6,
  SOURCES_NEEDED: 2,

  // How much more likely the evidence must be under a cause than under the others to speak for it
  // (or, the other way round, against it)
  SPEAKS_FOR: 1.1,

  // At least one source other than the carrier must speak for it this much. Normal weather, for example,
  // speaks a little for every cause except the weather, and cannot confirm what a carrier says.
  CLEARLY: 1.5,
};
