// The numbers behind the delay and risk engine. They are starting values, chosen by judgement.
// Phase 8 checks them against test cases.
module.exports = {
  // What each factor can add to the score. Together they make 100.
  WEIGHTS: { eta: 40, weather: 20, carrier: 20, incidents: 10, later_legs: 10 },

  // With less than this much of the weight known, there is no score. A number would look surer than it is.
  WEIGHT_NEEDED: 50,

  // Scores from here up are medium or high
  MEDIUM: 30,
  HIGH: 60,

  // A delay this long gives the full points: a truck or plane misses its next connection sooner than a ship
  FULL_DELAY_HOURS: { road: 6, sea: 24, air: 6 },

  // A leg that is certainly late gives at least this share of the points, however short the delay.
  // 0.75 of 40 is 30, so a delayed leg is never called low risk.
  DELAYED_AT_LEAST: 0.75,

  // An on-time rate this low gives the full points
  WORST_ON_TIME_RATE: 50,

  // A carrier with fewer finished legs than this has no history to judge
  LEGS_NEEDED: 5,

  // A delay shorter than this is not passed on to the next leg
  PASS_ON_HOURS: 1,

  // How long a leg needs, for the slack in its timetable. The shortest line over the globe is
  // lengthened, because roads and sea lanes bend.
  TRAVEL: {
    road: { kmh: 50, detour: 1.3, handoverHours: 2 },
    sea: { kmh: 35, detour: 1.4, handoverHours: 24 },
    air: { kmh: 800, detour: 1.1, handoverHours: 6 },
  },

  // An overdue leg without news counts for at most this long
  MOST_OVERDUE_HOURS: 24,
};
