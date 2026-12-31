import { expect, test } from "vitest";
import { whatChanged } from "./causeHistory";

const answer = (evidence, probabilities) => ({
  evidence: Object.entries(evidence).map(([name, value]) => ({ name, value, statement: `${name} is ${value}` })),
  causes: Object.entries(probabilities).map(([label, probability]) => ({ name: label, label, probability })),
});

test("the first answer has nothing to compare with", () => expect(whatChanged(answer({}, {}), undefined)).toEqual([]));

test("names what is new, what changed and what no longer counts", () => {
  const older = answer({ place: "stopped", claim: "weather", holiday: "no" }, { A: 0.5 });
  const newer = answer({ place: "moving", claim: "weather", fault: "yes" }, { A: 0.5 });
  expect(whatChanged(newer, older)).toEqual(["Changed: place is moving (before: place is stopped)", "New: fault is yes", "No longer counts: holiday is no"]);
});

test("gives the three probabilities that moved most, and leaves out those that look the same", () => {
  const older = answer({}, { A: 0.4, B: 0.3, C: 0.2, D: 0.06, E: 0.041 });
  const newer = answer({}, { A: 0.6, B: 0.15, C: 0.1, D: 0.11, E: 0.04 });
  expect(whatChanged(newer, older)).toEqual(["A 40% → 60%, B 30% → 15%, C 20% → 10%"]);
});

test("says so when only the suggestion changed", () => {
  const same = answer({ place: "moving" }, { A: 1 });
  expect(whatChanged(same, same)).toEqual(["Only the suggestion changed"]);
});
