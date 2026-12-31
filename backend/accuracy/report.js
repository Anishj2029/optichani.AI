// How good is the root cause engine?
//   npm run accuracy             measures it and prints the figures. Takes about 15 seconds
//   npm run accuracy -- write    also puts them into docs/ACCURACY.md
//   npm run accuracy -- check    fails if docs/ACCURACY.md has other figures. GitHub runs this
const fs = require("fs");
const path = require("path");
const { CAUSES, PARTS, byCarrier, byEngine, calibration, count, run, weatherCheck } = require("./measure");
const { MODES } = require("./scenarios");

const FILE = path.join(__dirname, "..", "..", "docs", "ACCURACY.md");
const START = "<!-- figures: npm run accuracy -- write -->";
const END = "<!-- end of figures -->";

// The rules and limits were corrected while looking at seed 2027. This is another set of delays.
const SIZE = { each: 100, seed: 8 };

const LABEL = { weather: "Bad weather", breakdown: "Breakdown", customs: "Customs", congestion: "Congestion", operations: "Carrier's own operations", other: "Something else" };
const percent = (p) => (p === null ? "–" : `${Math.round(100 * p)}%`);
const table = (head, rows) => [head, head.map(() => "---"), ...rows].map((r) => `| ${r.join(" | ")} |`).join("\n");
const withRange = (c) => `${percent(c.whenNamed)}${c.range ? ` (${percent(c.range[0])} to ${percent(c.range[1])})` : ""}`;

async function figures() {
  const rows = await run(SIZE);
  const engine = count(rows, byEngine);
  const carrier = count(rows, byCarrier);
  const answered = rows.filter(byEngine);
  const sameCases = count(answered, byCarrier);
  const topRight = rows.filter((r) => r.answer.causes[0].name === r.cause).length;
  const falseClaims = rows.filter((r) => byCarrier(r) && byCarrier(r) !== r.cause);
  const believed = falseClaims.filter((r) => byEngine(r) === byCarrier(r)).length;
  const { storms, ordinaryDays } = weatherCheck();
  const seen = storms.filter((s) => s.state === "yes").length;
  const falseAlarms = ordinaryDays.filter((s) => s.state === "yes").length;

  const parts = [
    `### The main result\n\n${rows.length} simulated delays, the same number for each cause and transport mode.\n\n` +
      table(["", "OptiChain", "Believing the carrier"], [
        ["Names a cause in", percent(engine.named / engine.cases), percent(carrier.named / carrier.cases)],
        ["**When it names one, it is right in**", `**${withRange(engine)}**`, `**${withRange(carrier)}**`],
        ["On the delays where OptiChain names one, right in", percent(engine.whenNamed), percent(sameCases.right / answered.length)],
        ["Wrong causes named", engine.wrong, carrier.wrong],
      ]) +
      `\n\nIn brackets: the range in which the true value lies with 95% certainty.\n\n` +
      `- The likeliest cause on the screen, also when it is not sure enough to name, is right in ${percent(topRight / rows.length)}. Believing the carrier is right in ${percent(carrier.ofAll)} of all delays.\n` +
      `- In ${falseClaims.length} of the delays the carrier gave a wrong cause. OptiChain repeated ${believed} of those (${percent(believed / falseClaims.length)}).`,
    `### By cause\n\n` +
      table(["Real cause", "OptiChain names it", "names another", "names none", "The carrier names it"],
        CAUSES.map((cause) => {
          const list = rows.filter((r) => r.cause === cause);
          const e = count(list, byEngine);
          return [LABEL[cause], percent(e.right / e.cases), percent(e.wrong / e.cases), percent(1 - e.named / e.cases), cause === "other" ? "–" : percent(count(list, byCarrier).ofAll)];
        })) + `\n\n"Something else" is never named, so for that row the best answer is none.`,
    `### By transport mode\n\n` +
      table(["", "Names a cause in", "Right when it does"], MODES.map((mode) => {
        const e = count(rows.filter((r) => r.mode === mode), byEngine);
        return [mode[0].toUpperCase() + mode.slice(1), percent(e.named / e.cases), withRange(e)];
      })),
  ];

  const without = [];
  for (const [part, label] of Object.entries(PARTS)) without.push([label, count(await run({ ...SIZE, without: part }), byEngine)]);
  parts.push(`### With one part switched off\n\n` +
    table(["Switched off", "Names a cause in", "Right when it does", "Right causes named"], [["Nothing", engine], ...without].map(([label, e]) => [label, percent(e.named / e.cases), percent(e.whenNamed), e.right])));

  const honesty = [];
  for (const admitsOwnFault of [0, 0.25, 0.5, 0.75, 1]) {
    const list = await run({ ...SIZE, world: { admitsOwnFault } });
    const e = count(list, byEngine);
    const c = count(list, byCarrier);
    honesty.push([percent(admitsOwnFault), percent(e.whenNamed), percent(c.whenNamed)]);
  }
  parts.push(`### If carriers are more or less honest\n\nHow often a carrier admits its own fault is not known, so the test tries it all.\n\n` +
    table(["Admits its own fault in", "OptiChain right when it names a cause", "Carrier right"], honesty));

  parts.push(`### Do the percentages mean what they say?\n\n` +
    table(["OptiChain says", "Delays", "Really right"], calibration(rows).map((c) => [
      `${percent(c.from)} to ${percent(c.to)}`, c.cases, c.cases ? `${percent(c.right)} (${percent(c.range[0])} to ${percent(c.range[1])})` : "–",
    ])));

  parts.push(`### Real storms\n\nThe weather services showed ${seen} of ${storms.length} real cases in which weather held up transport, and gave ${falseAlarms} false alarm${falseAlarms === 1 ? "" : "s"} on ${ordinaryDays.length} ordinary days.\n\n` +
    table(["What happened", "Traffic", "Bad weather?", "Measured"], storms.map((s) => [`[${s.place}: ${s.what[0].toLowerCase()}${s.what.slice(1)}](${s.source})`, s.mode, s.state, s.why.replace("Bad enough: ", "")])));

  return parts.join("\n\n");
}

async function report(mode) {
  const text = await figures();
  if (!mode) return console.log(text);
  const doc = fs.readFileSync(FILE, "utf8");
  const [from, to] = [doc.indexOf(START), doc.indexOf(END)];
  if (from < 0 || to < from) throw new Error(`${FILE} has lost its markers`);
  const updated = `${doc.slice(0, from)}${START}\n\n${text}\n\n${doc.slice(to)}`;
  if (mode === "write") {
    fs.writeFileSync(FILE, updated);
    console.log("docs/ACCURACY.md is up to date");
  } else if (mode === "check") {
    if (updated !== doc) throw new Error("docs/ACCURACY.md has other figures than the engine gives now. Run: npm run accuracy -- write");
    console.log("docs/ACCURACY.md has the figures that the engine gives now");
  } else throw new Error("Usage: npm run accuracy [-- write|check]");
}

if (require.main === module) {
  report(process.argv[2]).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { figures };
