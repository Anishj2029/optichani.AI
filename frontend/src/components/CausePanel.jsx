import { useApp } from "../context/AppContext";
import { whatChanged } from "../services/causeHistory";
import { useApi } from "../services/useApi";
import { dateTime, percent } from "../services/words";
import { WhatToDo } from "./Cause";
import Records from "./Records";
import SidePanel from "./SidePanel";

const Heading = ({ children }) => <h3 className="text-sm font-semibold text-gray-400 mt-8 mb-3">{children}</h3>;

// How much a piece of evidence moves the likeliest cause up or down
function strength({ effect, factor }) {
  const times = (n) => (n >= 10 ? Math.round(n) : Math.round(n * 10) / 10);
  if (effect === "neutral") return "Makes no real difference";
  if (effect === "for") return `Fits this cause ${times(factor)} times better than the others`;
  return factor < 0.01 ? "Almost rules it out" : `Fits this cause ${times(1 / factor)} times worse than the others`;
}

const size = ({ factor }) => Math.abs(Math.log(Math.max(factor, 0.001)));
const repeats = ({ statement, why }) => statement.toLowerCase().includes(why.toLowerCase());

const GROUPS = [
  { effect: "for", title: (cause) => `Points to ${cause}`, mark: "bg-emerald-500" },
  { effect: "against", title: (cause) => `Speaks against ${cause}`, mark: "bg-rose-500" },
  { effect: "neutral", title: () => "Makes no real difference", mark: "bg-gray-600" },
];

function Evidence({ answer }) {
  const best = answer.causes[0].label.toLowerCase();
  return (
    <>
      {GROUPS.map(({ effect, title, mark }) => {
        const pieces = answer.evidence.filter((e) => e.effect === effect).sort((a, b) => size(b) - size(a));
        if (!pieces.length) return null;
        return (
          <section key={effect} aria-label={title(best)}>
            <Heading>{title(best)}</Heading>
            <ul className="space-y-4">
              {pieces.map((e) => (
                <li key={e.name} className="flex gap-3">
                  <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${mark}`} />
                  <div className="text-sm">
                    <p className="text-gray-200">{e.statement}</p>
                    <p className="text-gray-500">{repeats(e) ? "" : `${e.why}. `}{effect !== "neutral" && `${strength(e)}.`}</p>
                    <Records ids={e.evidence_ids} />
                  </div>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {answer.unknown.length > 0 && (
        <section aria-label="Not known">
          <Heading>Not known</Heading>
          <ul className="space-y-2 text-sm">
            {answer.unknown.map((u) => (
              <li key={u.name} className="text-gray-300">{u.label} <span className="text-gray-500">– {u.why}</span></li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function History({ answers }) {
  return (
    <section aria-label="How the answer developed">
      <Heading>How the answer developed</Heading>
      <ol className="space-y-4 border-l border-gray-800 pl-4">
        {answers.map((a, i) => (
          <li key={a.version} className="text-sm">
            <p className="text-gray-300">
              <span className="text-gray-500">{dateTime(a.at)}</span>{" "}
              {a.name ? `${a.causes[0].label}, ${percent(a.probability)}` : `No cause named. Likeliest: ${a.causes[0].label.toLowerCase()}, ${percent(a.probability)}`}
            </p>
            {i === answers.length - 1
              ? <p className="text-gray-500">{a.version === 1 ? "First answer" : "Older answers are not shown"}</p>
              : whatChanged(a, answers[i + 1]).map((line) => <p key={line} className="text-gray-500">{line}</p>)}
          </li>
        ))}
      </ol>
    </section>
  );
}

// Why a leg is late: every cause with its probability, the evidence, and how the answer developed.
// Reads the leg from the live data, so it follows new answers while it is open.
export default function CausePanel({ shipmentId, legId, onClose }) {
  const { state } = useApp();
  const leg = state.shipments.find((s) => s.id === shipmentId)?.legs.find((l) => l.leg_id === legId);
  const { data: answers, error } = useApi(
    `/api/causes?limit=200&shipment_id=${encodeURIComponent(shipmentId)}&leg_id=${encodeURIComponent(legId)}`,
    { version: leg?.cause?.version ?? 0 }
  );
  const [newest] = answers ?? [];

  return (
    <SidePanel
      title={`Why ${legId} is late`}
      subtitle={leg && `${leg.vendor_name}, ${leg.origin} → ${leg.destination}${leg.delay_hours ? `, ${leg.delay_hours} hours late` : ""}`}
      onClose={onClose}
    >
      {!answers && <p className="text-sm text-gray-400">{error ? "Could not load the causes. Trying again..." : "Loading..."}</p>}
      {answers && !newest && <p className="text-sm text-gray-400">This delay has not been looked at yet. The answer appears here by itself.</p>}
      {newest && (
        <>
          <p className={`text-base ${newest.name ? "text-sky-300" : "text-gray-200"}`}>{newest.explanation[0]}</p>
          <WhatToDo action={newest.action} />

          <Heading>How likely each cause is</Heading>
          <ul className="space-y-2">
            {newest.causes.map((c, i) => (
              <li key={c.name} className="grid grid-cols-[11rem_1fr_3rem] items-center gap-3 text-sm">
                <span className="text-gray-300">{c.label}</span>
                <span className="h-2 rounded bg-gray-800 overflow-hidden" aria-hidden="true">
                  <span className={`block h-full ${i === 0 ? "bg-sky-500" : "bg-gray-600"}`} style={{ width: percent(c.probability) }} />
                </span>
                <span className="text-right tabular-nums text-gray-300">{percent(c.probability)}</span>
              </li>
            ))}
          </ul>

          <Evidence answer={newest} />
          <History answers={answers} />
        </>
      )}
    </SidePanel>
  );
}
