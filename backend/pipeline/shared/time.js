const HOUR = 60 * 60 * 1000;

const hoursBetween = (from, to) => (new Date(to) - new Date(from)) / HOUR;
const addHours = (time, hours) => new Date(new Date(time).getTime() + hours * HOUR);

module.exports = { HOUR, addHours, hoursBetween };
