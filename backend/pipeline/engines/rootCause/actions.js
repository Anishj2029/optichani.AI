// What someone could do about it. One suggestion for each cause, and for each kind of missing evidence.
const FOR_CAUSE = {
  weather: "Tell the customer the new arrival time. Nobody is to blame, so there is nothing to claim.",
  breakdown: "Ask the carrier for a replacement vehicle or ship, and for the repair report.",
  customs: "Ask the customs agent which papers are missing, and send them today.",
  congestion: "Ask the carrier for its place in the queue, and whether another port or route is faster.",
  operations: "Ask the carrier why the goods were not moved in time, and check what the contract says about it.",
};

const WAITING = /^Waiting for/;

function suggestAction({ name, evidence, unknown }) {
  const claim = evidence.find((e) => e.name === "claim");
  if (name) {
    const isDisputed = claim && claim.value !== name && claim.value !== "another";
    return isDisputed ? `Ask the carrier for proof of its reason before you accept it. ${FOR_CAUSE[name]}` : FOR_CAUSE[name];
  }
  const lacks = (piece) => unknown.find((u) => u.name === piece);
  if (lacks("place")) return "Ask the carrier where the goods are now.";
  if (unknown.some((u) => WAITING.test(u.why))) return "Wait a little: a data source has not answered yet, and the app keeps asking.";
  if (lacks("claim")) return "Ask the carrier for the reason.";
  return "Ask the carrier for proof of its reason, such as a repair report or a customs notice.";
}

module.exports = { FOR_CAUSE, suggestAction };
